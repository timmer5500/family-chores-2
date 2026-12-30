// Family chore chart: phone alerts.
// Paste this whole file into a new project at script.google.com, then Deploy > New deployment >
// Web app, with "Execute as: Me" and "Who has access: Anyone". It makes its own secret key the
// first time it runs and keeps it here. It can only pass on alerts, already locked
// so that it can't read them. It reads no mail and no files.
const HOSTS = /^https:\/\/(fcm\.googleapis\.com|[\w.-]+\.push\.apple\.com|[\w.-]+\.push\.services\.mozilla\.com|[\w.-]+\.notify\.windows\.com)\//;
const SITE = 'https://timmer5500.github.io/family-chores-2/';

function doGet() { return answer({ key: keys().pub }); }
function doPost(e) {
  let to = [];
  try { to = JSON.parse(e.postData.contents).to.filter(m => HOSTS.test(m.url) && /^[\w-]{100,5000}$/.test(m.body)).slice(0, 10); } catch (x) {}
  const cache = CacheService.getScriptCache(), used = Number(cache.get('used') || 0);
  if (!to.length || used >= 60) return answer({ sent: 0, codes: [] });
  cache.put('used', String(used + 1), 3600);
  const codes = to.map(m => {
    try {
      return UrlFetchApp.fetch(m.url, {
        method: 'post', contentType: 'application/octet-stream', payload: Utilities.base64DecodeWebSafe(m.body + '==='.slice(0, (4 - m.body.length % 4) % 4)), muteHttpExceptions: true,
        headers: { TTL: '86400', Urgency: 'high', 'Content-Encoding': 'aes128gcm', Authorization: `vapid t=${pass(m.url)}, k=${keys().pub}` }
      }).getResponseCode();
    } catch (x) { return 0; }
  });
  return answer({ sent: codes.filter(c => c >= 200 && c < 300).length, codes });
}
function answer(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// ---- Signing (P-256), so phones accept alerts only from this script ----
const B0 = BigInt(0), B1 = BigInt(1), B2 = BigInt(2), B3 = BigInt(3), B4 = BigInt(4), B8 = BigInt(8), B256 = BigInt(256);
const P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'), N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const G = [BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'), B1];
const mod = (a, m) => ((a % m) + m) % m;
function inv(a, m) { let [x, y, u, v] = [mod(a, m), m, B1, B0]; while (x > B1) { const q = y / x; [y, x] = [x, y % x]; [v, u] = [u, v - q * u]; if (x === B0) throw new Error('inv'); } return mod(u, m); }
function twice([X, Y, Z]) {
  if (!Z) return [B0, B1, B0];
  const d = Z * Z % P, g = Y * Y % P, b = X * g % P, a = mod(B3 * (X - d) * (X + d), P), x = mod(a * a - B8 * b, P);
  return [x, mod(a * (B4 * b - x) - B8 * g * g, P), mod(B2 * Y * Z, P)];
}
function plus(A, B) {
  if (!A[2]) return B; if (!B[2]) return A;
  const [X, Y, Z] = A, [U, V, W] = B, zz = Z * Z % P, ww = W * W % P, u1 = X * ww % P, u2 = U * zz % P, s1 = Y * W * ww % P, s2 = V * Z * zz % P;
  if (u1 === u2) return s1 === s2 ? twice(A) : [B0, B1, B0];
  const h = mod(u2 - u1, P), r = mod(s2 - s1, P), hh = h * h % P, hc = h * hh % P, v = u1 * hh % P, x = mod(r * r - hc - B2 * v, P);
  return [x, mod(r * (v - x) - s1 * hc, P), Z * W * h % P];
}
function times(k) { let R = [B0, B1, B0]; for (const c of k.toString(2)) { R = twice(R); if (c === '1') R = plus(R, G); } const z = inv(R[2], P), zz = z * z % P; return [R[0] * zz % P, R[1] * zz * z % P]; }
const toBytes = n => n.toString(16).padStart(64, '0').match(/../g).map(h => parseInt(h, 16));
const toNum = bs => BigInt('0x' + bs.map(b => (b & 255).toString(16).padStart(2, '0')).join(''));
const signed = bs => bs.map(b => b > 127 ? b - 256 : b); // Google's byte arrays run from -128 to 127
const web64 = x => Utilities.base64EncodeWebSafe(typeof x === 'string' ? x : signed(x)).replace(/=+$/, '');
const sha = s => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s);

function keys() {
  const props = PropertiesService.getScriptProperties();
  let d = props.getProperty('secret');
  if (!d) {
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    d = props.getProperty('secret');
    if (!d) { d = String(toNum(sha([1, 2, 3, 4, 5, 6].map(() => Utilities.getUuid()).join())) % (N - B1) + B1); const [x, y] = times(BigInt(d)); props.setProperties({ secret: d, pub: web64([4, ...toBytes(x), ...toBytes(y)]) }); }
    lock.releaseLock();
  }
  return { d: BigInt(d), pub: props.getProperty('pub') };
}
function sign(text) {
  const { d } = keys(), z = toNum(sha(text)), secret = signed(toBytes(d));
  for (let i = 0; ; i++) {
    const half = j => toNum(Utilities.computeHmacSha256Signature(signed([...toBytes(mod(z, N)), i, j]), secret));
    const k = mod((half(1) << B256) + half(2), N); if (!k) continue;
    const r = mod(times(k)[0], N), s = mod(inv(k, N) * (z + r * d), N);
    if (r && s) return web64([...toBytes(r), ...toBytes(s)]);
  }
}
function pass(url) {
  const aud = url.match(/^https:\/\/[^/]+/)[0], cache = CacheService.getScriptCache(), had = cache.get(aud);
  if (had) return had;
  const head = web64(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' + web64(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITE }));
  const t = head + '.' + sign(head);
  cache.put(aud, t, 6 * 3600);
  return t;
}
