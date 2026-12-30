// The family chart itself. main.js signs people in, store.js saves, this file draws.
import { KINDS, WHEEL, SAMPLE, live, land, odds, prize, newKey, handOver, withQuiz, readQuestions, shuffle, draw as pickWinner } from './extras.js';
import * as A from './alerts.js';

// ---------- Dates: plain local dates as YYYY-MM-DD, weeks start Monday ----------
const DAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const LONG = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const num = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
const str = n => new Date(n * 864e5).toISOString().slice(0, 10); // n is a UTC day number, so this is exact
const dow = s => (num(s) + 3) % 7; // 0 = Monday
const monday = s => str(num(s) - dow(s));
const addDays = (s, n) => str(num(s) + n);
const nice = s => new Date(num(s) * 864e5).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// ---------- Starting setup. It is saved only when someone changes something ----------
const NEXT = dow(today()) ? addDays(monday(today()), 7) : today(); // the first week that counts, until a parent picks another: the next Monday
const DEFAULT = {
  kids: [{ id: 'k0', name: 'Kid 1' }, { id: 'k1', name: 'Kid 2' }, { id: 'k2', name: 'Kid 3' }],
  amount: 10, dock: 2, take: 5, mull: true, sPer: 2, sAfter: 4, sGrow: true, sCap: 0, start: NEXT, shift: 0, family: '',
  dish: ['k0', 'k1', 'k2', 'k0', 'k1', 'k2', 'p'], dishRotate: false,
  chores: [
    { id: 'garbage', name: 'Garbage and recycling', who: 'rotate', day: -1 },
    { id: 'vacuum', name: 'Vacuum', who: 'rotate', day: -1 },
    { id: 'bathroom', name: 'Clean the bathroom', who: 'rotate', day: -1 },
    { id: 'room', name: 'Tidy your room', who: 'all', day: -1 },
    { id: 'laundry', name: 'Do your own laundry', who: 'all', day: -1 }
  ]
};
const KEEP = 'chores-kid ' + location.pathname; // two families' sites can share one web address, so each keeps its own
const copy = o => JSON.parse(JSON.stringify(o));
const cfg = () => S.cfg || DEFAULT;

const S = { tab: 'chores', kid: 'k0', week: NEXT, cfg: null, weeks: {}, pays: [], events: [], spins: [], offers: [], devices: [], wheel: null, sweeps: {}, alerts: {}, extras: false, quizzes: [], asks: [], asksOn: false, photos: {}, quiz: null, questions: [], keys: {}, know: false, month: today().slice(0, 7), day: today(), only: '', form: null, draft: {}, ready: false, off: false, busy: false };
let db = null, me = { role: 'kid', kid: null, name: '' };
const boss = () => can() && me.role === 'parent';          // parents change setup, money and events
const mine = kid => can() && (me.role === 'parent' || me.kid === kid); // a kid ticks only their own chores

// ---------- Who does what ----------
const turn = (c, mon) => (num(mon) - num(c.start)) / 7 + (c.shift || 0);
const at = (c, i) => c.kids[((i % c.kids.length) + c.kids.length) % c.kids.length].id;
const dishKid = (c, mon, d) => c.dish[d] === 'p' ? 'p' : c.dishRotate ? at(c, c.kids.findIndex(k => k.id === c.dish[d]) + turn(c, mon)) : c.dish[d];
const jobKid = (c, mon, id) => at(c, c.chores.filter(x => x.who === 'rotate').findIndex(x => x.id === id) + turn(c, mon));
function plan(c, mon) {
  const out = [];
  c.dish.forEach((_, d) => { const k = dishKid(c, mon, d); if (k !== 'p') out.push({ key: `dish${d}_${k}`, kid: k, name: 'Dishes', day: d }); });
  for (const x of c.chores) {
    const who = x.who === 'all' ? c.kids.map(k => k.id) : x.who === 'rotate' ? [jobKid(c, mon, x.id)] : x.who.split('+'); // 'k0+k1' means both of them
    for (const k of who) out.push({ key: `${x.id}_${k}`, kid: k, name: x.name, day: x.day });
  }
  return out;
}
const home = () => { const m = monday(today()), s = cfg().start; return m < s ? s : m; }; // this week, or the first week while it's still ahead
const weekCfg = mon => S.weeks[mon]?.cfg || cfg(); // a week keeps the setup it was ticked under
const mark = (mon, key) => S.weeks[mon]?.ticks?.[key] || 0; // 0 open, 1 done, 2 excused, 3 mulligan
const okd = (mon, kid) => S.weeks[mon]?.approved?.[kid] || null;
// Chores that changed hands: given away on the wheel, or taken over on a Sunday for part of the allowance.
const gifts = mon => S.spins.filter(s => s.gift?.week === mon && !s.void && prize(s)?.kind === 'gift').map(s => ({ from: s.kid, to: s.gift.to, key: s.gift.key }));
const takes = mon => S.offers.filter(o => o.week === mon && o.state === 'yes').map(o => ({ from: o.owner, to: o.helper, key: o.key, extra: true }));
const jobs = mon => handOver(handOver(plan(weekCfg(mon), mon), gifts(mon)), takes(mon));
const holder = (mon, key, kid) => { let at = { key, kid, from: null }; for (const g of [...gifts(mon), ...takes(mon)]) if (g.key === at.key && g.from === at.kid) at = { key: /^k/.test(g.to) ? newKey(g) : '', kid: g.to, from: kid }; return at; };
// A chore taken over from a brother or sister is extra: it never counts against the helper.
// It does keep the kid who gave it up from having a full week.
function score(mon, kid) {
  const p = jobs(mon).filter(x => x.kid === kid), own = p.filter(x => !x.extra), before = handOver(plan(weekCfg(mon), mon), gifts(mon));
  const gave = takes(mon).filter(g => g.from === kid).map(g => ({ ...g, name: before.find(x => x.key === g.key)?.name || 'a chore', done: !!mark(mon, newKey(g)) }));
  const done = own.filter(x => mark(mon, x.key)).length;
  return { p, own, extra: p.filter(x => x.extra), gave, all: own.length, done, missed: own.length - done + gave.filter(g => !g.done).length };
}
const takePay = mon => rule('take', weekCfg(mon));
const dock = c => c.dock ?? 2; // dollars off for each missed chore
const earn = (mon, q) => { const c = weekCfg(mon); return !q.all && !q.gave.length ? 0 : cents(Math.max(0, c.amount - takePay(mon) * q.gave.filter(g => g.done).length - dock(c) * q.missed)); };
const helped = (mon, q) => cents(takePay(mon) * q.extra.filter(x => mark(mon, x.key)).length);
// Mulligan: one per kid for each month, by the month the week starts in. Unused ones don't carry over.
const rule = (k, c = cfg()) => c[k] ?? DEFAULT[k];
function mulligan(mon, kid) {
  for (const w of Object.keys(S.weeks)) if (w >= cfg().start && w.slice(0, 7) === mon.slice(0, 7)) { const x = jobs(w).find(y => y.kid === kid && mark(w, y.key) === 3); if (x) return { week: w, name: x.name }; }
  return null;
}
// Streak: full weeks in a row. The bonus starts once sAfter of them are behind the kid.
const isFull = (w, kid) => { const a = okd(w, kid), q = score(w, kid); return a ? a.full ?? !a.missed : q.all > 0 && !q.missed && !q.gave.length; };
function streak(mon, kid) { let n = 0; for (let w = addDays(mon, -7); w >= cfg().start && S.weeks[w] && isFull(w, kid); w = addDays(w, -7)) n++; return n; } // before this week
function bonusFor(before, c) { const k = before + 1 - rule('sAfter', c); if (k < 1) return 0; const b = cents(rule('sPer', c) * (rule('sGrow', c) ? k : 1)), cap = rule('sCap', c); return cap ? Math.min(cap, b) : b; }
const bonus = (mon, kid) => isFull(mon, kid) ? bonusFor(streak(mon, kid), weekCfg(mon)) : 0;
const pay = (mon, kid) => { const q = score(mon, kid); return cents(earn(mon, q) + helped(mon, q) + bonus(mon, kid)); };
const won = kid => S.spins.filter(s => s.kid === kid && !s.void && prize(s)?.kind === 'money').reduce((t, s) => t + prize(s).amount, 0) + S.spins.filter(s => s.kid === kid).reduce((t, s) => t + (quizOf(s)?.choice === 'money' ? quizOf(s).money : 0), 0);
const quizOf = s => !s.void && prize(s)?.kind === 'quiz' ? S.quizzes.find(q => q.id === s.id) || null : null; // only a spin that landed on Knowledge has a question
const counted = () => Object.entries(S.weeks).filter(([w]) => w >= cfg().start); // nothing before the first week counts
const total = kid => cents(won(kid) + counted().reduce((t, [, w]) => t + (w.approved?.[kid]?.amount || 0), 0));
const asked = (mon, kid) => S.weeks[mon]?.asked?.[kid] || 0; // when a kid said it's all done, or -1 once a parent sends it back

const cents = n => Math.round(n * 100) / 100;
const money = n => (n < 0 ? '-' : '') + '$' + (Math.abs(n) % 1 ? Math.abs(n).toFixed(2) : Math.abs(n));
const balance = kid => cents(total(kid) - S.pays.filter(p => p.kid === kid).reduce((t, p) => t + p.amount, 0));

// ---------- Events: one saved item each, repeats worked out here ----------
const REPEAT = { none: 'Doesn’t repeat', week: 'Every week', two: 'Every 2 weeks', year: 'Every year' };
function falls(e, d) {
  if (d < e.date || e.skip?.includes(d) || (e.last && d > e.last)) return false;
  const n = num(d) - num(e.date);
  return e.repeat === 'week' ? n % 7 === 0 : e.repeat === 'two' ? n % 14 === 0 : e.repeat === 'year' ? d.slice(5) === e.date.slice(5) : d <= (e.last || e.date);
}
const isFor = (e, kid) => !kid || !e.kids.length || e.kids.includes(kid); // no kids chosen means the whole family
const on = (d, kid) => S.events.filter(e => isFor(e, kid) && falls(e, d)).sort((a, b) => (a.time || '').localeCompare(b.time || '') || a.title.localeCompare(b.title));
const clock = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? ':' + pad(m) : ''} ${h < 12 ? 'AM' : 'PM'}`; };
const when = e => e.time ? clock(e.time) + (e.end ? ' to ' + clock(e.end) : '') : 'All day';
const shiftMonth = (m, n) => { const [y, k] = m.split('-').map(Number), i = y * 12 + k - 1 + n; return `${Math.floor(i / 12)}-${pad(i % 12 + 1)}`; };

// ---------- Saving: one write at a time ----------
let line = Promise.resolve();
function save(job, msg, undo) {
  if (!S.ready || S.off) return toast('This page can’t save right now.');
  if (navigator.onLine === false) return toast('You’re offline. Try again once you’re connected.');
  const p = line.then(job).then(() => { if (msg) toast(msg, undo); }, e => {
    if (e?.code === 'invalid_argument' || e?.code === 'revoked' || e?.code === 'not_granted') { S.off = true; note('Changes can’t be saved from this account. You can still look.'); }
    else toast('That didn’t save. Please try again.');
    S.failed = true;
    draw();
  });
  line = p; draw(); return p;
}
async function putWeek(mon, part) {
  const ref = db.doc('weeks/' + mon);
  if (S.weeks[mon]) return ref.update(part);
  const snap = await ref.get();
  return snap.exists ? ref.update(part) : ref.set({ cfg: copy(S.cfg || cfg()), ticks: {}, approved: {}, ...part });
}
const setTick = (mon, key, v, msg, undo) => { // changing a tick takes back "I'm done"
  const kid = key.slice(key.lastIndexOf('_') + 1);
  return save(() => putWeek(mon, { ticks: { [key]: v }, ...(asked(mon, kid) > 0 ? { asked: { [kid]: 0 } } : {}) }), msg, undo);
};
function setCfg(edit, msg) {
  let before; // read when its turn comes, so two quick changes both stick
  const write = async c => {
    await db.doc('config/main').set(c);
    S.cfg = c;
    const mon = monday(today());
    if (S.weeks[mon]) await db.doc('weeks/' + mon).update({ cfg: c }); // this week follows the new setup, earlier weeks don't
  };
  save(() => { before = copy(cfg()); const next = copy(cfg()); edit(next); return write(next); }, msg, msg ? () => save(() => write(before), 'Put back.') : null);
}

// ---------- Drawing ----------
const $ = q => document.querySelector(q);
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const colour = id => !/^k/.test(id) ? 'var(--p)' : `var(--k${Math.max(0, cfg().kids.findIndex(k => k.id === id)) % 3})`;
const kidName = (id, c = cfg()) => id === 'p' ? 'Mom and Dad' : id === 'mom' ? 'Mom' : id === 'dad' ? 'Dad' : (cfg().kids.find(k => k.id === id) || c.kids.find(k => k.id === id))?.name || 'Kid';
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 13l5 5L20 6"/></svg>';
const plate = on => `<svg viewBox="0 0 84 84" aria-hidden="true"><ellipse cx="44" cy="47" rx="37" ry="35" fill="#1b1f3b" opacity=".22"/><circle cx="41" cy="41" r="38" fill="${on ? '#fff' : 'none'}" stroke="#1b1f3b" stroke-width="3" ${on ? '' : 'stroke-dasharray="7 6"'}/>${on ? '<circle cx="41" cy="41" r="25" fill="#eceaf8" stroke="#1b1f3b" stroke-width="2"/><path d="M29 42l9 9 16-19" fill="none" stroke="#1b1f3b" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' : ''}</svg>`;
const can = () => S.ready && !S.off && (S.cfg || me.role === 'parent');
const dis = no => no ? ' disabled' : '';

const weekBar = () => {
  const now = home(), diff = (num(S.week) - num(now)) / 7;
  const word = S.week > monday(today()) && diff === 0 ? 'First week' : diff === 0 ? 'This week' : diff === -1 ? 'Last week' : diff === 1 ? 'Next week' : 'Week';
  return `<div class="week"><button class="arrow" id="prev" data-do="week" data-v="-7" aria-label="Week before"${dis(S.week <= cfg().start)}>‹</button><b>${word}, ${nice(S.week)} to ${nice(addDays(S.week, 6))}</b><button class="arrow" id="next" data-do="week" data-v="7" aria-label="Week after"${dis(diff >= 8)}>›</button>${diff ? `<button id="back" data-do="week" data-v="0">Back to ${now > monday(today()) ? 'the first week' : 'this week'}</button>` : ''}</div>`;
};

const who = e => `<span class="who">${(e.kids.length ? e.kids : ['']).map(k => `<span><i style="--c:${k ? colour(k) : 'var(--p)'}"></i>${k ? esc(kidName(k)) : 'Whole family'}</span>`).join('')}</span>`;
const evRow = (e, d, tag, showDay) => `<li><div><b>${esc(e.title)}</b><small>${showDay ? DAYS[dow(d)] + ', ' + nice(d) + ' · ' : ''}${when(e)}${e.place ? ' · ' + esc(e.place) : ''}</small>${who(e)}</div>${tag && me.role === 'parent' ? `<button class="quiet" id="ev-${tag}-${esc(e.id)}-${d}" data-do="edit" data-v="${esc(e.id)}|${d}" aria-label="Edit ${esc(e.title)}"${dis(!can())}>Edit</button>` : ''}</li>`;
const span = (from, n, kid) => Array.from({ length: n }, (_, i) => addDays(from, i)).flatMap(d => on(d, kid).map(e => [e, d]));

// Everyone's running total: solid is approved, striped is this week so far
function race() {
  const now = home(), rows = cfg().kids.map(k => { const q = score(now, k.id), a = okd(now, k.id); return { k, sum: total(k.id), soon: a ? 0 : pay(now, k.id), full: streak(now, k.id) + (isFull(now, k.id) ? 1 : 0) }; });
  const top = Math.max(1, ...rows.map(x => x.sum + x.soon));
  rows.sort((a, b) => b.sum + b.soon - a.sum - a.soon);
  return `<section class="race"><h2>What everyone has earned</h2>${rows.map(x => `<div style="--c:${colour(x.k.id)}"><b>${esc(x.k.name)}</b><b class="sum">${money(x.sum)}</b><div class="track"><i style="width:${x.sum / top * 100}%"></i><i class="soon" style="width:${x.soon / top * 100}%"></i></div><small class="soft">${x.soon ? `+${money(x.soon)} so far this week` : 'Nothing waiting this week'}${x.full ? `, ${x.full} full week${x.full > 1 ? 's in a row' : ''}` : ''}</small></div>`).join('')}<p class="soft">Striped money counts once a parent approves the week.</p></section>`;
}

const owed = () => { const b = balance(S.kid); return b > 0 ? `<section><h2>Allowance owed</h2><p class="big">${money(b)}</p><p class="soft">Approved and not paid out yet.</p></section>` : ''; };

// ---------- I'm done, and Sunday takeovers ----------
const myId = () => me.kid || 'parent';
const sib = kid => cfg().kids.filter(k => k.id !== kid);
function doneBar(mon, q, ok) {
  if (!S.extras || !me.kid || me.kid !== S.kid || ok) return '';
  const said = asked(mon, me.kid), all = q.all > 0 && q.done === q.all;
  if (said > 0) return '<section class="tell"><p><b>You said you’re done.</b> Now it’s a parent’s turn to check.</p></section>';
  if (!all) return said < 0 ? '<section class="tell"><p><b>A parent sent this back.</b> Finish what’s left, then tell them again.</p></section>' : '';
  return `<section class="tell"><p>${said < 0 ? '<b>A parent sent this back.</b> Check your list again first.' : '<b>Every chore is ticked.</b> Ready for someone to look?'}</p><button class="go" id="tell" data-do="tell"${dis(!can())}>I’m done, tell mom and dad</button></section>`;
}
const isSunday = mon => mon === monday(today()) && mon >= cfg().start && dow(today()) === 6;
const offerOpen = o => o.state === 'asked' && o.week === monday(today()) && !okd(o.week, o.owner) && !takes(o.week).some(g => g.from === o.owner) && score(o.week, o.owner).own.some(x => x.key === o.key && !mark(o.week, o.key));
const offersToMe = () => S.offers.filter(o => o.owner === me.kid && offerOpen(o));
function offerBar(mon) {
  if (!S.extras || !me.kid || me.kid !== S.kid) return '';
  const inn = offersToMe().filter(o => o.week === mon), my = S.offers.find(o => o.week === mon && o.helper === me.kid), $$ = money(takePay(mon));
  let out = inn.map(o => `<section class="tell"><p><b>${esc(kidName(o.helper))} would like to do your chore:</b> ${esc(o.name.toLowerCase())}.</p><button id="see-${o.helper}" data-do="seeOffer" data-v="${esc(o.id)}">Say yes or no</button></section>`).join('');
  if (my?.state === 'asked' && offerOpen(my)) out += `<section class="tell"><p>You offered to do ${esc(my.name.toLowerCase())} for ${esc(kidName(my.owner))}. Waiting for an answer.</p><button id="unoffer" data-do="unoffer"${dis(!can())}>Take the offer back</button></section>`;
  else if (isSunday(mon) && my?.state !== 'yes' && !okd(mon, me.kid)) {
    const free = sib(me.kid).filter(k => !okd(mon, k.id) && !takes(mon).some(g => g.from === k.id)).flatMap(k => score(mon, k.id).own.filter(x => !mark(mon, x.key)).map(x => ({ ...x, owner: k.id })));
    if (free.length) out += `<section><h2>Earn ${$$} more today</h2>${my?.state === 'no' ? `<p class="soft">${esc(kidName(my.owner))} said no to your last offer.</p>` : ''}<p>Offer to do one chore for a brother or sister. If they say yes and you finish it, ${$$} of their allowance is yours.</p><ul class="list">${free.map(x => `<li><button class="tick" id="of-${esc(x.key)}" data-do="offer" data-v="${esc(x.owner + '|' + x.key)}"${dis(!can())}><span>${esc(x.name)}<small>${esc(kidName(x.owner))}’s chore</small></span></button></li>`).join('')}</ul></section>`;
  }
  return out;
}

// ---------- The wheel ----------
const wheel = () => S.wheel || WHEEL;
const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const spinId = (w, kid) => `${w}_${kid}`;
// The oldest approved full week this kid hasn't spun for yet
const nextSpin = kid => !S.extras || !S.wheel?.on || live(S.wheel.slices).length < 2 ? null : Object.keys(S.weeks).sort().find(w => w >= cfg().start && okd(w, kid)?.full && !S.spins.some(s => s.id === spinId(w, kid))) || null;
const PAINT = ['--k0', '--k1', '--k2', '--p'];
function wheelArt(slices) {
  const xs = live(slices), sum = odds(slices); let a = 0;
  const pt = (deg, rad) => { const t = (deg - 90) * Math.PI / 180; return `${(Math.cos(t) * rad).toFixed(2)} ${(Math.sin(t) * rad).toFixed(2)}`; };
  const cut = (t, n) => t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
  const parts = xs.map((x, i) => {
    const w = x.odds / sum * 360, from = a, mid = a + w / 2; a += w;
    const c = PAINT[xs.length % 4 === 1 && i === xs.length - 1 ? 1 : i % 4], arc = w * Math.PI / 180 * 100;
    let rows = [x.short || x.name];
    if (rows[0].length > 15 && arc > 38) { const words = x.name.split(' '); let k = 1; while (k < words.length - 1 && words.slice(0, k + 1).join(' ').length <= x.name.length / 2 + 2) k++; rows = [words.slice(0, k).join(' '), words.slice(k).join(' ')]; }
    const size = Math.min(14, Math.max(8, arc * .8)), n = Math.floor(106 / (size * .5));
    return `<path d="M0 0L${pt(from, 150)}A150 150 0 ${w > 180 ? 1 : 0} 1 ${pt(a, 150)}Z" fill="var(${c})" stroke="#1b1f3b" stroke-width="2"/><g transform="rotate(${(mid - 90).toFixed(2)})"><text x="143" font-size="${size.toFixed(1)}" text-anchor="end">${rows.map((t, j) => `<tspan x="143" y="${((j - (rows.length - 1) / 2) * size * 1.1 + size * .34).toFixed(1)}">${esc(cut(t, n))}</tspan>`).join('')}</text></g>`;
  }).join('');
  return `<svg class="wheel" viewBox="-160 -166 320 326" role="img" aria-label="Prize wheel"><g class="disc">${parts}<circle r="17" fill="#fff" stroke="#1b1f3b" stroke-width="3"/></g><path d="M-13 -164h26l-13 30z" fill="#1b1f3b" stroke="#fff" stroke-width="2"/></svg>`;
}
const chance = (x, slices) => { const p = x.odds / (odds(slices) || 1) * 100; return (p >= 10 || p === 0 ? Math.round(p) : Math.round(p * 10) / 10) + '%'; };
const oddsList = slices => `<ul class="list hist">${live(slices).map(x => `<li><span>${esc(x.name)}</span><b>${chance(x, slices)}</b></li>`).join('')}</ul>`;

// The pop-up: an offer to answer, or a spin
function pop(html) { const box = $('#pop'); if (!html) { box.hidden = true; box.firstElementChild.innerHTML = ''; S.pop = null; for (const q of ['#main', '#band', 'nav', '#foot']) { const el = $(q); if (el) el.inert = false; } return draw(); } box.firstElementChild.innerHTML = html; box.hidden = false; for (const q of ['#main', '#band', 'nav', '#foot']) { const el = $(q); if (el) el.inert = true; } $('#pop button, #pop select')?.focus?.({ preventScroll: true }); }
const met = new Set();
function greet() { // what waits for someone when they come in
  if (!S.ready || S.pop || !can()) return;
  if (boss() && !S.form) { const r = waiting().find(x => !met.has(x.id)); if (r) { met.add(r.id); return openAsk(r); } }
  if (!S.extras || !me.kid) return;
  const o = offersToMe().find(x => !met.has(x.id + x.at));
  if (o) { met.add(o.id + o.at); return openOffer(o); }
  const w = nextSpin(me.kid);
  if (w && !met.has(w)) { met.add(w); openSpin(me.kid); }
}
// ---------- Asking for something on the calendar ----------
// A kid's request sits on its own. The calendar changes only when a parent says yes, and the event
// then takes the request's id, so two parents answering at once can't add it twice.
const waiting = () => S.asks.filter(x => x.state === 'asked').sort((a, b) => a.at - b.at);
const askWhen = x => `${LONG[dow(x.date)]}, ${nice(x.date)}, ${x.time ? when(x) : 'all day'}`;
const said = x => x.by === 'mom' ? 'Mom' : x.by === 'dad' ? 'Dad' : 'A parent';
const askBody = x => `<p class="big ask">${esc(x.title)}</p><p>${askWhen(x)}${x.place ? '<br>' + esc(x.place) : ''}</p>${who(x)}${(xs => xs.length ? `<p class="soft">Already that day: ${xs.map(e => `${esc(e.title)}${e.time ? ', ' + when(e) : ''}`).join('; ')}.</p>` : '')(on(x.date, ''))}`;
const askButtons = (x, tag) => `<button class="go" id="ay-${tag}${esc(x.id)}" data-do="askYes" data-v="${esc(x.id)}"${dis(!boss())}>Yes, add it</button><button id="ac-${tag}${esc(x.id)}" data-do="askChange" data-v="${esc(x.id)}"${dis(!boss())}>Change it first</button><button id="an-${tag}${esc(x.id)}" data-do="askNo" data-v="${esc(x.id)}"${dis(!boss())}>No</button>`;
function openAsk(x) { S.pop = { ask: x.id }; pop(`<h2 id="pop-h">${esc(kidName(x.kid))} asks to add this to the calendar</h2>${askBody(x)}<div class="bar">${askButtons(x, 'p-')}<button class="quiet" id="later" data-do="shut">Decide later</button></div>`); }
function askBar() {
  if (!S.asksOn) return '';
  if (me.role === 'parent') return waiting().map(x => `<section class="tell"><h3>${esc(kidName(x.kid))} asks to add this</h3><div>${askBody(x)}</div><div class="bar">${askButtons(x, '')}</div></section>`).join('');
  const my = S.asks.filter(x => x.kid === me.kid && (x.state === 'asked' || Date.now() - (x.said || 0) < 14 * 864e5)).sort((a, b) => b.at - a.at);
  return my.length ? `<section><h2>What you asked for</h2><ul class="evs">${my.map(x => { const e = x.state === 'yes' && S.events.find(y => y.id === x.id) || x; return `<li><div><b>${esc(e.title)}</b><small>${askWhen(e)}${e.place ? ' · ' + esc(e.place) : ''}</small><small><b>${x.state === 'asked' ? 'Waiting for Mom or Dad' : x.state === 'no' ? `${said(x)} said no` : `${said(x)} said yes${x.changed ? ', with a change' : ''}`}</b></small></div>${x.state === 'asked' ? `<button class="quiet" id="aw-${esc(x.id)}" data-do="unask" data-v="${esc(x.id)}" aria-label="Take back ${esc(x.title)}"${dis(!can())}>Take it back</button>` : ''}</li>`; }).join('')}</ul></section>` : '';
}
// Saves the answer and the event together, or neither. Firebase refuses it once someone has answered.
function sayAsk(x, yes, event, changed = false) {
  const { id, ...r } = copy(x), next = { ...r, state: yes ? 'yes' : 'no', by: me.name, said: Date.now(), changed };
  let late = false; S.failed = false;
  return save(() => db.many([...(yes ? [['events/' + id, event]] : []), ['requests/' + id, next]]).catch(e => { if (e?.code !== 'denied') throw e; late = true; }), null)?.then(() => {
    if (late) toast('That was already answered or taken back.');
    else if (!S.failed) {
      toast(yes ? `${event.title} is on the calendar.` : `You said no to ${x.title}.`);
      tellThem(x.kid, yes ? { title: `${said({ by: me.name })} said yes to ${event.title}`, body: `${askWhen(event)}. It’s on the calendar${changed ? ', with a change' : ''}.`, page: 'calendar', tag: 'ask-' + id } : { title: `${said({ by: me.name })} said no to ${x.title}`, body: `It was for ${askWhen(x)}.`, page: 'calendar', tag: 'ask-' + id });
    }
    const bad = S.failed; S.failed = false; return !bad;
  });
}
const eventOf = x => ({ title: x.title, kids: x.kids, date: x.date, repeat: 'none', time: x.time, end: x.end, last: '', place: x.place, skip: [] });

function openOffer(o) {
  S.pop = { offer: o.id };
  pop(`<h2 id="pop-h">${esc(kidName(o.helper))} would like to do your chore</h2><p class="big">${esc(o.name)}</p><p>If you say yes and ${esc(kidName(o.helper))} finishes it, ${money(takePay(o.week))} of your allowance goes to ${esc(kidName(o.helper))}. This week then doesn’t count as a full week, so there’s no spin and your streak starts over.</p><div class="bar"><button id="yes" data-do="answer" data-v="yes|${esc(o.id)}">Yes, ${esc(kidName(o.helper))} can do it</button><button id="nope" data-do="answer" data-v="no|${esc(o.id)}">No, I’ll do it</button><button class="quiet" id="later" data-do="shut">Decide later</button></div>`);
}
function openSpin(kid) {
  const w = nextSpin(kid); if (!w) return;
  S.pop = { kid, w };
  pop(`<h2 id="pop-h">${me.kid ? 'You finished a full week!' : `A spin for ${esc(kidName(kid))}`}</h2><p>Week of ${nice(w)}. One spin, and it counts.</p>${wheelArt(wheel().slices)}<div id="won" aria-live="polite"></div><div class="bar" id="spinbar"><button class="go" id="spin" data-do="spin">Spin the wheel</button><button class="quiet" id="later" data-do="shut">Later</button></div>`);
}
const giftWeek = s => { let w = addDays(s.week, 7); if (w < monday(today())) w = monday(today()); for (let i = 0; i < 4 && (okd(w, s.kid) || !givable(w, s.kid).length); i++) w = addDays(w, 7); return w; };
const givable = (w, kid) => score(w, kid).own.filter(x => !x.from && !mark(w, x.key));
function giveForm(s) {
  const w = giftWeek(s), xs = givable(w, s.kid), to = [...sib(s.kid).filter(k => !okd(w, k.id)).map(k => [k.id, k.name]), ['mom', 'Mom'], ['dad', 'Dad']];
  return `<form id="give" class="rows" data-id="${esc(s.id)}" data-week="${w}"><label>Chore for the week of ${nice(w)}<select id="g-key">${xs.map(x => `<option value="${esc(x.key)}">${esc(x.name)}${x.day < 0 ? '' : ', ' + LONG[x.day]}</option>`).join('')}</select></label><label>Who has to do it?<select id="g-to">${to.map(([a, b]) => `<option value="${a}">${esc(b)}</option>`).join('')}</select></label><div class="bar"><button class="go" id="g-go">Give it away</button><button type="button" class="quiet" id="later" data-do="shut">Decide later</button></div></form>`;
}
function giveAway() {
  const f = $('#give'), s = S.spins.find(x => x.id === f?.dataset.id), key = $('#g-key').value, to = $('#g-to').value, week = f?.dataset.week;
  if (!s || s.gift || !key) return pop('');
  const x = givable(week, s.kid).find(y => y.key === key); if (!x) return toast('That chore can’t be given away now. Pick another.');
  save(() => db.doc('spins/' + s.id).update({ gift: { week, key, to } }), `${kidName(to)} will do ${x.name.toLowerCase()} the week of ${nice(week)}.`);
  pop('');
}
function wonText(s) {
  const x = prize(s), you = !!me.kid, n = entries(yearOf(s.at))[s.kid] || 0;
  const [h, t] = x.kind === 'none' ? [x.name, 'Finish next week too, and there’s another spin.'] : x.kind === 'money' ? [`${x.name}!`, `${money(x.amount)} is added to what ${you ? 'you’ve' : `${esc(kidName(s.kid))} has`} earned.`]
    : x.kind === 'entry' ? [`${x.name}!`, `That makes ${n} ${n === 1 ? 'entry' : 'entries'} in the ${yearOf(s.at)} drawing.`] : x.kind === 'gift' ? [`${x.name}!`, 'Pick the chore and who gets it.'] : x.kind === 'quiz' ? [`${x.name}!`, `One question, 30 seconds, one try. Get it right and ${you ? 'you pick' : `${esc(kidName(s.kid))} picks`}: ${quizPrizes()}. Once it opens, closing the page counts as a miss.`] : [`${x.name}!`, 'It’s saved under Prizes until it’s used.'];
  return `<p class="big">${esc(h)}</p><p>${t}</p>${x.kind === 'gift' ? giveForm(s) : ''}`;
}

// ---------- Knowledge questions ----------
const quizSet = () => ({ ids: [], money: 2, entries: 5, ...(S.quiz || {}) });
const quizPrizes = (q = quizSet()) => `${money(q.money)} or ${q.entries} sweepstakes ${q.entries === 1 ? 'entry' : 'entries'}`;
const LIMIT = 30, LATE = 45e3;
const freshFor = kid => { const had = new Set(S.quizzes.filter(q => q.kid === kid && !q.again).map(q => q.qid)); return quizSet().ids.filter(id => !had.has(id)); };
const quizLeft = s => { const q = quizOf(s); return prize(s)?.kind === 'quiz' && !s.void && (!q || (q.right && !q.choice)); }; // a question to open, or a prize to pick
function quizState(s) {
  const q = quizOf(s);
  return !q ? 'A question still to answer' : q.pick === undefined && !q.opened || q.pick === undefined && Date.now() - q.opened < LATE ? 'Answering now' : q.right ? (q.choice ? `Right, took ${q.choice === 'money' ? money(q.money) : `${q.entries} entries`}` : 'Right, prize still to pick') : q.pick === -1 || q.pick === undefined ? 'Ran out of time' : 'Not this time';
}
const askHtml = (x, order, tag) => `<p class="soft">${tag}${esc(x.subject)}</p><h2 id="pop-h">${esc(x.q)}</h2><div class="clock" role="timer" aria-label="Seconds left"><i></i><b id="left">${LIMIT}</b></div><div class="opts">${order.map(i => `<button id="op-${i}" data-do="pick" data-v="${i}">${esc(x.options[i])}</button>`).join('')}</div><div id="won" aria-live="assertive"></div><div class="bar" id="spinbar"></div>`;
// Shows one question and waits for a tap or the clock. Gives back the tapped answer, or -1.
async function askOne(x, tag) {
  pop(askHtml(x, shuffle(x.options.map((_, i) => i)), tag)); document.activeElement?.blur?.();
  const p = S.pop, end = Date.now() + LIMIT * 1000; p.pick = null;
  $('#pop .clock i').style.animationDuration = LIMIT + 's';
  while (p.pick === null && Date.now() < end) { const n = Math.ceil((end - Date.now()) / 1000), el = $('#left'); if (el && el.textContent !== String(n)) { el.textContent = n; if (n <= 10) el.parentElement.classList.add('soon'); } await wait(100); }
  const got = p.pick === null ? -1 : p.pick;
  p.pick = got; for (const b of document.querySelectorAll('.opts button')) b.disabled = true;
  if (got < 0 && $('#left')) $('#left').textContent = '0';
  $('#pop .clock')?.classList.add('stop'); $('#op-' + got)?.classList.add('mine');
  return got;
}
function showAnswer(x, got, a) {
  $('#op-' + a)?.classList.add('right'); if (got >= 0 && got !== a) $('#op-' + got)?.classList.add('wrong');
  return got === a ? '<p class="big">That’s right!</p>' : `<p class="big">${got < 0 ? 'Time’s up' : 'Not this time'}</p><p>The answer is <b>${esc(x.options[a])}</b>.</p>`;
}
const choiceHtml = (s, q) => `<p>Pick ${me.kid ? 'your' : 'the'} prize:</p><div class="bar"><button class="go" id="take-money" data-do="takePrize" data-v="money|${esc(s.id)}">${money(q.money)}</button><button class="go" id="take-entries" data-do="takePrize" data-v="entries|${esc(s.id)}">${q.entries} sweepstakes ${q.entries === 1 ? 'entry' : 'entries'}</button></div>`;
async function runQuiz(s) {
  if (quizOf(s)) return pop('');
  if (S.quizzes.length && !freshFor(s.kid).length || !quizSet().ids.length) { pop(''); return toast('There’s no new question right now. It’s saved under Prizes until a parent opens the site.'); }
  const fresh = freshFor(s.kid), qid = fresh[Math.floor(Math.random() * fresh.length)], set = quizSet();
  const p = S.pop = { quiz: s.id, going: true };
  $('#quizgo')?.setAttribute('disabled', '');
  let x, a = null, got = -1;
  S.failed = false; await save(() => db.openQuiz(s.id, { kid: s.kid, qid, money: set.money, entries: set.entries }));
  if (S.failed) { S.failed = false; return pop(''); }
  for (let i = 0; i < 4 && !x; i++) { try { x = (await db.doc('questions/' + qid).get()).data(); } catch { await wait(700); } }
  if (x) { S.pop = p; got = await askOne(x, ''); }
  const put = d => db.doc('quizzes/' + s.id).update(d);
  let ok = false; for (let i = 0; i < 3 && !ok; i++) { try { await put({ pick: got }); ok = true; } catch (e) { if (e?.code === 'denied') { got = -1; } else await wait(700); } }
  try { a = (await db.doc('answers/' + qid).get()).data().a; await put({ right: got === a }); } catch {}
  p.going = false;
  if (S.pop !== p) return;
  if (!x || a === null) { pop(''); return toast('The connection dropped, so this one counts as a miss.'); }
  $('#won').innerHTML = showAnswer(x, got, a) + (got === a ? choiceHtml(s, set) : '');
  $('#spinbar').innerHTML = got === a ? '' : '<button class="go" id="fine" data-do="shut">Done</button>';
  $('#won').scrollIntoView?.({ block: 'nearest' }); $('#take-money, #fine')?.focus?.({ preventScroll: true });
}
async function practiceQuiz() {
  const p = S.pop; p.going = true;
  const got = await askOne(SAMPLE, 'Practice · '); p.going = false; if (S.pop !== p) return;
  $('#won').innerHTML = showAnswer(SAMPLE, got, SAMPLE.a) + (got === SAMPLE.a ? `<p>In a real spin this would win ${quizPrizes()}.</p>` : '');
  $('#spinbar').innerHTML = '<button class="go" id="again" data-do="practice">Practice again</button><button class="quiet" id="fine" data-do="shut">Done</button>';
  $('#won').scrollIntoView?.({ block: 'nearest' }); $('#again')?.focus?.({ preventScroll: true });
}
// Left open too long, on a closed page or a lost phone: it counts as a miss
function closeOld() {
  for (const q of S.quizzes) if (mine(q.kid) && q.opened && q.pick === undefined && Date.now() - q.opened > LATE && !closeOld.did?.has(q.id)) { (closeOld.did ||= new Set()).add(q.id); db.doc('quizzes/' + q.id).update({ pick: -1 }).then(() => db.doc('quizzes/' + q.id).update({ right: false })).catch(() => {}); }
}
// Once a kid has had every question, a parent's visit puts the whole list back for them
function refill() {
  if (!S.know || !S.seenAll) return;
  for (const k of cfg().kids) if (quizSet().ids.length && S.quizzes.some(q => q.kid === k.id && !q.again) && !freshFor(k.id).length && !refill.busy) {
    refill.busy = true;
    const old = S.quizzes.filter(q => q.kid === k.id && !q.again);
    (async () => { for (const q of old) await db.doc('quizzes/' + q.id).update({ again: true }); await db.many(quizSet().ids.concat(old.map(q => q.qid)).filter((x, i, xs) => xs.indexOf(x) === i).map(id => [`seen/${k.id}_${id}`, null])); })().catch(() => {}).then(() => { refill.busy = false; });
  }
}
function quizSetup(no) {
  if (!S.know) return S.extras ? '<h2>Knowledge questions</h2><p>These turn on once the newest rules are published in Firebase.</p>' : '';
  const set = quizSet(), f = S.qForm, by = {};
  for (const x of S.questions) (by[x.subject] ||= []).push(x);
  const t = (k, label, v) => `<label>${label}<input id="qf-${k}" data-qf="${k}" maxlength="200" autocomplete="off" value="${esc(v)}"${no}></label>`;
  const form = f ? `<form id="qform" class="rows card-pad">${t('subject', 'Subject', f.subject)}${t('q', 'Question', f.q)}${t('right', 'Right answer', f.right)}${f.wrong.map((w, i) => t('w' + i, `Wrong answer ${i + 1}`, w)).join('')}<div class="bar"><button class="go" id="qf-save"${no}>Save</button><button type="button" id="qf-no" data-do="qCancel">Cancel</button>${f.id ? `<button type="button" class="quiet" id="qf-del" data-do="qDrop" data-v="${esc(f.id)}"${no}>Delete this question</button>` : ''}</div></form>` : '';
  const load = `<form id="qload" class="rows"><label>One question to a line: subject | question | right answer | wrong | wrong | wrong<textarea id="q-text" spellcheck="false" autocomplete="off"></textarea></label><div class="bar"><button class="go" id="q-load"${no}>Load the questions</button></div></form>`;
  return `<h2>Knowledge questions</h2><p>${S.questions.length ? `${S.questions.length} questions. The kids can’t see this list or the answers.` : 'No questions yet. The Knowledge slice joins the wheel once at least 10 are in.'}</p><div class="kid3"><label>Dollars for a right answer<input id="qz-money" data-set="quizNum" data-v="money" inputmode="decimal" autocomplete="off" value="${esc(set.money)}"${no}></label><label>Or sweepstakes entries<input id="qz-entries" data-set="quizNum" data-v="entries" inputmode="numeric" autocomplete="off" value="${esc(set.entries)}"${no}></label></div>
    ${form}<div class="bar">${f ? '' : `<button id="q-new" data-do="qNew"${no}>Add a question</button>`}${S.questions.length ? `<button id="q-show" data-do="qShow">${S.qOpen ? 'Hide the list' : 'See and edit the list'}</button><button id="q-more" data-do="qMore">${S.qLoad ? 'Close' : 'Paste in several'}</button>` : ''}</div>${!S.questions.length || S.qLoad ? load : ''}
    ${S.qOpen ? Object.keys(by).sort().map(k => `<h3 class="sub">${esc(k)}</h3><ul class="list hist">${by[k].sort((a, b) => a.q.localeCompare(b.q)).map(x => `<li><span>${esc(x.q)}<br><small class="soft">${esc(x.options[S.keys[x.id]] ?? '')}</small></span><button class="quiet" id="qe-${esc(x.id)}" data-do="qEdit" data-v="${esc(x.id)}" aria-label="Edit ${esc(x.q)}"${no}>Edit</button></li>`).join('')}</ul>`).join('') : ''}`;
}
const qId = () => 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const qDocs = (id, x) => { const options = shuffle([x.right, ...x.wrong]); return [['questions/' + id, { subject: x.subject, q: x.q, options }], ['answers/' + id, { a: options.indexOf(x.right) }]]; };
function saveQuestion() {
  const f = S.qForm, v = k => String(f[k] || '').trim(), x = { subject: v('subject'), q: v('q'), right: v('right'), wrong: f.wrong.map(w => w.trim()) };
  if ([x.subject, x.q, x.right, ...x.wrong].some(y => !y)) return toast('Fill in every box first.');
  if (new Set([x.right, ...x.wrong].map(y => y.toLowerCase())).size !== 4) return toast('The four answers have to be different.');
  const id = f.id || qId(), ids = quizSet().ids;
  S.qForm = null; document.activeElement?.blur?.();
  save(() => db.many([...qDocs(id, x), ['config/quiz', { ...quizSet(), ids: ids.includes(id) ? ids : [...ids, id] }]]), f.id ? 'Question changed.' : 'Question added.');
}
async function loadQuestions(text) {
  const { good, bad } = readQuestions(text), have = new Set(S.questions.map(x => x.q.toLowerCase())), add = good.filter(x => !have.has(x.q.toLowerCase()) && have.add(x.q.toLowerCase())).slice(0, 200);
  if (bad.length) return toast(`Line ${bad.slice(0, 3).join(', ')} needs a subject, a question and four different answers, with | between them.`);
  if (!add.length) return toast(good.length ? 'Those questions are already in.' : 'Paste the questions in first.');
  document.activeElement?.blur?.();
  const rows = add.map(x => [qId(), x]), ids = [...quizSet().ids, ...rows.map(r => r[0])], next = ids.length >= 10 && S.wheel ? withQuiz(S.wheel) : null;
  S.failed = false; S.qLoad = false;
  await save(() => db.many([...rows.flatMap(([id, x]) => qDocs(id, x)), ['config/quiz', { ...quizSet(), ids }], ...(next ? [['config/wheel', next]] : [])]), `${add.length} questions are in.${next ? ' Knowledge is on the wheel.' : ''}`);
  S.failed = false;
}

// ---------- Prizes and the yearly sweepstakes ----------
const yearOf = ms => Math.max(+cfg().start.slice(0, 4), new Date(ms).getFullYear());
const entries = year => { const out = {}; for (const s of S.spins) if (!s.void && yearOf(s.at || 0) === year) { const n = prize(s)?.kind === 'entry' ? 1 : quizOf(s)?.choice === 'entries' ? quizOf(s).entries : 0; if (n) out[s.kid] = (out[s.kid] || 0) + n; } return out; };
// The prize is typed in by a parent and saved in Firebase. One name is enough; with two, the winner picks.
const PICTURE = { src: 'img/prize.svg', alt: 'A drawing of a wrapped present' };
const sweepOf = year => ({ prize: '', text: '', park0: '', park1: '', ...S.sweeps['y' + year] });
const totals = (year, n) => `<div class="tally">${cfg().kids.map(k => `<div style="--c:${colour(k.id)}"><span>${esc(k.name)}</span><b>${n[k.id] || 0}</b><small>${n[k.id] === 1 ? 'entry' : 'entries'}</small></div>`).join('')}</div>`;
function park(year, i, w, par) {
  const name = w['park' + i]; if (!name && !par) return '';
  const own = S.photos[`${year}_${i}`];
  return `<figure class="park">${own ? `<img src="${esc(own)}" alt="${esc(name)}">` : `<img src="${PICTURE.src}" alt="${esc(PICTURE.alt)}" width="900" height="506">`}<figcaption><b>${esc(name || (i ? 'Second choice, not filled in' : 'First choice, not filled in'))}</b></figcaption>
    ${par ? `<label class="file">${own ? 'Change your photo' : 'Use your own photo'}<input type="file" accept="image/*" id="ph-${year}-${i}" data-set="photo" data-v="${year}_${i}"${dis(!can())}></label>${own ? `<button class="quiet" id="px-${year}-${i}" data-do="dropPhoto" data-v="${year}_${i}"${dis(!can())}>Remove your photo</button>` : ''}` : ''}</figure>`;
}
function sweepPage(year) {
  const w = sweepOf(year), n = entries(year), sum = Object.values(n).reduce((a, b) => a + b, 0), open = today() >= `${year}-12-01`, par = me.role === 'parent', no = dis(!can());
  const field = (k, label, max) => `<label>${label}<input id="sw-${k}-${year}" data-set="sweep" data-v="${year}|${k}" maxlength="${max}" autocomplete="off" value="${esc(w[k])}"${no}></label>`;
  return `${w.winner ? `<section class="tell"><p class="big">${esc(kidName(w.winner.kid))} won!</p><p class="soft">Drawn ${nice(w.winner.on)}.</p>${par ? `<button class="quiet" id="undraw-${year}" data-do="undraw" data-v="${year}"${no}>Undo the drawing</button>` : ''}</section>` : ''}
    <h2>What the winner gets</h2><p class="big">${w.prize ? esc(w.prize) : 'Still a surprise'}</p>${w.text ? `<p>${esc(w.text)}</p>` : ''}<div class="parks">${park(year, 0, w, par)}${w.park0 && w.park1 ? '<b class="or">or</b>' : ''}${park(year, 1, w, par)}</div>
    <h2>How it works</h2><p>Entries come from the wheel and from Knowledge questions. Each one is another chance in the drawing${w.winner ? '' : `, which opens December 1, ${year}`}.</p>
    ${par && !w.winner ? `<div class="bar"><button id="draw-${year}" data-do="drawing" data-v="${year}"${dis(!can() || !open || !sum)}>Draw the ${year} winner</button></div>` : ''}
    ${par ? `<h2>Change the prize</h2><div class="rows card-pad">${field('prize', 'Prize', 80)}${field('text', 'Details', 240)}${field('park0', 'First choice, if the winner gets to pick', 60)}${field('park1', 'Second choice', 60)}</div>` : ''}`;
}

// ---------- Alerts on phones and tablets ----------
const subsFor = who => S.devices.filter(d => d.who === who);
const tellThem = async (who, m) => { try { const xs = subsFor(who), r = await A.send(S.alerts.url, xs, m); if (me.role === 'parent') r.codes.forEach((c, i) => { if (c === 404 || c === 410) db.doc('devices/' + xs[i].id).delete().catch(() => {}); }); return r; } catch { return null; } };
const hereId = () => S.here && A.idOf(myId(), S.here.endpoint);
const alertsOn = () => S.devices.some(d => d.id === hereId());
function alertBox() {
  if (!S.extras || !S.alerts.url) return '';
  const what = me.kid ? `when a brother or sister offers to do your chore or answers your offer${S.asksOn ? ', and when Mom or Dad answers a calendar request' : ''}` : `when a kid says their chores are done${S.asksOn ? ' or asks to add something to the calendar' : ''}`;
  return `<section><h2>Alerts</h2>${alertsOn() ? `<p>Alerts are on for this device. You get one ${what}.</p><div class="bar"><button id="al-off" data-do="alertsOff">Turn them off here</button></div>`
    : !A.canPush() ? `<p>${A.isApple() ? 'On an iPhone or iPad, add this site to the home screen first, then open it from there and look here again.' : 'This browser can’t show alerts. Anything new still shows when you open the site.'}</p>`
    : `<p>Get an alert on this device ${what}.</p><div class="bar"><button id="al-on" data-do="alertsOn"${dis(!can() || S.asking)}>Turn on alerts here</button></div>`}</section>`;
}
function alertSetup(no) {
  if (!S.extras) return '';
  return `<h2>Alerts</h2><label>Address from your Google script<input id="al-url" data-set="alertUrl" autocomplete="off" spellcheck="false" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(S.alerts.url || '')}"${no}></label>${S.alerts.url ? `<p class="soft">Next, turn alerts on at the bottom of the Chores page on each phone or tablet.</p>${S.devices.length ? `<ul class="list hist">${S.devices.map(d => `<li><span>${esc(d.name || 'Device')}<br><small class="soft">${d.who === 'parent' ? 'Mom or Dad' : esc(kidName(d.who))}</small></span><button class="quiet" id="dx-${esc(d.id)}" data-do="dropDevice" data-v="${esc(d.id)}"${no}>Remove</button></li>`).join('')}</ul><div class="bar"><button id="al-test" data-do="alertTest"${dis(!boss() || S.asking)}>Send a test alert</button></div>` : ''}` : '<p class="soft">Alerts stay off until this is filled in.</p>'}`;
}
function wheelSetup(no) {
  if (!S.extras) return '<h2>Prize wheel, takeovers and alerts</h2><p>These turn on once the new rules are published in Firebase.</p>';
  const w = wheel(), kinds = v => Object.entries(KINDS).map(([a, b]) => `<option value="${a}"${a === v ? ' selected' : ''}>${b}</option>`).join('');
  return `<h2>Prize wheel</h2><label class="check"><input type="checkbox" id="won-on" data-set="wOn"${w.on ? ' checked' : ''}${no}>A full week earns a spin</label><label class="check"><input type="checkbox" id="w-prac" data-set="wPractice"${w.practice === false ? '' : ' checked'}${no}>Show a practice spin that wins nothing</label><p class="soft">A bigger share means a bigger slice and a better chance.</p><div class="rows">${w.slices.map(x => `<div class="row slice"><label>Prize<input id="wn-${esc(x.id)}" data-set="wName" data-v="${esc(x.id)}" maxlength="40" value="${esc(x.name)}"${no}></label><label>Kind<select id="wk-${esc(x.id)}" data-set="wKind" data-v="${esc(x.id)}"${no}>${kinds(x.kind)}</select></label><label>Share<input id="wo-${esc(x.id)}" data-set="wOdds" data-v="${esc(x.id)}" inputmode="decimal" autocomplete="off" value="${esc(x.odds)}"${no}></label>${x.kind === 'money' ? `<label>Dollars<input id="wa-${esc(x.id)}" data-set="wAmount" data-v="${esc(x.id)}" inputmode="decimal" autocomplete="off" value="${esc(x.amount)}"${no}></label>` : ''}<button class="quiet" id="wx-${esc(x.id)}" data-do="wDrop" data-v="${esc(x.id)}" aria-label="Remove ${esc(x.name)}"${dis(!boss() || live(w.slices).length <= 2 && x.odds > 0)}>Remove</button><p class="soft">Chance: ${chance(x, w.slices)}</p></div>`).join('')}</div><div class="bar"><button id="w-add" data-do="wAdd"${dis(!boss() || w.slices.length >= 16)}>Add a prize</button></div>`;
}

const views = {
  sweeps() {
    const year = yearOf(Date.now()), last = year - 1, w = sweepOf(last), past = Object.keys(entries(last)).length && !w.winner; // last year's page stays until its winner is drawn
    const show = past ? last : year;
    return ['var(--p)', `<h1>${show} sweepstakes</h1>${totals(show, entries(show))}`, sweepPage(show) + (past || !w.winner ? '' : `<h2>${last} winner</h2><p>${esc(kidName(w.winner.kid))} won ${w.prize ? esc(w.prize) : 'the prize'}.</p>`)];
  },

  prizes() {
    const par = me.role === 'parent', ks = par ? cfg().kids : cfg().kids.filter(k => k.id === me.kid), w = wheel();
    const spins = ks.map(k => { const n = nextSpin(k.id); return n ? `<button class="go" id="sp-${k.id}" data-do="openSpin" data-v="${k.id}"${dis(!can())}>${par ? `Spin for ${esc(k.name)}` : 'Spin the wheel'}</button>` : ''; }).join('');
    const held = S.spins.filter(s => ks.some(k => k.id === s.kid) && !s.void && ['other', 'gift', 'quiz'].includes(prize(s)?.kind)).sort((a, b) => b.at - a.at);
    const row = s => { const x = prize(s), g = s.gift, txt = x.kind === 'gift' ? (g ? `Gave a chore to ${esc(kidName(g.to))}, week of ${nice(g.week)}` : 'A chore still to give away') : x.kind === 'quiz' ? quizState(s) + (par && quizOf(s) && S.know ? `<br>${esc(S.questions.find(y => y.id === quizOf(s).qid)?.q || 'A question since deleted')}` : '') : s.used ? `Used ${nice(s.used)}` : 'Not used yet';
      return `<li><span>${par ? esc(kidName(s.kid)) + ': ' : ''}${esc(x.name)}<br><small class="soft">${txt}</small></span>${x.kind === 'gift' && !g ? `<button id="gv-${esc(s.id)}" data-do="openGive" data-v="${esc(s.id)}"${dis(!can())}>Choose</button>` : ''}${x.kind === 'quiz' && quizLeft(s) ? `<button id="qz-${esc(s.id)}" data-do="openQuiz" data-v="${esc(s.id)}"${dis(!can())}>${quizOf(s) ? 'Pick the prize' : 'Answer it'}</button>` : ''}${par && x.kind === 'other' ? `<button id="us-${esc(s.id)}" data-do="used" data-v="${esc(s.id)}"${dis(!can())}>${s.used ? 'Not used after all' : 'Mark used'}</button>` : ''}${par ? `<button class="quiet" id="vo-${esc(s.id)}" data-do="void" data-v="${esc(s.id)}"${dis(!can())}>Cancel</button>` : ''}</li>`; };
    const recent = S.spins.filter(s => s.at && !s.void).sort((a, b) => b.at - a.at).slice(0, 8);
    return ['var(--p)', `<h1>Prizes</h1><p class="lead">${w.on ? 'Finish a full week. Once a parent approves it, there’s a spin.' : 'The wheel is off right now.'}</p>${spins ? `<div class="bar">${spins}</div>` : ''}`,
      `<div class="two"><section>${w.on ? `<h2>The wheel</h2>${wheelArt(w.slices)}${w.practice === false ? '' : `<div class="bar"><button id="practice" data-do="practice">Practice spin</button><span class="soft">Wins nothing and uses up nothing.</span></div>`}<details><summary>Every prize and its chance</summary>${oddsList(w.slices)}</details>` : ''}</section><section><h2>${par ? 'Prizes to hand out' : 'Your prizes'}</h2>${held.length ? `<ul class="list hist">${held.map(row).join('')}</ul>` : '<p class="soft">Nothing here yet.</p>'}${recent.length ? `<h2>Latest spins</h2><ul class="list hist">${recent.map(s => `<li><span>${esc(kidName(s.kid))}: ${esc(prize(s).name)}</span><small class="soft">${nice(dayOf(s.at))}</small></li>`).join('')}</ul>` : ''}</section></div>`];
  },

  calendar() {
    const m = S.month, first = monday(m + '-01'), now = today(), f = S.form, wish = f?.wish, no = dis(!(wish ? can() : boss()));
    const len = (num(shiftMonth(m, 1) + '-01') - num(first)), cells = Math.ceil(len / 7) * 7;
    const name = new Date(num(m + '-01') * 864e5).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const band = `<div class="week"><button class="arrow" id="mprev" data-do="month" data-v="-1" aria-label="Month before">‹</button><button class="arrow" id="mnext" data-do="month" data-v="1" aria-label="Month after">›</button><button id="mnow" data-do="month" data-v="0">Today</button></div><h1>${name}</h1><div class="week filter" style="margin:14px 0 0">${[{ id: '', name: 'Everyone' }, ...cfg().kids].map(k => `<button id="only-${k.id}" data-do="only" data-v="${k.id}" aria-pressed="${S.only === k.id}">${esc(k.name)}</button>`).join('')}</div>`;
    const grid = DAYS.map(d => `<span>${d}</span>`).join('') + Array.from({ length: cells }, (_, i) => {
      const d = addDays(first, i), es = on(d, S.only), cs = [...new Set(es.flatMap(e => e.kids.length ? e.kids.map(colour) : ['var(--p)']))];
      return `<button id="d-${d}" data-do="day" data-v="${d}" class="${d.slice(0, 7) === m ? '' : 'out '}${d === now ? 'now' : ''}" aria-pressed="${d === S.day}" aria-label="${LONG[i % 7]}, ${nice(d)}, ${es.length} event${es.length === 1 ? '' : 's'}">${+d.slice(8)}<span class="dots">${cs.map(c => `<i style="--c:${c}"></i>`).join('')}</span></button>`;
    }).join('');
    const here = on(S.day, S.only), soon = span(now, 30, S.only).slice(0, 20);
    const saved = f?.id && S.events.find(e => e.id === f.id);
    const field = (k, label, type, extra = '') => `<label class="${type === 'text' ? '' : 'half'}">${label}<input type="${type}" id="f-${k}" data-ev="${k}" value="${esc(f[k] || '')}" autocomplete="off" ${extra}${no}></label>`;
    const form = !f ? '' : `<h2 id="formhead">${f.id ? 'Change this event' : f.ask ? 'Change it, then add it' : wish ? 'Ask to add something' : 'Add an event'}</h2>${wish ? '<p>Mom and Dad get this, and it goes on the calendar once one of them says yes.</p>' : ''}<form id="evform" class="form" novalidate>${field('title', 'What is it?', 'text', 'maxlength="80" placeholder="Dentist, soccer practice"')}
      <fieldset><legend>Who is it for? Leave all empty for the whole family.</legend>${cfg().kids.map(k => `<label class="check"><input type="checkbox" id="f-kid-${k.id}" data-ev="kids" value="${k.id}"${f.kids.includes(k.id) ? ' checked' : ''}${no}>${esc(k.name)}</label>`).join('')}</fieldset>
      ${field('date', f.repeat === 'none' ? 'Date' : 'First date', 'date')}${wish ? '' : `<label class="half">Repeats<select id="f-repeat" data-ev="repeat"${no}>${Object.entries(REPEAT).map(([a, b]) => `<option value="${a}"${a === f.repeat ? ' selected' : ''}>${b}</option>`).join('')}</select></label>`}
      ${field('time', 'Starts', 'time')}${field('end', 'Ends', 'time')}${wish ? '' : field('last', f.repeat === 'none' ? 'Last day, if it runs several days' : 'Repeat until, if it stops', 'date')}${field('place', wish ? 'Where is it?' : 'Place or note', 'text', 'maxlength="120"')}
      ${saved && saved.repeat !== 'none' ? '<p class="soft">Changes here apply to every date in this series.</p>' : ''}
      <div class="bar"><button class="go" id="f-save"${no}>${wish ? 'Ask Mom and Dad' : f.ask ? 'Add it to the calendar' : 'Save'}</button><button type="button" id="f-cancel" data-do="cancel">Cancel</button>${saved && saved.repeat !== 'none' ? `<button type="button" id="f-skip" data-do="skip"${no}>Skip only ${nice(f.at)}</button>` : ''}${saved ? `<button type="button" class="quiet" id="f-del" data-do="remove"${no}>Delete${saved.repeat !== 'none' ? ' every date' : ''}</button>` : ''}</div></form>`;
    return ['var(--p)', band, `${f ? '' : askBar()}<div class="two"><section><div class="month">${grid}</div></section><section>${form || `<h2>${LONG[dow(S.day)]}, ${nice(S.day)}</h2>${here.length ? `<ul class="evs">${here.map(e => evRow(e, S.day, 'a')).join('')}</ul>` : '<p class="soft">Nothing on this day.</p>'}${me.role === 'parent' ? `<div class="bar"><button class="go" id="f-new" data-do="fresh"${no}>Add an event</button></div>` : S.asksOn ? `<div class="bar"><button class="go" id="f-ask" data-do="wish"${dis(!can())}>Ask to add something</button></div>` : ''}`}<h2>Next 30 days</h2>${soon.length ? `<ul class="evs">${soon.map(([e, d]) => evRow(e, d, 'b', true)).join('')}</ul>` : '<p class="soft">Nothing coming up yet.</p>'}</section></div>`];
  },

  chores() {
    const c = cfg(), mon = S.week, now = monday(today()), t = mon === now ? dow(today()) : mon < now ? 7 : -1;
    const s = score(mon, S.kid), won = okd(mon, S.kid), left = s.all - s.done, base = weekCfg(mon).amount, full = Math.max(0, base - takePay(mon) * s.gave.length), amt = won ? won.amount : pay(mon, S.kid), before = streak(mon, S.kid), extra = s.gave.length ? 0 : bonusFor(before, weekCfg(mon)), more = takePay(mon) * s.extra.length, off = dock(weekCfg(mon));
    const lead = won ? `Approved. ${money(won.amount)} earned!` : !s.all ? 'No chores this week.' : mon > now ? `${mon === home() && mon > now ? `The first week starts ${LONG[0]}, ${nice(mon)}. ` : ''}Finish all ${s.all} for ${money(cents(full + extra))}.` : !left ? `All done! ${money(amt)} is waiting for a parent’s check.` : `${s.done} of ${s.all} done. Finish them all for ${money(cents(full + extra + more))}. Each one missed takes ${money(off)} off.`;
    const band = weekBar() + `<div class="kids">${c.kids.map(k => { const q = score(mon, k.id); return `<button id="pick-${k.id}" data-do="kid" data-v="${k.id}" aria-pressed="${k.id === S.kid}">${esc(k.name)}<small>${q.done} of ${q.all}</small></button>`; }).join('')}</div><h1>${esc(kidName(S.kid))}</h1><p class="lead">${lead}</p><div class="plates">${s.p.map(x => plate(mark(mon, x.key))).join('')}<span class="coin${won ? ' won' : ''}" aria-label="Earned so far">${won || mon <= now ? money(amt) : money(full)}</span></div>`;
    const groups = [
      [`Taken over, worth ${money(takePay(mon))}`, x => x.extra],
      ['Today', x => x.day >= 0 && x.day === t],
      ['Catch up before Sunday’s check', x => x.day >= 0 && x.day < t],
      ['Any day this week', x => x.day < 0],
      ['Later this week', x => x.day > t && x.day >= 0]
    ];
    if (t === 7) groups[2][0] = 'Dish nights and set days';
    if (t === -1) groups[4][0] = 'Set days';
    const box = ([title, f]) => { const xs = (title.startsWith('Taken over') ? s.p : s.own).filter(f); return xs.length ? `<section><h2>${title}</h2><ul class="list">${xs.map(x => { const m = mark(mon, x.key); return `<li><button class="tick" style="--c:${colour(S.kid)}" id="t-${esc(x.key)}" data-do="tick" data-v="${esc(x.key)}" aria-pressed="${!!m}"${dis(!mine(S.kid) || mon > now)}><i>${CHECK}</i><span><span class="n">${esc(x.name)}</span><small>${x.from ? `From ${esc(kidName(x.from))}. ` : ''}${m === 2 ? 'Excused by a parent' : m === 3 ? 'Mulligan used. Tap to take it back.' : x.day < 0 ? 'By Sunday' : LONG[x.day]}</small></span></button></li>`; }).join('')}</ul></section>` : ''; };
    const evs = span(mon, 7, S.kid);
    const mu = mulligan(mon, S.kid), openOnes = s.own.filter(x => !mark(mon, x.key)), month = new Date(num(mon) * 864e5).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
    const mull = !rule('mull') || mon > now ? '' : `<section><h2>Mulligan</h2>${mu ? `<p>${esc(kidName(S.kid))} used ${month}’s mulligan on ${esc(mu.name.toLowerCase())}, week of ${nice(mu.week)}.</p>` : won ? `<p>${month}’s mulligan wasn’t used this week.</p>` : S.pickMull && openOnes.length ? `<p>Which chore should it cover this week?</p><ul class="list">${openOnes.map(x => `<li><button class="tick" id="mu-${esc(x.key)}" data-do="useMull" data-v="${esc(x.key)}"${dis(!mine(S.kid))}><span>${esc(x.name)}<small>${x.day < 0 ? 'By Sunday' : LONG[x.day]}</small></span></button></li>`).join('')}</ul><div class="bar"><button id="mu-no" data-do="pickMull" data-v="">Keep it for later</button></div>` : `<p>One chore can be skipped in ${month}, and it still counts as done. If it isn’t used, it’s gone at the end of the month.</p><div class="bar"><button id="mu-go" data-do="pickMull" data-v="1"${dis(!mine(S.kid) || !openOnes.length)}>Use ${month}’s mulligan</button></div>`}</section>`;
    const run = before + (isFull(mon, S.kid) ? 1 : 0), need = rule('sAfter', weekCfg(mon)), per = rule('sPer', weekCfg(mon));
    const run2 = !per ? '' : `<section><h2>Streak</h2><div class="pips" role="img" aria-label="${run} full weeks in a row">${Array.from({ length: Math.max(need, Math.min(run, 12)) }, (_, i) => `<i${i < run ? ' class="on"' : ''} style="--c:${colour(S.kid)}"></i>`).join('')}<b>${run} full week${run === 1 ? '' : 's'} in a row</b></div><p>${won ? (won.bonus ? `This week’s pay includes a ${money(won.bonus)} streak bonus.` : '') : extra ? `A full week now adds a ${money(extra)} streak bonus.` : run >= need ? `The streak bonus starts next week, with ${money(bonusFor(run, cfg()))} for another full week.` : `${need - run} more full week${need - run === 1 ? '' : 's'}, then every full week after that adds a bonus.`}</p></section>`;
    return [colour(S.kid), band, `${mon > now ? '' : doneBar(mon, s, won) + offerBar(mon)}<div class="two">${groups.map(box).join('')}${mon > now ? '' : run2}${mull}${evs.length ? `<section><h2>On the calendar</h2><ul class="evs">${evs.map(([e, d]) => evRow(e, d, '', true)).join('')}</ul></section>` : ''}</div>${mon > now ? '<p class="soft">This week hasn’t started, so there’s nothing to tick yet.</p>' : ''}${owed()}${race()}${alertBox()}`];
  },

  week() {
    const mon = S.week, c = weekCfg(mon), isNow = mon === monday(today()), d0 = dow(today());
    const tick = key => mark(mon, key) ? (['', 'Done', 'Excused', 'Mulligan'][mark(mon, key)]) : '';
    const days = DAYS.map((d, i) => { const k = dishKid(c, mon, i), h = holder(mon, `dish${i}_${k}`, k); return `<li style="--c:${colour(h.kid)}"${isNow && i === d0 ? ' class="now"' : ''}><b>${d}</b><span>${esc(kidName(h.kid, c))}${h.from ? `, for ${esc(kidName(h.from))}` : ''}</span><em>${h.key && k !== 'p' ? tick(h.key) : ''}</em></li>`; }).join('');
    const moved = [...gifts(mon), ...takes(mon)].filter(g => !g.key.startsWith('dish')).map(g => { const j = plan(c, mon).find(x => x.key === g.key) || jobs(mon).find(x => x.key === newKey(g)); return `<li><span>${esc(j?.name || 'A chore')}: ${esc(kidName(g.to))} does it for ${esc(kidName(g.from))}</span><b>${/^k/.test(g.to) ? tick(newKey(g)) : ''}</b></li>`; }).join('');
    const rot = c.chores.filter(x => x.who === 'rotate'), rest = c.chores.filter(x => x.who !== 'rotate');
    const wk = [0, 7, 14].map(n => addDays(mon, n));
    const dayWord = x => x.day < 0 ? '' : ` <span class="soft">${DAYS[x.day]}</span>`;
    const rots = rot.length ? `<table class="jobs"><thead><tr><th>Job</th>${wk.map(w => `<th>${nice(w)}</th>`).join('')}</tr></thead><tbody>${rot.map(x => `<tr><td>${esc(x.name)}${dayWord(x)}</td>${wk.map((w, i) => { const q = i ? cfg() : c, live = q.chores.some(y => y.id === x.id && y.who === 'rotate');
      if (!live) return '<td></td>'; const k = jobKid(q, w, x.id); return `<td><b style="--c:${colour(k)}">${esc(kidName(k, c))}</b>${i ? '' : `<br>${tick(`${x.id}_${k}`)}`}</td>`; }).join('')}</tr>`).join('')}</tbody></table>` : '<p class="soft">No rotating jobs yet. Add one in Setup.</p>';
    const own = rest.length ? `<h2>Each kid’s own chores</h2><table><thead><tr><th>Chore</th>${c.kids.map(k => `<th>${esc(kidName(k.id))}</th>`).join('')}</tr></thead><tbody>${rest.map(x => `<tr><td>${esc(x.name)}${dayWord(x)}</td>${c.kids.map(k => `<td>${x.who === 'all' || x.who.split('+').includes(k.id) ? tick(`${x.id}_${k.id}`) || '<span class="soft">To do</span>' : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
    return ['var(--p)', weekBar() + '<h1>Whose turn is it?</h1>', `<div class="two"><section><h2>Dishes</h2><ul class="days">${days}</ul></section><section><h2>Rotating jobs</h2>${rots}${own}${moved ? `<h2>Changed hands</h2><ul class="list hist">${moved}</ul>` : ''}</section></div>${(xs => xs.length ? `<h2>Events this week</h2><ul class="evs">${xs.map(([e, d]) => evRow(e, d, '', true)).join('')}</ul>` : '')(span(mon, 7, ''))}`];
  },

  payday() {
    const mon = S.week, now = monday(today()), wc = weekCfg(mon);
    const wait = Object.keys(S.weeks).filter(w => w >= cfg().start && w < now && w !== mon).sort().flatMap(w => weekCfg(w).kids.filter(k => { const q = score(w, k.id); return q.all && !okd(w, k.id); }).map(k => [w, k.id]));
    const cards = cfg().kids.map(k => {
      const q = score(mon, k.id), a = okd(mon, k.id), open = q.own.filter(x => !mark(mon, x.key)), said = asked(mon, k.id), late = q.gave.filter(g => !g.done).length, got = pay(mon, k.id), bon = bonus(mon, k.id), mull = q.own.find(x => mark(mon, x.key) === 3), due = (!open.length && !late) || mon < now || dow(today()) === 6;
      return `<section class="card" style="--c:${colour(k.id)}"><h3>${esc(k.name)}</h3><div>${a ? `<p><b>Approved, ${money(a.amount)} earned</b></p>${a.missed ? `<p class="soft">${a.missed} missed</p>` : a.bonus ? `<p class="soft">Includes a ${money(a.bonus)} streak bonus</p>` : ''}<button id="un-${k.id}" data-do="unapprove" data-v="${k.id}"${dis(!can())}>Undo approval</button>`
        : mon > now ? '<p class="soft">Not started yet.</p>'
        : `${said > 0 ? `<p class="said"><b>Says it’s all done</b><br>${new Date(said).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' })}</p>` : said < 0 ? '<p class="soft">Sent back to finish</p>' : ''}<p>${q.done} of ${q.all} done${mull ? `, with a mulligan on ${esc(mull.name.toLowerCase())}` : ''}</p>${bon ? `<p class="soft">${money(wc.amount)} plus a ${money(bon)} streak bonus</p>` : ''}${q.extra.map(x => `<p class="soft">${esc(x.name)}, taken over from ${esc(kidName(x.from))}: ${mark(mon, x.key) ? `done, adds ${money(takePay(mon))}` : 'not done yet'}</p>`).join('')}${q.gave.map(g => `<p class="soft">${esc(kidName(g.to))} took over ${esc(g.name.toLowerCase())}: ${g.done ? `done, and gets ${money(takePay(mon))} of this` : 'not done yet'} <button class="quiet" id="ut-${g.to}" data-do="untake" data-v="${g.to}"${dis(!can())}>Undo</button></p>`).join('')}${open.length ? `<ul>${open.map(x => `<li><span>${esc(x.name)}${x.day < 0 ? '' : ', ' + DAYS[x.day]}</span><button class="quiet" id="ex-${esc(x.key)}" data-do="excuse" data-v="${esc(x.key)}"${dis(!can())}>Excuse</button></li>`).join('')}</ul>` : ''}${q.missed ? `<p class="soft">${money(Math.min(wc.amount, dock(wc) * q.missed))} off for ${q.missed} not done</p>` : ''}<button${due ? ' class="go"' : ''} id="ok-${k.id}" data-do="approve" data-v="${k.id}"${dis(!can() || !(q.all || q.gave.length))}>${due ? `Approve ${money(got)}` : `Close the week early at ${money(got)}`}</button>${said > 0 ? `<button id="no-${k.id}" data-do="sendBack" data-v="${k.id}"${dis(!can())}>Not yet, send it back</button>` : ''}`}</div></section>`;
    }).join('');
    const bals = cfg().kids.map(k => { const b = balance(k.id), v = S.draft['pay-' + k.id] ?? (b > 0 ? b : ''); return `<section class="card" style="--c:${colour(k.id)}"><h3>${esc(k.name)}</h3><div><p class="big">${money(b)}</p><p class="soft">earned and not paid out yet</p><div class="pay"><label>Amount you gave<input id="pay-${k.id}" data-draft inputmode="decimal" autocomplete="off" value="${esc(v)}"${dis(!can() || b <= 0)}></label><button id="paid-${k.id}" data-do="payout" data-v="${k.id}"${dis(!can() || b <= 0 || S.busy)}>Record it</button></div></div></section>`; }).join('');
    const hist = [
      ...counted().flatMap(([w, d]) => Object.entries(d.approved || {}).filter(([, a]) => a).map(([kid, a]) => ({ on: a.on, at: a.at || 0, kid, c: d.cfg, text: `${a.missed ? `missed ${a.missed} in` : a.gave ? 'gave up a chore in' : 'finished'} the week of ${nice(w)}${a.bonus ? `, with a ${money(a.bonus)} streak bonus` : ''}${a.helped ? `, with ${money(a.helped)} for a chore taken over` : ''}`, n: a.amount }))),
      ...S.spins.filter(s => !s.void && prize(s)?.kind === 'money').map(s => ({ on: dayOf(s.at), at: s.at, kid: s.kid, c: cfg(), text: 'won on the wheel', n: prize(s).amount })),
      ...S.spins.filter(s => quizOf(s)?.choice === 'money').map(s => ({ on: dayOf(s.at), at: s.at, kid: s.kid, c: cfg(), text: 'won with Knowledge', n: quizOf(s).money })),
      ...S.pays.map(p => ({ on: p.on, at: p.at || 0, kid: p.kid, c: cfg(), text: 'was paid', n: -p.amount, id: p.id }))
    ].sort((a, b) => b.at - a.at);
    return ['var(--p)', weekBar() + '<h1>Payday</h1><p class="lead">Sunday is check day. Look the work over, then approve what each kid earned.</p>',
      `${wait.length ? `<h2>Still waiting for a check</h2><div class="bar">${wait.map(([w, k]) => `<button id="w-${w}-${k}" data-do="goto" data-v="${w}">${esc(kidName(k))}, week of ${nice(w)}</button>`).join('')}</div>` : ''}<h2>Check the week</h2><div class="cards">${cards}</div>${race()}<h2>Allowance owed</h2><div class="cards">${bals}</div><h2>Record</h2>${hist.length ? `<ul class="list hist">${hist.map(h => `<li><span>${esc(kidName(h.kid, h.c))} ${h.text}<br><small class="soft">${nice(h.on)}</small></span><b>${h.n > 0 ? '+' : ''}${money(h.n)}</b>${h.id ? `<button class="quiet" id="del-${esc(h.id)}" data-do="unpay" data-v="${esc(h.id)}"${dis(!can())}>Remove</button>` : ''}</li>`).join('')}</ul>` : '<p class="soft">Nothing earned yet. The first approved week shows here.</p>'}`];
  },

  setup() {
    const c = cfg(), now = home(), no = dis(!boss());
    const whoOpts = v => [['rotate', 'Rotates weekly'], ['all', 'Every kid'], ...c.kids.map(k => [k.id, `Always ${k.name}`]), ...c.kids.flatMap((k, i) => c.kids.slice(i + 1).map(q => [`${k.id}+${q.id}`, `${k.name} and ${q.name}`]))].map(([a, b]) => `<option value="${a}"${a === v ? ' selected' : ''}>${esc(b)}</option>`).join('');
    const dayOpts = v => [[-1, 'Any day'], ...LONG.map((d, i) => [i, d])].map(([a, b]) => `<option value="${a}"${a === +v ? ' selected' : ''}>${b}</option>`).join('');
    const nights = c.dish.map((k, i) => `<label>${LONG[i]}<select id="dish-${i}" data-set="dish" data-v="${i}"${no}>${[...c.kids.map(q => [q.id, q.name]), ['p', 'Mom and Dad']].map(([a, b]) => `<option value="${a}"${a === k ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></label>`).join('');
    const rows = c.chores.map(x => `<div class="row"><label>Chore<input id="cn-${esc(x.id)}" data-set="cname" data-v="${esc(x.id)}" maxlength="60" value="${esc(x.name)}"${no}></label><label>Who<select id="cw-${esc(x.id)}" data-set="cwho" data-v="${esc(x.id)}"${no}>${whoOpts(x.who)}</select></label><label>When<select id="cd-${esc(x.id)}" data-set="cday" data-v="${esc(x.id)}"${no}>${dayOpts(x.day)}</select></label><button class="quiet" id="cx-${esc(x.id)}" data-do="drop" data-v="${esc(x.id)}" aria-label="Remove ${esc(x.name)}"${no}>Remove</button>${x.who === 'rotate' ? `<p class="soft">This week: ${esc(kidName(jobKid(c, now, x.id)))}</p>` : ''}</div>`).join('');
    const d = S.draft;
    return S.ready && !S.cfg && !Object.keys(S.weeks).length ? ['var(--p)', '<h1>Set up your family</h1><p class="lead">Type the kids’ names in the same order as their logins in the Firebase rules. Everything here can be changed later.</p>', `<form id="names" style="margin-top:20px"><div class="kid3">${c.kids.map((k, i) => `<label>${['First', 'Second', 'Third'][i]} kid<input id="first-${k.id}" maxlength="24" autocomplete="off"></label>`).join('')}<label>Family name, shown at the top<input id="first-family" maxlength="40" autocomplete="off"></label><label>First week starts, always a Monday<input id="first-start" type="date" value="${esc(c.start)}"></label></div><div class="bar"><button class="go">Start the chart</button></div></form>`] : ['var(--p)', '<h1>Setup</h1><p class="lead">Changes save as you make them and apply from this week on.</p>',
      `<h2>Kids and allowance</h2><div class="kid3">${c.kids.map((k, i) => `<label>Kid ${i + 1}<input id="kn-${k.id}" data-set="kname" data-v="${k.id}" maxlength="24" autocomplete="off" value="${esc(k.name)}"${no}></label>`).join('')}<label>Allowance for a full week, in dollars<input id="amount" data-set="amount" inputmode="decimal" autocomplete="off" value="${esc(c.amount)}"${no}></label><label>Dollars off for each missed chore<input id="dock" data-set="dock" inputmode="decimal" autocomplete="off" value="${esc(dock(c))}"${no}></label><label>Dollars that move with a Sunday takeover<input id="take" data-set="rule" data-v="take" inputmode="decimal" autocomplete="off" value="${esc(rule('take'))}"${no}></label><label>Family name, shown at the top<input id="family" data-set="family" maxlength="40" autocomplete="off" value="${esc(c.family || '')}"${no}></label><label>First week starts, always a Monday<input id="begin" type="date" data-set="begin" value="${esc(c.start)}"${no}></label></div>
      <h2>Streak bonus and mulligans</h2><div class="kid3"><label>Bonus for a full week, in dollars<input id="sPer" data-set="rule" data-v="sPer" inputmode="decimal" autocomplete="off" value="${esc(rule('sPer'))}"${no}></label><label>Full weeks in a row before it starts<input id="sAfter" data-set="rule" data-v="sAfter" inputmode="numeric" autocomplete="off" value="${esc(rule('sAfter'))}"${no}></label><label>Most the bonus can reach, 0 for no limit<input id="sCap" data-set="rule" data-v="sCap" inputmode="decimal" autocomplete="off" value="${esc(rule('sCap'))}"${no}></label></div><p class="soft">Weekly bonus after ${rule('sAfter')} full weeks: ${[1, 2, 3, 4].map(i => money(bonusFor(rule('sAfter') + i - 1, cfg()))).join(', ')} and so on.</p><label class="check"><input type="checkbox" id="sGrow" data-set="flag" data-v="sGrow"${rule('sGrow') ? ' checked' : ''}${no}>The bonus grows with each full week in a row</label><label class="check"><input type="checkbox" id="mull" data-set="flag" data-v="mull"${rule('mull') ? ' checked' : ''}${no}>Each kid gets one mulligan a month</label>
      <h2>Dish nights</h2><div class="bar"><span>Nights for Mom and Dad:</span><button id="p1" data-do="nights" data-v="1"${no}>One, Sunday</button><button id="p2" data-do="nights" data-v="2"${no}>Two, Saturday and Sunday</button></div><div class="nights">${nights}</div><label class="check"><input type="checkbox" id="drot" data-set="drot"${c.dishRotate ? ' checked' : ''}${no}>Move the kids’ nights to the next kid each week</label>
      <h2>Other chores</h2><div class="rows">${rows}</div><div class="bar"><button id="shift" data-do="shift"${no}>Move this week’s turns to the next kid</button></div>
      <h2>Add a chore</h2><form id="add" class="row"><label>Chore<input id="add-name" data-draft maxlength="60" autocomplete="off" value="${esc(d['add-name'] || '')}"${no}></label><label>Who<select id="add-who" data-draft${no}>${whoOpts(d['add-who'] || 'rotate')}</select></label><label>When<select id="add-day" data-draft${no}>${dayOpts(d['add-day'] ?? -1)}</select></label><button class="go" id="add-go"${no}>Add</button></form>${wheelSetup(no)}${quizSetup(no)}${alertSetup(no)}`];
  }
};

const familyName = () => { const n = (cfg().family || '').trim(); return !n || /family$/i.test(n) ? n : `${n} family`; }; // kept in Firebase, never in this code
let timer = 0, held = false;
const typing = () => document.activeElement?.matches?.('#main input:not([type=checkbox]), #main textarea');
function draw() { clearTimeout(timer); timer = setTimeout(paint, 20); }
function paint() {
  if (held || typing()) return void (draw.due = true); // never rebuild a field someone is typing in, or a button mid-press
  draw.due = false;
  if (!cfg().kids.some(k => k.id === S.kid)) S.kid = cfg().kids[0].id;
  const id = document.activeElement?.id, [bg, band, main] = views[S.tab]();
  $('#band').style.background = bg; $('#band .wrap').innerHTML = (familyName() ? `<p class="family">${esc(familyName())}</p>` : '') + band; document.title = familyName() ? `${familyName()} chores` : 'Family chore chart'; $('#main').innerHTML = main;
  if (id && document.activeElement?.id !== id) document.getElementById(id)?.focus({ preventScroll: true });
  for (const a of document.querySelectorAll('nav a')) a.hash === '#' + S.tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  const links = [...document.querySelectorAll('nav a')]; for (const a of links) if (['#prizes', '#sweeps'].includes(a.hash)) a.hidden = !S.extras;
  $('nav div').style.gridTemplateColumns = `repeat(${links.filter(a => !a.hidden).length},minmax(0,1fr))`;
  const badge = (h, n) => { const a = $(`nav a[href="${h}"]`); if (a) a.classList.toggle('dot', !!n); };
  badge('#payday', S.extras && Object.keys(S.weeks).some(w => w >= cfg().start && cfg().kids.some(k => asked(w, k.id) > 0 && !okd(w, k.id))));
  badge('#calendar', boss() && waiting().length);
  badge('#prizes', S.extras && cfg().kids.some(k => mine(k.id) && (nextSpin(k.id) || (me.kid && S.spins.some(s => s.kid === k.id && quizLeft(s))))));
  greet();
}
const catchUp = () => { if (draw.due) draw(); };
addEventListener('pointerdown', () => { held = true; }, true);
for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => setTimeout(() => { held = false; catchUp(); }, 40), true);
addEventListener('focusout', () => setTimeout(catchUp, 60));

function note(text) { $('#note').hidden = !text; $('#note p').textContent = text || ''; }
let gone = 0;
function toast(text, undo) {
  clearTimeout(gone);
  $('#toast span').textContent = text; $('#toast button').hidden = !undo; $('#toast').hidden = false;
  $('#toast button').onclick = () => { $('#toast').hidden = true; undo(); };
  gone = setTimeout(() => { $('#toast').hidden = true; }, 7000);
}

// ---------- Actions ----------
const amountOf = v => { const n = Number(String(v).replace(/[$,\s]/g, '')); return String(v).trim() && Number.isFinite(n) ? cents(n) : NaN; };
const okDate = v => /^\d{4}-\d\d-\d\d$/.test(v || '');
function saveEvent() {
  const f = S.form, title = f.title.trim();
  if (!title) return toast('Type what the event is first.');
  if (!okDate(f.date)) return toast('Pick a date for it.');
  if (f.last && (!okDate(f.last) || f.last < f.date)) return toast('The last day has to be on or after the first.');
  if (f.end && !f.time) return toast('Add a start time too, or clear the end time.');
  if (f.end && f.end <= f.time) return toast('The end time has to be after the start.');
  if (f.wish) return sendAsk(f, title);
  if (f.ask) {
    const x = S.asks.find(y => y.id === f.ask && y.state === 'asked');
    if (!x) { S.form = null; draw(); return toast('That was already answered or taken back.'); }
    const event = { title, kids: f.kids, date: f.date, repeat: f.repeat, time: f.time || '', end: f.end || '', last: f.last || '', place: (f.place || '').trim(), skip: [] };
    S.form = null; S.day = f.date; S.month = f.date.slice(0, 7); S.only = '';
    const job = sayAsk(x, true, event, JSON.stringify(event) !== JSON.stringify(eventOf(x)));
    if (!job) { S.form = f; return draw(); } // offline: keep what was typed
    return void job.then(ok => { if (!ok) { S.form ||= f; draw(); } });
  }
  const old = f.id && S.events.find(e => e.id === f.id), ref = f.id ? db.doc('events/' + f.id) : db.collection('events').doc();
  const next = { title, kids: f.kids, date: f.date, repeat: f.repeat, time: f.time || '', end: f.end || '', last: f.last || '', place: (f.place || '').trim(), skip: old?.skip || [] };
  S.failed = false; S.form = null; S.day = f.id && falls(next, f.at) ? f.at : f.date; S.month = S.day.slice(0, 7);
  if (S.only && next.kids.length && !next.kids.includes(S.only)) S.only = '';
  save(() => ref.set(next), old ? `Changed ${title}.` : `Added ${title}.`, () => save(() => old ? ref.set(bare(old)) : ref.delete(), old ? 'Put back.' : 'Removed.'))
    ?.then(() => { if (S.failed) { S.failed = false; S.form ||= f; draw(); } });
}
function sendAsk(f, title) {
  if (f.date < today()) return toast('Pick today or a later day.');
  if (S.asks.filter(x => x.kid === me.kid && x.state === 'asked').length >= 8) return toast('You have 8 waiting already. Wait for an answer first.');
  const id = `${me.kid}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const x = { kid: me.kid, title, kids: f.kids, date: f.date, time: f.time || '', end: f.end || '', place: (f.place || '').trim(), state: 'asked', at: Date.now() };
  S.failed = false; S.form = null; S.day = f.date; S.month = f.date.slice(0, 7);
  const job = save(() => db.doc('requests/' + id).set(x), 'Asked. You’ll see the answer here.');
  if (!job) { S.form = f; return draw(); }
  job.then(() => {
    if (S.failed) { S.failed = false; S.form ||= f; return draw(); }
    tellThem('parent', { title: `${kidName(me.kid)} asks to add to the calendar`, body: `${title}. ${askWhen(x)}. Tap to answer.`, page: 'calendar', tag: 'ask-' + id });
  });
}
const bare = ({ id, ...e }) => copy(e);
// Makes a photo small enough to keep with the chart, and drops the place and time stored inside it
async function shrink(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  for (const q of [.8, .65, .5, .35]) { const d = c.toDataURL('image/jpeg', q); if (d.length < 6e5) return d; }
  throw new Error('too big');
}
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const quick = () => matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
function setWheel(edit, msg, undo) { save(() => { const next = copy(wheel()); edit(next); return db.doc('config/wheel').set(next).then(() => { S.wheel = next; }); }, msg, undo); }
async function turnTo(disc, slices, won, spot) {
  const sum = odds(slices); let a = 0; for (const x of live(slices)) { if (x.id === won.id) break; a += x.odds; }
  const stop = a / sum * 360 + won.odds / sum * 360 * (.2 + .6 * spot);
  disc.classList.remove('warm'); void disc.getBoundingClientRect?.();
  disc.style.transition = quick() ? 'none' : 'transform 5s cubic-bezier(.12,.72,.1,1)'; disc.style.transform = `rotate(${360 * 7 - stop}deg)`;
  await wait(quick() ? 50 : 5200);
}
const slice = (w, id) => w.slices.find(x => x.id === id);
const acts = {
  shut() { pop(''); },
  tell() {
    const mon = S.week, kid = me.kid, name = kidName(kid);
    S.failed = false;
    save(() => putWeek(mon, { asked: { [kid]: Date.now() } }), 'Mom and dad can see you’re done. Nice work!').then(() => { if (!S.failed) tellThem('parent', { title: `${name} says all chores are done`, body: 'Tap to check and approve.', page: 'payday', tag: 'done-' + kid }); S.failed = false; });
  },
  sendBack(kid) { const mon = S.week, was = asked(mon, kid); save(() => putWeek(mon, { asked: { [kid]: -1 } }), `Sent back. Untick what ${kidName(kid)} still has to do.`, () => save(() => putWeek(mon, { asked: { [kid]: was } }), 'Put back.')); S.kid = kid; location.hash = 'chores'; },
  offer(v) {
    const mon = S.week, [owner, key] = v.split('|'), x = score(mon, owner).own.find(y => y.key === key);
    if (!isSunday(mon) || !x || mark(mon, key)) return draw();
    S.failed = false;
    save(() => db.doc(`offers/${mon}_${me.kid}`).set({ week: mon, helper: me.kid, owner, key, name: x.name, state: 'asked', at: Date.now() }), `Asked ${kidName(owner)}. You’ll see the answer here.`).then(() => { if (!S.failed) tellThem(owner, { title: `${kidName(me.kid)} would like to do your chore`, body: `${x.name}. Tap to say yes or no.`, page: 'chores', tag: 'offer-' + me.kid }); S.failed = false; });
  },
  unoffer() { save(() => db.doc(`offers/${S.week}_${me.kid}`).delete(), 'Offer taken back.'); },
  seeOffer(id) { const o = S.offers.find(x => x.id === id); if (o) openOffer(o); },
  answer(v) {
    const [say, id] = v.split('|'), o = S.offers.find(x => x.id === id); pop('');
    if (!o || !offerOpen(o)) return toast('That offer isn’t open any more.');
    S.failed = false;
    save(() => db.doc('offers/' + id).update({ state: say }), say === 'yes' ? `${kidName(o.helper)} has ${o.name.toLowerCase()} now.` : `You’re keeping ${o.name.toLowerCase()}.`).then(() => { if (!S.failed) tellThem(o.helper, { title: `${kidName(o.owner)} said ${say}`, body: say === 'yes' ? `${o.name} is yours now. Finish it today.` : `${kidName(o.owner)} is keeping that chore.`, page: 'chores', tag: 'answer' }); S.failed = false; });
  },
  untake(helper) { const mon = S.week, o = S.offers.find(x => x.week === mon && x.helper === helper); if (o) save(() => db.doc('offers/' + o.id).update({ state: 'no' }), 'The chore went back.', () => save(() => db.doc('offers/' + o.id).update({ state: 'yes' }), 'Put back.')); },
  openSpin(kid) { openSpin(kid); },
  openGive(id) { const s = S.spins.find(x => x.id === id); if (s) { S.pop = { give: id }; pop(`<h2 id="pop-h">Give away a chore</h2>${giveForm(s)}`); } },
  async spin() {
    const p = S.pop; if (!p?.w || p.going) return;
    p.going = true; $('#spin').disabled = true; $('#later').hidden = true;
    const id = spinId(p.w, p.kid), slices = copy(wheel().slices), disc = $('#pop .disc');
    disc.classList.add('warm');
    S.failed = false; await save(() => db.spin(id, { kid: p.kid, week: p.w, slices }));
    let s; for (let i = 0; i < 300 && !S.failed && !(s = S.spins.find(x => x.id === id && x.at)); i++) await wait(50);
    if (!s) { S.failed = false; return pop(''); }
    const won = prize(s);
    await turnTo(disc, s.slices, won, (s.at % 997) / 997);
    if (S.pop !== p) return;
    if (won.kind === 'quiz') p.going = false;
    $('#won').innerHTML = wonText(s);
    $('#spinbar').innerHTML = won.kind === 'gift' ? '' : won.kind === 'quiz' ? `<button class="go" id="quizgo" data-do="startQuiz" data-v="${esc(s.id)}">I’m ready</button><button class="quiet" id="later" data-do="shut">Later</button>` : '<button class="go" id="fine" data-do="shut">Done</button>';
    $('#won').scrollIntoView?.({ block: 'nearest' }); $('#fine, #g-key, #quizgo')?.focus?.({ preventScroll: true });
  },
  practice() {
    S.pop = { practice: true };
    pop(`<h2 id="pop-h">Practice spin</h2><p>Just for fun. Nothing is won, saved or used up.</p>${wheelArt(wheel().slices)}<div id="won" aria-live="polite"></div><div class="bar" id="spinbar"><button class="go" id="pspin" data-do="practiceSpin">Spin the wheel</button><button class="quiet" id="later" data-do="shut">Close</button></div>`);
  },
  async practiceSpin() {
    const p = S.pop; if (!p?.practice || p.going) return;
    p.going = true; $('#pspin').disabled = true; $('#later').hidden = true;
    const slices = copy(wheel().slices), x = land(slices, Math.random());
    await turnTo($('#pop .disc'), slices, x, Math.random());
    p.going = false; if (S.pop !== p) return;
    $('#won').innerHTML = `<p class="big">${esc(x.name)}</p><p>${x.kind === 'quiz' ? 'Want to try a sample question? It doesn’t count either.' : 'That was practice, so it doesn’t count.'}</p>`;
    $('#spinbar').innerHTML = `${x.kind === 'quiz' ? '<button class="go" id="sample" data-do="sample">Try the sample</button>' : ''}<button${x.kind === 'quiz' ? '' : ' class="go"'} id="again" data-do="practice">Practice again</button><button class="quiet" id="fine" data-do="shut">Done</button>`;
    $('#won').scrollIntoView?.({ block: 'nearest' }); $('#sample, #again')?.focus?.({ preventScroll: true });
  },
  sample() { if (S.pop?.practice && !S.pop.going) practiceQuiz(); },
  pick(v) { if (S.pop && S.pop.pick === null) S.pop.pick = +v; },
  startQuiz(id) { const s = S.spins.find(x => x.id === id); if (s && mine(s.kid) && !S.pop?.going) runQuiz(s); },
  openQuiz(id) {
    const s = S.spins.find(x => x.id === id), q = s && quizOf(s); if (!s || !quizLeft(s)) return draw();
    S.pop = { quiz: id };
    pop(q ? `<h2 id="pop-h">Knowledge</h2><p class="big">That was right!</p>${choiceHtml(s, q)}` : `<h2 id="pop-h">Knowledge</h2>${wonText(s)}<div class="bar"><button class="go" id="quizgo" data-do="startQuiz" data-v="${esc(id)}">I’m ready</button><button class="quiet" id="later" data-do="shut">Later</button></div>`);
  },
  takePrize(v) { const [what, id] = v.split('|'), s = S.spins.find(x => x.id === id), q = s && quizOf(s); pop(''); if (q && !q.choice) save(() => db.doc('quizzes/' + id).update({ choice: what }), what === 'money' ? `${money(q.money)} added.` : `${q.entries} sweepstakes entries added.`); },
  qNew() { S.qForm = { subject: '', q: '', right: '', wrong: ['', '', ''] }; draw(); setTimeout(() => $('#qf-subject')?.focus(), 60); },
  qEdit(id) { const x = S.questions.find(y => y.id === id), a = S.keys[id]; if (!x) return; S.qForm = { id, subject: x.subject, q: x.q, right: x.options[a] || '', wrong: x.options.filter((_, i) => i !== a) }; draw(); setTimeout(() => $('#qform')?.scrollIntoView?.({ block: 'center' }), 60); },
  qCancel() { S.qForm = null; draw(); },
  qShow() { S.qOpen = !S.qOpen; draw(); },
  qMore() { S.qLoad = !S.qLoad; draw(); },
  qDrop(id) { const x = S.questions.find(y => y.id === id), a = S.keys[id], was = copy(quizSet()); S.qForm = null; if (x) save(() => db.many([['questions/' + id, null], ['answers/' + id, null], ['config/quiz', { ...quizSet(), ids: quizSet().ids.filter(i => i !== id) }]]), 'Question deleted.', () => save(() => db.many([['questions/' + id, { subject: x.subject, q: x.q, options: x.options }], ['answers/' + id, { a }], ['config/quiz', was]]), 'Put back.')); else draw(); },
  used(id) { const s = S.spins.find(x => x.id === id), was = s.used || ''; save(() => db.doc('spins/' + id).update({ used: was ? '' : today() }), was ? 'Marked as not used.' : 'Marked as used.', () => save(() => db.doc('spins/' + id).update({ used: was }), 'Put back.')); },
  void(id) { save(() => db.doc('spins/' + id).update({ void: true }), 'Prize cancelled.', () => save(() => db.doc('spins/' + id).update({ void: false }), 'Put back.')); },
  drawing(y) { const n = entries(+y), kid = pickWinner(n); if (kid) save(() => db.doc('config/sweeps').update({ ['y' + y]: { winner: { kid, on: today(), entries: n } } }), `${kidName(kid)} won the ${y} sweepstakes!`); },
  dropPhoto(id) { const data = S.photos[id]; save(() => db.doc('photos/' + id).delete(), 'Photo removed.', () => save(() => db.doc('photos/' + id).set({ data }), 'Put back.')); },
  undraw(y) { const was = S.sweeps['y' + y].winner; save(() => db.doc('config/sweeps').update({ ['y' + y]: { winner: null } }), 'Drawing undone.', () => save(() => db.doc('config/sweeps').update({ ['y' + y]: { winner: was } }), 'Put back.')); },
  wAdd() { setWheel(w => { w.slices.push({ id: 'w' + Date.now().toString(36), name: 'New prize', kind: 'other', odds: 5, amount: 0 }); }, 'Added. Type its name.'); },
  wDrop(id) { const before = copy(wheel()); setWheel(w => { w.slices = w.slices.filter(x => x.id !== id); }, 'Removed.', () => save(() => db.doc('config/wheel').set(before), 'Put back.')); },
  async alertsOn() {
    S.asking = true; draw();
    try { const sub = await A.turnOn(S.alerts.key); if (!sub) toast('Alerts are blocked for this site in the browser’s settings.'); else { S.here = sub; await save(() => db.doc('devices/' + hereId()).set({ who: myId(), name: A.device(), at: Date.now(), ...sub }), 'Alerts are on for this device.'); } }
    catch { toast('Alerts couldn’t be turned on here.'); }
    S.asking = false; draw();
  },
  alertsOff() { const id = hereId(); if (id) save(() => db.doc('devices/' + id).delete(), 'Alerts are off for this device.'); },
  dropDevice(id) { save(() => db.doc('devices/' + id).delete(), 'Removed.'); },
  async alertTest() {
    S.asking = true; draw();
    const n = S.devices.length; let sent = 0, ok = true;
    for (const who of new Set(S.devices.map(d => d.who))) { const r = await tellThem(who, { title: 'Test alert', body: 'Alerts from the family chore chart work here.', page: 'chores', tag: 'test' }); if (r) sent += r.sent; else ok = false; }
    S.asking = false; toast(ok ? `Sent to ${sent} of ${n} device${n === 1 ? '' : 's'}.` : 'Google’s script didn’t answer. Check the address above.'); draw();
  },
  month(v) { S.month = +v ? shiftMonth(S.month, +v) : today().slice(0, 7); if (!+v) S.day = today(); draw(); },
  day(v) { S.day = v; S.month = v.slice(0, 7); if (S.form && !S.form.id) S.form.date = v; else S.form = null; draw(); },
  only(v) { S.only = v; draw(); },
  fresh() { S.form = { title: '', kids: S.only ? [S.only] : [], date: S.day, repeat: 'none', time: '', end: '', last: '', place: '' }; draw(); setTimeout(() => $('#f-title')?.focus(), 60); },
  wish() { S.form = { wish: true, title: '', kids: [me.kid], date: S.day < today() ? today() : S.day, repeat: 'none', time: '', end: '', last: '', place: '' }; draw(); setTimeout(() => $('#f-title')?.focus(), 60); },
  unask(id) { const x = S.asks.find(y => y.id === id); if (x) save(() => db.doc('requests/' + id).delete(), `Took back ${x.title}.`); },
  askYes(id) { const x = S.asks.find(y => y.id === id); pop(''); if (x) sayAsk(x, true, eventOf(x)); },
  askNo(id) { const x = S.asks.find(y => y.id === id); pop(''); if (x) sayAsk(x, false); },
  askChange(id) { const x = S.asks.find(y => y.id === id); pop(''); if (!x) return; S.form = { ...eventOf(x), ask: id }; S.day = x.date; S.month = x.date.slice(0, 7); location.hash = 'calendar'; draw(); setTimeout(() => { $('#formhead')?.scrollIntoView?.({ block: 'center' }); }, 60); },
  edit(v) { const [id, d] = v.split('|'), e = S.events.find(x => x.id === id); if (!e) return; S.form = { ...copy(e), at: d }; draw(); setTimeout(() => $('#formhead')?.scrollIntoView?.({ block: 'center' }), 60); },
  cancel() { S.form = null; draw(); },
  skip() { const { id, at: d } = S.form, e = S.events.find(x => x.id === id); if (!e) return; S.form = null; save(() => db.doc('events/' + id).update({ skip: [...(e.skip || []), d] }), `Skipped ${e.title} on ${nice(d)}.`, () => save(() => db.doc('events/' + id).update({ skip: e.skip || [] }), 'Put back.')); },
  remove() { const e = S.events.find(x => x.id === S.form.id); S.form = null; if (e) save(() => db.doc('events/' + e.id).delete(), `Deleted ${e.title}.`, () => save(() => db.doc('events/' + e.id).set(bare(e)), 'Put back.')); else draw(); },
  week(v) { S.week = +v ? addDays(S.week, +v) : home(); S.pickMull = false; draw(); },
  goto(v) { S.week = v; draw(); scrollTo(0, 0); },
  kid(v) { S.kid = v; S.pickMull = false; try { localStorage.setItem(KEEP, v); } catch {} draw(); },
  tick(key) {
    const mon = S.week, was = mark(mon, key), kid = S.kid;
    if (okd(mon, kid)) return toast('This week is already approved. A parent can undo that on Payday.');
    if (!mine(kid)) return;
    const taken = score(mon, kid).extra.find(x => x.key === key);
    if (taken && okd(mon, taken.from)) return toast(`${kidName(taken.from)}’s week is already approved, so this can’t change.`);
    if (was === 2) return toast('A parent excused this one.', me.role === 'parent' ? () => setTick(mon, key, 0) : null);
    if (was === 3) return setTick(mon, key, 0, 'Mulligan taken back. It can be used again this month.', () => setTick(mon, key, 3));
    setTick(mon, key, was ? 0 : 1, was ? 'Unticked.' : 'Ticked. Nice work!', () => setTick(mon, key, was));
  },
  pickMull(v) { S.pickMull = !!v; draw(); },
  useMull(key) {
    const mon = S.week, kid = S.kid;
    S.pickMull = false;
    if (okd(mon, kid) || mark(mon, key) || mulligan(mon, kid)) return draw();
    setTick(mon, key, 3, 'Mulligan used. That chore counts as done this week.', () => setTick(mon, key, 0));
  },
  excuse(key) { const mon = S.week; setTick(mon, key, 2, 'Excused. It no longer holds up the week.', () => setTick(mon, key, 0)); },
  approve(kid) {
    const mon = S.week, q = score(mon, kid);
    if (!(q.all || q.gave.length) || okd(mon, kid)) return;
    const got = pay(mon, kid);
    save(() => putWeek(mon, { approved: { [kid]: { amount: got, missed: q.missed, full: isFull(mon, kid), gave: q.gave.length, helped: helped(mon, q), bonus: bonus(mon, kid), on: today(), at: Date.now() } } }), `Approved ${money(got)} for ${kidName(kid)}.`, () => acts.unapprove(kid, mon));
  },
  unapprove(kid, mon = S.week) { save(() => putWeek(mon, { approved: { [kid]: null } }), 'Approval undone.'); },
  payout(kid) {
    const el = document.getElementById('pay-' + kid), n = amountOf(el.value), b = balance(kid);
    if (!(n > 0)) return toast('Enter the amount you gave, like 10.');
    if (n > b) return toast(`${kidName(kid)} is owed ${money(b)}, so enter that or less.`);
    if (S.busy) return;
    S.busy = true; delete S.draft['pay-' + kid];
    const ref = db.collection('payouts').doc();
    save(() => ref.set({ kid, amount: n, on: today(), at: Date.now() }), `Recorded ${money(n)} paid to ${kidName(kid)}.`, () => save(() => ref.delete(), 'Payment removed.'))?.finally(() => { S.busy = false; draw(); });
  },
  unpay(id) {
    const { id: _, ...old } = S.pays.find(p => p.id === id) || {};
    if (!old.kid) return;
    save(() => db.doc('payouts/' + id).delete(), 'Payment removed.', () => save(() => db.doc('payouts/' + id).set(old), 'Put back.'));
  },
  nights(v) { setCfg(c => { const ks = c.kids.map(k => k.id), n = 7 - v; c.dish = DAYS.map((_, i) => i < n ? ks[i % ks.length] : 'p'); c.dishRotate = n % ks.length > 0; }, +v === 2 ? 'Five nights don’t split evenly, so the kids’ nights now move each week.' : 'Mom and Dad take Sunday. Two nights for each kid.'); },
  shift() { setCfg(c => { c.shift = (c.shift || 0) + 1; }, 'Turns moved by one kid.'); },
  drop(id) { const x = cfg().chores.find(y => y.id === id); if (x) setCfg(c => { c.chores = c.chores.filter(y => y.id !== id); }, `Removed ${x.name}.`); }
};
const sets = {
  kname(v, id) { if (v.trim()) setCfg(c => { c.kids.find(k => k.id === id).name = v.trim(); }); else draw(); },
  amount(v) { const n = amountOf(v); if (n > 0) setCfg(c => { c.amount = n; }); else { toast('Enter an amount above zero, like 10.'); draw(); } },
  sweep(v, id) { const [y, k] = id.split('|'); save(() => db.doc('config/sweeps').update({ ['y' + y]: { [k]: v.trim() } }), 'Saved.'); },
  async photo(_, id) {
    const file = document.getElementById('ph-' + id.replace('_', '-')).files[0]; if (!file) return;
    let data; try { data = await shrink(file); } catch { return toast('That file isn’t a picture this browser can open.'); }
    save(() => db.doc('photos/' + id).set({ data }), 'Your photo is on the page. Only your family can see it.');
  },
  wPractice(v) { setWheel(w => { w.practice = v; }); },
  quizNum(v, k) { const n = amountOf(v); if (n >= 0 && (k === 'money' || Number.isInteger(n)) && n <= 100) save(() => db.doc('config/quiz').set({ ...quizSet(), [k]: n })); else { toast('Enter a number, 0 or more.'); draw(); } },
  wOn(v) { setWheel(w => { w.on = v; }); },
  wName(v, id) { if (v.trim()) setWheel(w => { const x = slice(w, id); x.name = v.trim(); delete x.short; }); else draw(); },
  wKind(v, id) { setWheel(w => { const x = slice(w, id); x.kind = v; x.amount = v === 'money' ? x.amount || 1 : 0; }); },
  wOdds(v, id) { const n = amountOf(v), rest = live(wheel().slices).filter(x => x.id !== id).length; if (n >= 0 && n <= 1000 && (n > 0 ? rest > 0 : rest > 1)) setWheel(w => { slice(w, id).odds = n; }); else { toast('Enter a number like 10. At least two prizes need a share above 0.'); draw(); } },
  wAmount(v, id) { const n = amountOf(v); if (n > 0) setWheel(w => { slice(w, id).amount = n; }); else { toast('Enter an amount above zero.'); draw(); } },
  async alertUrl(v) {
    const url = v.trim(), was = S.alerts.url || '';
    if (url === was) return;
    if (!url) return void save(() => db.doc('config/alerts').set({ url: '', key: '' }), 'Alerts are off.');
    if (!A.ADDRESS.test(url)) { toast('That isn’t the web app address. It starts with https://script.google.com and ends with /exec.'); return draw(); }
    try { const key = await A.readKey(url); save(() => db.doc('config/alerts').set({ url, key }), 'Connected. Now turn alerts on at the bottom of Chores.'); }
    catch { toast('Google’s script didn’t answer there. Check that access is set to Anyone.'); draw(); }
  },
  family(v) { setCfg(c => { c.family = v.trim(); }); },
  begin(v) { if (!okDate(v)) return draw(); const m = monday(v); setCfg(c => { c.start = m; }, `The first week starts ${nice(m)}.`); S.week = m; },
  dock(v) { const n = amountOf(v); if (n >= 0) setCfg(c => { c.dock = n; }); else { toast('Enter an amount like 2, or 0 for nothing off.'); draw(); } },
  rule(v, k) { const n = amountOf(v); if (n >= 0 && (k !== 'sAfter' || Number.isInteger(n))) setCfg(c => { c[k] = n; }); else { toast('Enter a number, 0 or more.'); draw(); } },
  flag(v, k) { setCfg(c => { c[k] = v; }); },
  dish(v, i) { setCfg(c => { c.dish[+i] = v; }); },
  drot(v) { setCfg(c => { c.dishRotate = v; }); },
  cname(v, id) { if (v.trim()) setCfg(c => { c.chores.find(x => x.id === id).name = v.trim(); }); else draw(); },
  cwho(v, id) { setCfg(c => { c.chores.find(x => x.id === id).who = v; }); },
  cday(v, id) { setCfg(c => { c.chores.find(x => x.id === id).day = +v; }); }
};
document.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (!b || b.disabled) return; if (typing()) document.activeElement.blur(); acts[b.dataset.do](b.dataset.v); });
document.addEventListener('input', e => { const k = e.target.dataset.ev; if (k && S.form) { if (k === 'kids') S.form.kids = [...document.querySelectorAll('[data-ev=kids]:checked')].map(x => x.value); else S.form[k] = e.target.value; if (k === 'repeat') draw(); } const g = e.target.dataset.qf; if (g && S.qForm) { if (/^w\d$/.test(g)) S.qForm.wrong[+g[1]] = e.target.value; else S.qForm[g] = e.target.value; } if (e.target.matches('[data-draft]')) S.draft[e.target.id] = e.target.value; });
document.addEventListener('change', e => { const f = e.target.dataset.set; if (f) sets[f](e.target.type === 'checkbox' ? e.target.checked : e.target.value, e.target.dataset.v); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('#main input[data-set]')) e.target.blur(); });
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'names') {
    const names = cfg().kids.map(k => $('#first-' + k.id).value.trim());
    if (names.some(n => !n)) return toast('Type all three names first.');
    const start = $('#first-start').value, family = $('#first-family').value.trim();
    if (!okDate(start)) return toast('Pick the Monday your first week starts.');
    document.activeElement?.blur?.(); S.week = monday(start);
    return void setCfg(c => { c.kids.forEach((k, i) => { k.name = names[i]; }); c.family = family; c.start = monday(start); }, null);
  }
  if (e.target.id === 'qform') return saveQuestion();
  if (e.target.id === 'qload') return void loadQuestions($('#q-text').value);
  if (e.target.id === 'give') return void giveAway();
  if (e.target.id === 'evform') { if (typing()) document.activeElement.blur(); return saveEvent(); }
  const name = $('#add-name').value.trim(), who = $('#add-who').value, day = +$('#add-day').value;
  if (!name) return toast('Type the chore’s name first.');
  document.activeElement?.blur?.(); $('#add-name').value = '';
  S.draft = Object.fromEntries(Object.entries(S.draft).filter(([k]) => !k.startsWith('add-')));
  setCfg(c => { c.chores.push({ id: 'c' + Date.now().toString(36), name, who, day }); }, `Added ${name}.`);
});
const route = () => { let h = location.hash.slice(1); if (me.role !== 'parent' && ['payday', 'setup'].includes(h)) h = 'chores'; if (views[h] && h !== S.tab) { S.tab = h; document.activeElement?.blur?.(); scrollTo(0, 0); } draw(); };
addEventListener('hashchange', route);
let day = today();
setInterval(() => { if (today() !== day) { if (S.week === monday(day)) S.week = home(); day = today(); draw(); } }, 30000);

// ---------- Start ----------
export function start(store, person) {
  db = store; me = person;
  try { S.kid = localStorage.getItem(KEEP) || S.kid; } catch {}
  if (me.kid) S.kid = me.kid;
  for (const a of document.querySelectorAll('nav a')) if (me.role !== 'parent' && ['#payday', '#setup'].includes(a.hash)) a.remove();
  route();
  navigator.serviceWorker?.addEventListener?.('message', e => { if (views[e.data?.page]) location.hash = e.data.page; });
  const got = {}, slow = setTimeout(() => note('Your saved chores can’t be reached yet. Still trying.'), 10000);
  const seen = (what, snap) => { if (!snap.metadata.fromCache) got[what] = 1; if (!S.ready && got.c && got.w && got.p && got.e) { S.ready = true; clearTimeout(slow); note(''); }
    if (S.ready && !S.off) { note(!S.cfg && me.role !== 'parent' ? 'A parent needs to set up the chart first.' : ''); if (!S.cfg && me.role === 'parent' && !location.hash) location.hash = 'setup'; } draw(); };
  const dead = () => { clearTimeout(slow); S.off = true; note('The connection to your saved chores was lost. Close this page and open it again.'); draw(); };
  db.doc('config/main').onSnapshot(s => {
    const first = !S.cfg; S.cfg = s.exists ? s.data() : null;
    if (first) S.week = home();
    seen('c', s);
  }, dead);
  db.collection('weeks').onSnapshot(s => { S.weeks = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); seen('w', s); }, dead);
  db.collection('events').onSnapshot(s => { S.events = s.docs.map(d => ({ ...d.data(), id: d.id, kids: d.data().kids || [] })); seen('e', s); }, dead);
  db.collection('payouts').onSnapshot(s => { S.pays = s.docs.map(d => ({ id: d.id, ...d.data() })); seen('p', s); }, dead);
  startExtras();
}

// The wheel, takeovers and alerts have saved data of their own. If the family's rules in Firebase
// don't allow it yet, the rest of the chart works as before.
function startExtras() {
  const got = {}, off = () => { S.extras = false; draw(); };
  const list = (col, put) => db.collection(col).onSnapshot(s => { put(s.docs.map(d => ({ ...d.data(), id: d.id }))); if (!s.metadata.fromCache) got[col] = 1; if (got.spins && got.offers && got.devices) S.extras = true; seed(); draw(); }, off);
  let missing = false;
  const seed = () => { if (S.extras && missing && S.cfg && me.role === 'parent') { missing = false; db.doc('config/wheel').set(WHEEL).catch(() => {}); } }; // the rules check each spin against the saved wheel
  list('spins', xs => { S.spins = xs; }); list('offers', xs => { S.offers = xs; }); list('devices', xs => { S.devices = xs; });
  db.doc('config/wheel').onSnapshot(s => { S.wheel = s.exists ? s.data() : null; missing = !s.exists && !s.metadata.fromCache; seed(); draw(); }, () => {});
  // Knowledge came later and has rules of its own, so it switches on by itself
  let qs, ks;
  const both = () => { if (qs && ks) { S.know = true; refill(); draw(); } };
  db.collection('quizzes').onSnapshot(s => { S.quizzes = s.docs.map(d => ({ ...d.data(), id: d.id })); if (!s.metadata.fromCache) S.seenAll = true; closeOld(); refill(); draw(); }, () => {});
  setInterval(closeOld, 20000);
  db.collection('photos').onSnapshot(s => { S.photos = Object.fromEntries(s.docs.map(d => [d.id, d.data().data]).filter(([, d]) => /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(d))); draw(); }, () => {});
  db.doc('config/quiz').onSnapshot(s => { S.quiz = s.exists ? s.data() : null; draw(); }, () => {});
  if (me.role === 'parent') {
    db.collection('questions').onSnapshot(s => { S.questions = s.docs.map(d => ({ ...d.data(), id: d.id })); qs = 1; both(); draw(); }, () => {});
    db.collection('answers').onSnapshot(s => { S.keys = Object.fromEntries(s.docs.map(d => [d.id, d.data().a])); ks = 1; both(); draw(); }, () => {});
  }
  // So did calendar requests
  let tidy = me.role === 'parent';
  db.collection('requests').onSnapshot(s => {
    S.asks = s.docs.map(d => ({ ...d.data(), id: d.id, kids: d.data().kids || [] })); if (!s.metadata.fromCache) S.asksOn = true;
    if (S.pop?.ask && !waiting().some(x => x.id === S.pop.ask)) pop(''); // the other parent answered, or the kid took it back
    if (tidy && S.asksOn) { tidy = false; for (const x of S.asks) if (x.state !== 'asked' && Date.now() - (x.said || 0) > 60 * 864e5) db.doc('requests/' + x.id).delete().catch(() => {}); } // the event itself stays
    draw();
  }, () => {});
  db.doc('config/sweeps').onSnapshot(s => { S.sweeps = s.exists ? s.data() : {}; draw(); }, () => {});
  db.doc('config/alerts').onSnapshot(s => { S.alerts = s.exists ? s.data() : {}; draw(); }, () => {});
  A.current().then(sub => { S.here = sub; draw(); }, () => {});
  addEventListener('keydown', e => { if (e.key === 'Escape' && S.pop && !S.pop.going) pop(''); });
}
