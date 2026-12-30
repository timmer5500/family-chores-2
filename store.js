// Saves the chart in Firestore. The chart thinks of a week's ticks as one flat list;
// here each kid's ticks sit under their own name, and a parent's "excused" marks sit apart,
// so firestore.rules can let a kid change only their own.
const plain = o => JSON.parse(JSON.stringify(o));
const kidOf = key => key.slice(key.lastIndexOf('_') + 1);

export function readWeek(d) {
  const ticks = {};
  for (const [kid, xs] of Object.entries(d.ticks || {})) for (const [k, v] of Object.entries(xs || {})) if (kidOf(k) === kid) ticks[k] = v;
  for (const xs of Object.values(d.excused || {})) for (const [k, v] of Object.entries(xs || {})) if (v) ticks[k] = 2;
  return { ...d, ticks };
}
export function writeWeek(part, role) {
  const out = plain(part), parent = role === 'parent';
  if (!parent) { delete out.approved; delete out.excused; }
  if (part.ticks) {
    out.ticks = {};
    for (const [k, v] of Object.entries(part.ticks)) {
      const kid = kidOf(k);
      (out.ticks[kid] ||= {})[k] = v === 2 ? 0 : v;
      if (parent) ((out.excused ||= {})[kid] ||= {})[k] = v === 2 ? 1 : 0;
    }
  }
  return out;
}

export function makeStore(f, fs, role) {
  const week = path => path.startsWith('weeks/');
  const fail = e => { throw { code: e?.code === 'permission-denied' ? 'denied' : 'unavailable', cause: e }; };
  const read = (d, path) => !d ? d : week(path) ? readWeek(d) : path.startsWith('spins/') ? { ...d, at: d.at?.toMillis?.() || 0 } : path.startsWith('quizzes/') ? { ...d, opened: d.opened?.toMillis?.() || 0 } : d; // a spin has no time until Firebase has saved it
  const snap = (s, path) => ({ id: s.id, exists: s.exists(), metadata: s.metadata, data: () => read(s.data(), path) });
  const doc = path => {
    const ref = f.doc(fs, path), body = d => week(path) ? writeWeek(d, role) : plain(d);
    return {
      id: ref.id, path,
      get: () => f.getDoc(ref).then(s => snap(s, path), fail),
      set: d => f.setDoc(ref, body(d), { merge: week(path) }).catch(fail), // merged, so two kids starting a week together both keep their ticks
      update: d => f.setDoc(ref, body(d), { merge: true }).catch(fail),
      delete: () => f.deleteDoc(ref).catch(fail),
      onSnapshot: (next, error) => f.onSnapshot(ref, { includeMetadataChanges: true }, s => next(snap(s, path)), error)
    };
  };
  return {
    doc,
    many: list => { const b = f.writeBatch(fs); for (const [path, d] of list) d ? b.set(f.doc(fs, path), plain(d)) : b.delete(f.doc(fs, path)); return b.commit().catch(fail); }, // all of them or none
    openQuiz: (id, d) => { const b = f.writeBatch(fs); b.set(f.doc(fs, 'quizzes', id), { ...plain(d), opened: f.serverTimestamp() }); b.set(f.doc(fs, 'seen', `${d.kid}_${d.qid}`), { spin: id }); return b.commit().catch(fail); },
    spin: (id, d) => f.setDoc(f.doc(fs, 'spins', id), { ...plain(d), at: f.serverTimestamp() }).catch(fail), // Firebase's clock, not the phone's
    collection: col => ({
      doc: id => doc(col + '/' + (id || f.doc(f.collection(fs, col)).id)),
      onSnapshot: (next, error) => f.onSnapshot(f.collection(fs, col), { includeMetadataChanges: true }, s => next({ docs: s.docs.map(d => snap(d, col + '/' + d.id)), metadata: s.metadata }), error)
    })
  };
}
