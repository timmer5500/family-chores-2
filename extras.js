// The prize wheel: what is on it, and where a spin lands. No drawing and no saving here.
export const KINDS = { none: 'No prize', money: 'Money', entry: 'Sweepstakes entry', gift: 'Give away a chore', quiz: 'Knowledge question', other: 'Something you hand out' };
export const WHEEL = { on: true, slices: [
  { id: 'entry', name: 'Sweepstakes entry', kind: 'entry', odds: 24, amount: 0 },
  { id: 'two', name: '$2 bonus', kind: 'money', odds: 14, amount: 2 },
  { id: 'none', name: 'Sorry, no bonus', kind: 'none', odds: 20, amount: 0 },
  { id: 'screen', name: 'Unlimited weekend screen time', kind: 'other', odds: 3, amount: 0, short: 'Screen time' },
  { id: 'gift', name: 'Give away a chore', kind: 'gift', odds: 17, amount: 0 },
  { id: 'movie', name: 'Pick the family movie or game', kind: 'other', odds: 12, amount: 0 },
  { id: 'ten', name: '$10', kind: 'money', odds: 2, amount: 10 },
  { id: 'takeout', name: 'Pick take-out for next week', kind: 'other', odds: 8, amount: 0 }
] };
// The wheel once there are Knowledge questions. A wheel nobody has changed becomes the new one; a
// changed one keeps everything and gains a Knowledge slice of about 14 in 100.
const SHARES = { entry: 20, none: 17, gift: 15, two: 12, movie: 10, takeout: 7, screen: 3, ten: 2 };
export function withQuiz(w) {
  if (w.v >= 2 || w.slices.some(s => s.kind === 'quiz')) return null;
  const same = w.slices.length === WHEEL.slices.length && WHEEL.slices.every(d => w.slices.some(s => s.id === d.id && s.name === d.name && s.kind === d.kind && s.odds === d.odds && s.amount === d.amount));
  const slices = w.slices.map(s => same ? { ...s, odds: SHARES[s.id] } : s), k = { id: 'quiz', name: 'Knowledge', kind: 'quiz', odds: same ? 14 : Math.max(1, Math.round(odds(slices) * 14 / 86)), amount: 0 };
  slices.splice(Math.min(4, slices.length), 0, k);
  return { ...w, v: 2, slices };
}
export const SAMPLE = { subject: 'Math', q: 'How many sides does a hexagon have?', options: ['5', '6', '7', '8'], a: 1 }; // practice only, so it isn't on the real list
export function readQuestions(text) { // one to a line: subject | question | right | wrong | wrong | wrong
  const good = [], bad = [];
  for (const [i, l] of text.split(/\r?\n/).entries()) {
    const c = l.split('|').map(x => x.trim());
    if (!l.trim() || /^subject$/i.test(c[0]) && /^question$/i.test(c[1] || '')) continue;
    if (c.length !== 6 || c.some(x => !x || x.length > 200) || new Set(c.slice(2).map(x => x.toLowerCase())).size !== 4) bad.push(i + 1);
    else good.push({ subject: c[0], q: c[1], right: c[2], wrong: c.slice(3) });
  }
  return { good, bad };
}
export function shuffle(xs, rnd = Math.random) { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
export const live = slices => slices.filter(s => s.odds > 0);
export const odds = slices => live(slices).reduce((t, s) => t + s.odds, 0);

// A spin is decided by the moment Firebase saved it, which nobody's phone can choose or change.
// The same saved spin always gives the same prize, on every device.
export function luck(ms, id) {
  let h = 2166136261;
  for (const c of `${ms}|${id}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function land(slices, u) {
  const xs = live(slices); let x = u * odds(slices);
  for (const s of xs) { if (x < s.odds) return s; x -= s.odds; }
  return xs[xs.length - 1];
}
export const prize = s => s?.at && s.slices?.length ? land(s.slices, luck(s.at, s.id)) : null;

// A chore that changes hands leaves one kid's list and, when a kid gets it, joins the other's.
// It is ticked under a new name that ends with its new owner, as every tick does.
export const newKey = g => `${g.key.slice(0, g.key.lastIndexOf('_'))}~${g.from}_${g.to}`;
export function handOver(jobs, moves) {
  let out = jobs;
  for (const g of moves) {
    const j = out.find(x => x.key === g.key && x.kid === g.from && !x.extra);
    if (!j) continue;
    out = out.filter(x => x !== j);
    if (/^k\d$/.test(g.to)) out.push({ ...j, key: newKey(g), kid: g.to, from: g.from, extra: !!g.extra });
  }
  return out;
}
export function draw(entries, u = crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296) {
  const xs = Object.entries(entries).filter(([, n]) => n > 0); let x = u * xs.reduce((t, [, n]) => t + n, 0);
  for (const [k, n] of xs) { if (x < n) return k; x -= n; }
  return xs.length ? xs[xs.length - 1][0] : null;
}
