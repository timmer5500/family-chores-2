// Runs firestore.rules in Firebase's own emulator, with the template's logins.
import { initializeTestEnvironment, assertSucceeds as yes, assertFails as no } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';
import { readFileSync } from 'node:fs';

const env = await initializeTestEnvironment({ projectId: 'demo-family', firestore: { rules: readFileSync('../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8085 } });
const as = (id, email) => env.authenticatedContext(id, { email }).firestore();
const dad = as('d', 'dad@example.com'), kid = as('a', 'kid1@example.com'), kid2 = as('b', 'kid2@example.com'), other = as('x', 'x@example.com'), out = env.unauthenticatedContext().firestore();
const cfg = { amount: 10, kids: [{ id: 'k0', name: 'One' }], dish: ['k0', 'p'], shift: 0 };
const W = 'weeks/2027-01-04', merge = { merge: true };
const tick = (db, k, key, v, more = {}) => setDoc(doc(db, W), { ticks: { [k]: { [key]: v } }, ...more }, merge);

await yes(setDoc(doc(dad, 'config/main'), cfg));
for (const db of [out, other]) { await no(getDoc(doc(db, 'config/main'))); await no(getDocs(collection(db, 'weeks'))); await no(setDoc(doc(db, W), { cfg, ticks: {} })); }
await yes(getDoc(doc(dad, 'roles/parent'))); await no(getDoc(doc(kid, 'roles/parent'))); await yes(getDoc(doc(kid, 'roles/k0'))); await no(getDoc(doc(kid, 'roles/k1'))); await no(getDoc(doc(other, 'roles/k0')));
await yes(getDocs(collection(kid, 'payouts')));
for (const p of ['config/main', 'events/e', 'payouts/p', 'roles/parent']) await no(setDoc(doc(kid, p), { a: 1 }));
await no(tick(kid, 'k0', 'room_k0', 1, { cfg: { ...cfg, amount: 99 } }));  // can't start a week with their own prices
await no(tick(kid, 'k1', 'room_k1', 1, { cfg }));                          // can't tick for someone else
await no(tick(kid, 'k0', 'room_k0', 2, { cfg }));                          // can't excuse themselves
await yes(tick(kid, 'k0', 'room_k0', 1, { cfg }));
await yes(tick(kid2, 'k1', 'room_k1', 1, { cfg }));                        // a second kid joins the same week
await yes(tick(kid, 'k0', 'room_k0', 0)); await yes(tick(kid, 'k0', 'room_k0', 3));
await no(tick(kid, 'k1', 'room_k1', 0)); await no(tick(kid, 'k0', 'room_k0', 2));
await no(setDoc(doc(kid, W), { approved: { k0: { amount: 10 } } }, merge)); await no(setDoc(doc(kid, W), { excused: { k0: { room_k0: 1 } } }, merge)); await no(deleteDoc(doc(kid, W)));
await yes(setDoc(doc(dad, W), { approved: { k0: { amount: 10 } }, excused: { k0: { dish_k0: 1 } } }, merge));
await no(tick(kid, 'k0', 'room_k0', 1)); await yes(tick(kid2, 'k1', 'room_k1', 0));   // an approved kid is locked, the others aren't
await yes(setDoc(doc(dad, W), { approved: { k0: null } }, merge)); await yes(tick(kid, 'k0', 'room_k0', 1));
// I'm done
await yes(setDoc(doc(kid, W), { asked: { k0: 1800000000000 } }, merge)); await no(setDoc(doc(kid, W), { asked: { k1: 5 } }, merge)); await no(setDoc(doc(kid, W), { asked: { k0: 'x' } }, merge));
await yes(tick(kid, 'k0', 'room_k0', 0, { asked: { k0: 0 } })); await yes(setDoc(doc(dad, W), { asked: { k0: -1 } }, merge)); await yes(tick(kid, 'k0', 'room_k0', 1));

// The wheel
const slices = [{ id: 'a', name: 'A', kind: 'none', odds: 50, amount: 0 }, { id: 'b', name: 'B', kind: 'money', odds: 2.5, amount: 10 }], at = serverTimestamp(), S = 'spins/2027-01-04_k0', spin = { kid: 'k0', week: '2027-01-04', slices, at };
await no(setDoc(doc(kid, S), spin));                                                   // no wheel saved yet
await yes(setDoc(doc(dad, 'config/wheel'), { on: true, slices }));
await no(setDoc(doc(kid, S), spin));                                                   // week not approved
await yes(setDoc(doc(dad, W), { approved: { k0: { amount: 8, missed: 1, full: false } } }, merge)); await no(setDoc(doc(kid, S), spin)); // not a full week
await yes(setDoc(doc(dad, W), { approved: { k0: { amount: 10, missed: 0, full: true } } }, merge));
await no(setDoc(doc(kid, S), { ...spin, at: Timestamp.fromMillis(1800000000000) }));   // can't pick the moment
await no(setDoc(doc(kid, S), { ...spin, slices: [{ ...slices[1], odds: 100 }] }));     // or the wheel
await no(setDoc(doc(kid, S), { ...spin, gift: { week: '2027-01-11', key: 'room_k0', to: 'k1' } }));
await no(setDoc(doc(kid, 'spins/2027-01-04_x'), spin)); await no(setDoc(doc(kid2, S), spin)); await no(setDoc(doc(kid2, 'spins/2027-01-04_k1'), { ...spin, kid: 'k1' })); await no(setDoc(doc(out, S), spin));
await no(setDoc(doc(kid, 'spins/2027-01-11_k0'), { ...spin, week: '2027-01-11' }));    // a week that doesn't exist
await yes(setDoc(doc(kid, S), spin));
await no(setDoc(doc(kid, S), spin)); await no(deleteDoc(doc(kid, S)));                 // no second try
const gift = g => setDoc(doc(kid, S), { gift: { week: '2027-01-11', key: 'room_k0', to: 'k1', ...g } }, merge);
await no(gift({ to: 'k0' })); await no(gift({ to: 'zed' })); await no(gift({ key: 'room_k1' })); await no(gift({ week: '2027-01-04' })); await no(gift({ extra: 1 })); await no(setDoc(doc(kid, S), { used: '', gift: { week: '2027-01-11', key: 'room_k0', to: 'k1' } }, merge));
await no(setDoc(doc(kid2, S), { gift: { week: '2027-01-11', key: 'room_k0', to: 'k1' } }, merge));
await yes(gift({ to: 'mom' })); await no(gift({ to: 'k1' }));
await yes(setDoc(doc(dad, S), { used: '2027-01-12', void: true }, merge)); await yes(getDocs(collection(kid2, 'spins'))); await no(getDocs(collection(other, 'spins')));

// Sunday takeovers. The rules look at the real clock, so use the week whose Sunday is now, or prove that other days are refused.
const day = 864e5, now = Date.now(), week = now - ((new Date(now).getUTCDay() + 6) % 7) * day, iso = t => new Date(t).toISOString().slice(0, 10), kid3 = as('c', 'kid3@example.com');
const starts = Date.parse(iso(week) + 'T00:00:00Z'), hours = (now - starts) / 36e5, thisMon = iso(hours < 10 ? week - 7 * day : week), isSun = hours >= 148 || hours < 10; // the same window as in the rules
const offer = (w, h, o, more = {}) => ({ week: w, helper: h, owner: o, key: 'room_' + o, name: 'Room', state: 'asked', at: 1, ...more });
await no(setDoc(doc(kid, `offers/2020-01-06_k0`), offer('2020-01-06', 'k0', 'k1')));    // long past
if (!isSun) await no(setDoc(doc(kid, `offers/${thisMon}_k0`), offer(thisMon, 'k0', 'k1'))); // not Sunday
const src = readFileSync('../firestore.rules', 'utf8'); // the same rules with the day check opened, so the rest can be tried on any day
const open = await initializeTestEnvironment({ projectId: 'demo-sunday', firestore: { rules: src.replace(/function sunday\(w\) \{ return .*? \}/, 'function sunday(w) { return true; }'), host: '127.0.0.1', port: 8085 } });
if (src.match(/function sunday\(w\) \{ return .*? \}/) === null) throw new Error('day check not found');
const on = (id, email) => open.authenticatedContext(id, { email }).firestore(), D = on('d', 'dad@example.com'), K0 = on('a', 'kid1@example.com'), K1 = on('b', 'kid2@example.com'), K2 = on('c', 'kid3@example.com');
await yes(setDoc(doc(D, W), { cfg, ticks: {} })); const O = 'offers/2027-01-04_k0', w4 = '2027-01-04';
await no(setDoc(doc(K0, O), offer(w4, 'k0', 'k0'))); await no(setDoc(doc(K0, O), offer(w4, 'k0', 'k1', { state: 'yes' }))); await no(setDoc(doc(K1, O), offer(w4, 'k0', 'k1'))); await no(setDoc(doc(K0, O), offer(w4, 'k0', 'k1', { key: 'room_k2' })));
await yes(setDoc(doc(K0, O), offer(w4, 'k0', 'k1')));
await no(setDoc(doc(K0, O), { state: 'yes' }, merge)); await no(setDoc(doc(K2, O), { state: 'yes' }, merge)); await no(setDoc(doc(K1, O), { state: 'yes', key: 'dish0_k1' }, merge)); // only the owner answers
await yes(setDoc(doc(K1, O), { state: 'no' }, merge)); await no(setDoc(doc(K1, O), { state: 'yes' }, merge));
await yes(setDoc(doc(K0, O), offer(w4, 'k0', 'k1'))); await yes(setDoc(doc(K1, O), { state: 'yes' }, merge)); await no(deleteDoc(doc(K0, O))); await no(setDoc(doc(K0, O), offer(w4, 'k0', 'k2'))); // one takeover a week
await yes(setDoc(doc(K2, 'offers/2027-01-04_k2'), offer(w4, 'k2', 'k1'))); await no(setDoc(doc(K1, 'offers/2027-01-04_k2'), { state: 'yes' }, merge)); // and only one chore given up
await yes(deleteDoc(doc(K2, 'offers/2027-01-04_k2')));
await yes(setDoc(doc(K0, W), { ticks: { k0: { 'room~k1_k0': 1 } } }, merge)); await no(setDoc(doc(K1, W), { ticks: { k0: { 'room~k1_k0': 0 } } }, merge)); // the helper ticks it
await yes(setDoc(doc(D, W), { approved: { k1: { amount: 5, full: false } } }, merge)); await no(setDoc(doc(K2, 'offers/2027-01-04_k2'), offer(w4, 'k2', 'k1')));
await open.cleanup();

// Knowledge
const Q = 'quizzes/2027-01-04_k0', ids = ['q1', 'q2', 'q3'];
for (const [i, q] of ids.entries()) { await yes(setDoc(doc(dad, 'questions/' + q), { subject: 'Math', q, options: ['a', 'b', 'c', 'd'] })); await yes(setDoc(doc(dad, 'answers/' + q), { a: i })); }
await yes(setDoc(doc(dad, 'config/quiz'), { ids, money: 2, entries: 5 }));
const open1 = (db, id, k, qid, more = {}, seen = {}) => { const b = writeBatch(db); b.set(doc(db, 'quizzes/' + id), { kid: k, qid, opened: serverTimestamp(), money: 2, entries: 5, ...more }); b.set(doc(db, `seen/${k}_${qid}`), { spin: id, ...seen }); return b.commit(); };
for (const db of [kid, kid2]) { await no(getDocs(collection(db, 'questions'))); await no(getDocs(collection(db, 'answers'))); await no(getDoc(doc(db, 'questions/q1'))); await no(getDoc(doc(db, 'answers/q1'))); await no(getDocs(collection(db, 'seen'))); await no(setDoc(doc(db, 'questions/q9'), { q: 1 })); await no(setDoc(doc(db, 'answers/q1'), { a: 3 })); await no(setDoc(doc(db, 'config/quiz'), { ids: [] })); }
await yes(getDocs(collection(dad, 'answers')));
await no(setDoc(doc(kid, Q), { kid: 'k0', qid: 'q1', opened: serverTimestamp(), money: 2, entries: 5 }));   // the question has to be noted too
await no(setDoc(doc(kid, 'seen/k0_q1'), { spin: '2027-01-04_k0' }));                                       // and can't be noted alone, to read it early
await no(open1(kid, '2027-01-04_k0', 'k0', 'q1', { money: 50 })); await no(open1(kid, '2027-01-04_k0', 'k0', 'zz')); await no(open1(kid, '2027-01-04_k0', 'k0', 'q1', { pick: 0 })); await no(open1(kid, '2027-01-04_k0', 'k0', 'q1', { right: true })); await no(open1(kid, '2027-01-04_k0', 'k0', 'q1', { opened: Timestamp.fromMillis(1900000000000) }));
await no(open1(kid, '2027-01-11_k0', 'k0', 'q1')); await no(open1(kid2, '2027-01-04_k0', 'k1', 'q1'));      // no such spin, or not theirs
await yes(open1(kid, '2027-01-04_k0', 'k0', 'q1'));
await yes(getDoc(doc(kid, 'questions/q1'))); await no(getDoc(doc(kid, 'answers/q1'))); await no(getDoc(doc(kid, 'questions/q2'))); await no(getDoc(doc(kid2, 'questions/q1')));
await no(open1(kid, '2027-01-04_k0', 'k0', 'q2')); await no(deleteDoc(doc(kid, Q))); await no(setDoc(doc(kid, Q), { opened: serverTimestamp() }, merge)); // no second question, no new clock
const up = (db, d, q = Q) => setDoc(doc(db, q), d, merge);
await no(up(kid, { right: true })); await no(up(kid, { choice: 'money' })); await no(up(kid, { pick: 0, right: true })); await no(up(kid, { pick: 'a' })); await no(up(kid2, { pick: 0 }));
await yes(up(kid, { pick: 0 })); await no(up(kid, { pick: 1 })); await yes(getDoc(doc(kid, 'answers/q1'))); await no(getDoc(doc(kid, 'answers/q2')));
await no(up(kid, { choice: 'money' })); await no(up(kid, { right: false })); await yes(up(kid, { right: true })); await no(up(kid, { choice: 'car' })); await yes(up(kid, { choice: 'entries' })); await no(up(kid, { choice: 'money' }));
const spun = (k, w) => env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `spins/${w}_${k}`), { kid: k, week: w, slices, at: Timestamp.now() }));
await spun('k0', '2027-01-18'); await no(open1(kid, '2027-01-18_k0', 'k0', 'q1'));                          // never the same question again
await yes(open1(kid, '2027-01-18_k0', 'k0', 'q2')); await yes(up(kid, { pick: 3 }, 'quizzes/2027-01-18_k0')); await no(up(kid, { right: true }, 'quizzes/2027-01-18_k0')); await yes(up(kid, { right: false }, 'quizzes/2027-01-18_k0')); await no(up(kid, { choice: 'money' }, 'quizzes/2027-01-18_k0'));
await spun('k0', '2027-01-25'); await yes(open1(kid, '2027-01-25_k0', 'k0', 'q3'));
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'quizzes/2027-01-25_k0'), { opened: Timestamp.fromMillis(Date.now() - 41e3) }, merge));
await no(up(kid, { pick: 2 }, 'quizzes/2027-01-25_k0')); await no(getDoc(doc(kid, 'answers/q3'))); await yes(up(kid, { pick: -1 }, 'quizzes/2027-01-25_k0')); await yes(up(kid, { right: false }, 'quizzes/2027-01-25_k0')); // too late
await spun('k1', '2027-01-04'); await yes(open1(dad, '2027-01-04_k1', 'k1', 'q1')); await yes(up(dad, { pick: 0 }, 'quizzes/2027-01-04_k1')); await yes(getDocs(collection(kid2, 'quizzes'))); await no(getDocs(collection(other, 'quizzes')));

await no(setDoc(doc(kid, 'photos/2027_0'), { data: 'x' })); await yes(setDoc(doc(dad, 'photos/2027_0'), { data: 'x' })); await yes(getDocs(collection(kid, 'photos'))); await no(getDocs(collection(other, 'photos')));

// Calendar requests
const R = 'requests/k0_abcdefgh1', ask = { kid: 'k0', title: 'Soccer', kids: ['k0'], date: '2027-01-09', time: '10:00', end: '', place: 'Park', state: 'asked', at: 1 }, ev = { title: 'Soccer', kids: ['k0'], date: '2027-01-09' };
for (const bad of [{ kid: 'k1' }, { state: 'yes' }, { title: '' }, { title: 'x'.repeat(81) }, { title: 5 }, { place: 'x'.repeat(121) }, { date: 'soon' }, { time: '9' }, { kids: ['zed'] }, { kids: 'k0' }, { by: 'dad' }, { at: 'x' }]) await no(setDoc(doc(kid, R), { ...ask, ...bad }));
await no(setDoc(doc(kid, 'requests/k1_abcdefgh1'), ask)); await no(setDoc(doc(kid, 'requests/anything'), ask)); await no(setDoc(doc(kid2, R), ask)); await no(setDoc(doc(other, R), ask)); await no(setDoc(doc(out, R), ask));
await yes(setDoc(doc(kid, R), ask)); await yes(getDocs(collection(kid, 'requests'))); await yes(getDocs(collection(dad, 'requests'))); await no(getDocs(collection(other, 'requests')));
await no(setDoc(doc(kid, R), { state: 'yes' }, merge)); await no(setDoc(doc(kid, R), { title: 'Other' }, merge)); await no(setDoc(doc(kid2, R), { state: 'yes' }, merge)); await no(deleteDoc(doc(kid2, R)));
const answer = (db, id, state, event, more = {}) => { const b = writeBatch(db); if (event) b.set(doc(db, 'events/' + id), event); b.set(doc(db, 'requests/' + id), { state, by: 'dad', said: 2, changed: false, ...more }, merge); return b.commit(); };
await no(answer(kid, 'k0_abcdefgh1', 'yes', ev)); await no(answer(kid, 'k0_abcdefgh1', 'yes'));            // a kid can't say yes or reach the calendar
await no(answer(dad, 'k0_abcdefgh1', 'yes')); await no(answer(dad, 'k0_abcdefgh1', 'maybe', ev)); await no(answer(dad, 'k0_abcdefgh1', 'yes', ev, { kid: 'k1' }));
const mom = as('m', 'mom@example.com'), both = await Promise.allSettled([answer(dad, 'k0_abcdefgh1', 'yes', ev), answer(mom, 'k0_abcdefgh1', 'yes', { ...ev, title: 'Changed' })]);
if (both.filter(x => x.status === 'fulfilled').length !== 1) throw new Error('two parents answered');
const kept = (await getDocs(collection(dad, 'events'))).docs.filter(d => /Soccer|Changed/.test(d.data().title)); if (kept.length !== 1) throw new Error('added twice');
await no(answer(mom, 'k0_abcdefgh1', 'no')); await no(deleteDoc(doc(kid, R))); await no(setDoc(doc(kid, R), ask));
await yes(deleteDoc(doc(dad, R))); await no(setDoc(doc(kid, R), ask));                                      // an id already on the calendar can't be asked for again
const R2 = 'requests/k0_abcdefgh2'; await yes(setDoc(doc(kid, R2), ask)); await no(deleteDoc(doc(dad, R2))); await yes(deleteDoc(doc(kid, R2)));
await no(answer(dad, 'k0_abcdefgh2', 'yes', ev)); if ((await getDoc(doc(dad, 'events/k0_abcdefgh2'))).exists()) throw new Error('added after it was taken back');
await yes(setDoc(doc(kid, R2), { ...ask, time: '', place: '', kids: [] })); await yes(answer(mom, 'k0_abcdefgh2', 'no')); await no(answer(dad, 'k0_abcdefgh2', 'yes', ev)); await no(deleteDoc(doc(kid, R2)));

// Alerts
const dev = { who: 'k0', endpoint: 'https://x', p256dh: 'a', auth: 'b' };
await yes(setDoc(doc(kid, 'devices/k0_1'), dev)); await no(setDoc(doc(kid, 'devices/parent_1'), { ...dev, who: 'parent' })); await no(setDoc(doc(kid, 'devices/k1_1'), dev)); await no(setDoc(doc(kid2, 'devices/k0_1'), { ...dev, who: 'k1' })); await no(deleteDoc(doc(kid2, 'devices/k0_1'))); await yes(deleteDoc(doc(kid, 'devices/k0_1'))); await yes(setDoc(doc(dad, 'devices/parent_1'), { ...dev, who: 'parent' }));
await no(setDoc(doc(kid, 'config/alerts'), { url: 'x' })); await yes(getDoc(doc(kid, 'config/alerts'))); await no(setDoc(doc(kid, 'config/wheel'), { on: true, slices }));
await env.cleanup(); console.log('Rules OK'); process.exit(0);
