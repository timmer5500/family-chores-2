import { initializeApp } from './vendor/firebase-app.js';
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, onAuthStateChanged, signInWithEmailAndPassword, signOut } from './vendor/firebase-auth.js';
import * as f from './vendor/firebase-firestore.js';
import { makeStore } from './store.js';
import { start } from './app.js';

// People sign in with a short name such as "dad". This is added after it to make the
// address Firebase needs. No mail is ever sent there.
const LOGIN_DOMAIN = 'example.com';

// firebase-config.txt holds whatever Firebase shows for the web app, pasted as it is.
async function readConfig() {
  const r = await fetch('firebase-config.txt', { cache: 'no-cache' }), text = r.ok ? await r.text() : '';
  const pick = k => text.match(new RegExp(`\\b${k}["']?\\s*:\\s*["']([^"']+)["']`))?.[1] || '';
  return Object.fromEntries(['apiKey', 'authDomain', 'projectId', 'appId'].map(k => [k, pick(k)]));
}
const firebaseConfig = await readConfig().catch(() => ({}));

const $ = q => document.querySelector(q);
const note = t => { $('#note').hidden = !t; $('#note p').textContent = t || ''; };

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) note('This site isn’t connected to its saved data yet.');
else {
  const app = initializeApp(firebaseConfig);
  const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  const fs = f.getFirestore(app);
  let running = false, said = '';
  onAuthStateChanged(auth, async user => {
    if (running) { if (!user) location.reload(); return; }
    if (!user) return login(auth, said);
    note('Opening the family chart…');
    try {
      const me = await whoIs(fs);
      if (!me) { said = 'This login isn’t on the family list yet. A parent can add it in the Firebase rules.'; return void signOut(auth); }
      said = '';
      running = true;
      me.name = user.email.replace('@' + LOGIN_DOMAIN, '');
      $('#main').textContent = '';
      $('#who').textContent = me.name;
      $('#out').onclick = () => signOut(auth);
      $('#foot').hidden = $('nav').hidden = false;
      start(makeStore(f, fs, me.role), me);
    } catch { note('The chart can’t be reached right now. Check your connection, then open this page again.'); }
  });
}

// The rules let each person open only their own role, so what opens says who they are.
async function whoIs(fs) {
  for (const id of ['parent', 'k0', 'k1', 'k2']) {
    try { await f.getDoc(f.doc(fs, 'roles', id)); return id === 'parent' ? { role: 'parent', kid: null } : { role: 'kid', kid: id }; }
    catch (e) { if (e?.code !== 'permission-denied') throw e; }
  }
  return null;
}

function login(auth, problem = '') {
  note('');
  $('#main').innerHTML = `<form id="login"><h2>Sign in</h2><p class="bad" id="l-bad" role="alert"></p>
    <label>Name<input id="l-name" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
    <label>Password<input id="l-pass" type="password" autocomplete="current-password" required></label>
    <button class="go" id="l-go">Sign in</button></form>`;
  $('#l-bad').textContent = problem;
  $('#login').onsubmit = async e => {
    e.preventDefault(); e.stopPropagation();
    const name = $('#l-name').value.trim().toLowerCase(), go = $('#l-go');
    go.disabled = true; $('#l-bad').textContent = '';
    try { await signInWithEmailAndPassword(auth, name.includes('@') ? name : `${name}@${LOGIN_DOMAIN}`, $('#l-pass').value); }
    catch (x) {
      $('#l-bad').textContent = x?.code === 'auth/network-request-failed' ? 'No connection. Try again in a moment.'
        : x?.code === 'auth/too-many-requests' ? 'Too many tries. Wait a few minutes, then try again.'
        : 'That name and password don’t match.';
      go.disabled = false;
    }
  };
}
