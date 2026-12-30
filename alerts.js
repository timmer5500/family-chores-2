// Phone and tablet alerts. A page can't reach a phone by itself, so it hands the message to
// alerts-script.gs, which runs in a parent's own Google account. Every message is locked here
// first, for one device, so neither that script nor the phone companies can read it.
export const ADDRESS = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const text = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const utf = s => new TextEncoder().encode(s);
const join = (...xs) => { const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of xs) { out.set(x, i); i += x.length; } return out; };

export const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const device = () => { const u = navigator.userAgent; return /iPhone/.test(u) ? 'iPhone' : isApple() ? 'iPad' : /Android/.test(u) ? (/Mobile/.test(u) ? 'Android phone' : 'Android tablet') : 'Computer'; };
export const idOf = (who, endpoint) => { let h = 5381; for (const c of endpoint) h = (Math.imul(h, 33) ^ c.charCodeAt(0)) >>> 0; return `${who}_${h.toString(36)}${endpoint.length}`; };

export async function readKey(url) {
  const r = await fetch(url, { credentials: 'omit' }), d = await r.json();
  if (!/^[\w-]{87}$/.test(d.key || '')) throw new Error('no key');
  return d.key;
}
const facts = sub => { const { endpoint, keys } = sub.toJSON(); return { endpoint, p256dh: keys.p256dh, auth: keys.auth }; };
export async function current() {
  if (!canPush() || Notification.permission !== 'granted') return null;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  return sub ? facts(sub) : null;
}
export async function turnOn(key) {
  if (await Notification.requestPermission() !== 'granted') return null;
  await navigator.serviceWorker.register('sw.js');
  const reg = await navigator.serviceWorker.ready, old = await reg.pushManager.getSubscription(), want = bytes(key);
  if (old) { const has = old.options?.applicationServerKey; if (has && text(has) === key) return facts(old); await old.unsubscribe(); } // made for an earlier key
  return facts(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want }));
}

// Locks one message for one device (RFC 8291).
export async function lock(sub, message) {
  const c = crypto.subtle, theirs = bytes(sub.p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const mine = await c.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), pub = new Uint8Array(await c.exportKey('raw', mine.publicKey));
  const shared = await c.deriveBits({ name: 'ECDH', public: await c.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, mine.privateKey, 256);
  const hkdf = async (secret, salt, info, n) => new Uint8Array(await c.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await c.importKey('raw', secret, 'HKDF', false, ['deriveBits']), n * 8));
  const ikm = await hkdf(shared, bytes(sub.auth), join(utf('WebPush: info\0'), theirs, pub), 32);
  const key = await c.importKey('raw', await hkdf(ikm, salt, utf('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await c.encrypt({ name: 'AES-GCM', iv: await hkdf(ikm, salt, utf('Content-Encoding: nonce\0'), 12) }, key, join(utf(JSON.stringify(message)), new Uint8Array([2]))));
  return text(join(salt, new Uint8Array([0, 0, 16, 0, pub.length]), pub, body));
}
export async function send(url, subs, message) {
  if (!url || !subs.length) return { sent: 0, codes: [] };
  const to = await Promise.all(subs.map(async s => ({ url: s.endpoint, body: await lock(s, message) })));
  const r = await fetch(url, { method: 'POST', credentials: 'omit', body: JSON.stringify({ to }) }); // sent as plain text, which Google accepts from a web page
  return r.json();
}
