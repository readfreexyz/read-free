// "Read Free 0.20.0 is out", for those who loaded the folder by hand: in the toolbar menu, as an
// arrow on the toolbar icon (background.js), and now and then in the status bar (notify.js).
// Those who installed with website/install.sh get new versions by themselves
// (docs/auto-update.md), so it waits until a release is a day old: by then theirs has updated,
// and they never see it.
// latest.txt is read from the release addresses (settings.RELEASE_URLS) at most once a day: by
// the service worker (an alarm), or the menu when it opens. Never from article pages: they ask
// the service worker what it knows. No cookies, no referrer, no query. Only the version and date
// are taken from it; the link is the first release address's update steps (#update), built in.
// It's believed only with its signature (latest.txt.sig) by the release key (settings.RELEASE_KEY),
// as the install scripts do: a release address in the wrong hands can't announce a version that
// isn't out. Every address is asked, and the newest signed release counts, so one serving an old
// one doesn't hide a new one.
// It also waits until this copy has known of the version for two hours (seenAt): a computer
// waking from sleep a day after a release learns of it at the same time as its hourly updater,
// which then has time to install it first.
// Kept in chrome.storage.local:
//   { version, date, checkedAt, retryAt, seenAt }
(function (root) {
  'use strict';

  const settings = (root.NYTFix && root.NYTFix.settings) || (typeof require === 'function' ? require('./settings.js') : null);
  const updateLib = (root.NYTFix && root.NYTFix.update) || (typeof require === 'function' ? require('./update.js') : null);
  const KEY = 'release';
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const HOLD = 2 * HOUR; // known this long before it's said
  const LIMITS = Object.freeze({ bytes: 4096, timeoutMs: 4000 });
  const NAMESPACE = 'read-free-release'; // tools/release.sh's, so a signature made for something else doesn't count

  // latest.txt.sig is OpenSSH's (ssh-keygen -Y sign; its PROTOCOL.sshsig): armored, it holds the
  // signer's key, the namespace, the hash's name and an Ed25519 signature over "SSHSIG", the
  // namespace, the hash's name and the file's hash. Read with the browser's own cryptography.
  const ascii = bytes => String.fromCharCode(...bytes);
  const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
  const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  function wire(bytes) {
    let at = 0;
    const take = n => {
      if (at + n > bytes.length) throw new Error('cut short');
      at += n;
      return bytes.subarray(at - n, at);
    };
    const uint32 = () => {
      const b = take(4);
      return ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    };
    return { take, string: () => take(uint32()), uint32, done: () => at === bytes.length };
  }
  function sshString(bytes) {
    const out = new Uint8Array(4 + bytes.length);
    new DataView(out.buffer).setUint32(0, bytes.length);
    out.set(bytes, 4);
    return out;
  }
  // The key's 32 bytes, and the key as the signature names it, from an "ssh-ed25519 AAAA…" line
  function publicKey(line) {
    const blob = fromBase64(String(line).split(' ')[1] || '');
    const key = wire(blob);
    if (ascii(key.string()) !== 'ssh-ed25519') throw new Error('not an Ed25519 key');
    const raw = key.string();
    if (raw.length !== 32 || !key.done()) throw new Error('not an Ed25519 key');
    return { blob, raw };
  }
  const HASHES = { sha256: 'SHA-256', sha512: 'SHA-512' };
  // True if `armored` is the release key's signature of `bytes` (a Uint8Array); false otherwise,
  // or where the browser can't check Ed25519.
  async function verify(bytes, armored, keyLine = settings.RELEASE_KEY, subtle = root.crypto?.subtle) {
    try {
      const body = /^-----BEGIN SSH SIGNATURE-----\n([A-Za-z0-9+/=\n]+)\n-----END SSH SIGNATURE-----\n?$/.exec(armored);
      if (!body || !subtle) return false;
      const sig = wire(fromBase64(body[1].replace(/\n/g, '')));
      if (ascii(sig.take(6)) !== 'SSHSIG' || sig.uint32() !== 1) return false;
      const key = publicKey(keyLine);
      if (!sameBytes(sig.string(), key.blob)) return false;
      const namespace = sig.string();
      const reserved = sig.string();
      const hashName = sig.string();
      const signature = wire(sig.string());
      if (!sig.done() || ascii(namespace) !== NAMESPACE || !HASHES[ascii(hashName)]) return false;
      if (ascii(signature.string()) !== 'ssh-ed25519') return false;
      const ed25519 = signature.string();
      if (ed25519.length !== 64 || !signature.done()) return false;
      const hash = new Uint8Array(await subtle.digest(HASHES[ascii(hashName)], bytes));
      const parts = [new TextEncoder().encode('SSHSIG'), sshString(namespace), sshString(reserved), sshString(hashName), sshString(hash)];
      const signed = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      parts.reduce((at, p) => (signed.set(p, at), at + p.length), 0);
      const cryptoKey = await subtle.importKey('raw', key.raw, { name: 'Ed25519' }, false, ['verify']);
      return await subtle.verify({ name: 'Ed25519' }, cryptoKey, ed25519, signed);
    } catch {
      return false;
    }
  }

  // latest.txt (tools/release.sh): its version and date, or null.
  function parse(text) {
    if (typeof text !== 'string' || text.length > LIMITS.bytes) return null;
    const lines = text.split('\n');
    if (lines[0] !== 'read-free-release 1') return null;
    const value = name => lines.find(line => line.startsWith(`${name}=`))?.slice(name.length + 1);
    const version = value('version');
    if (!/^\d{1,5}(\.\d{1,5}){0,3}$/.test(version || '')) return null;
    const stamp = value('date');
    const date = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(stamp || '') ? Date.parse(stamp) : NaN;
    return { version, date: Number.isFinite(date) ? date : null };
  }

  async function load(area) {
    try {
      const { [KEY]: saved } = await area.get(KEY);
      return saved && typeof saved === 'object' ? saved : {};
    } catch {
      return {};
    }
  }

  // One address's latest.txt, parsed, if the release key signed it; or null.
  async function signedRelease(base, { fetch, timeoutMs, key, subtle }) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const get = async name => {
      const res = await fetch(new URL(name, base).href, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctrl.signal });
      if (!res.ok) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      return bytes.length <= LIMITS.bytes ? bytes : null;
    };
    try {
      const [text, sig] = await Promise.all([get('latest.txt'), get('latest.txt.sig')]);
      if (!text || !sig || !await verify(text, new TextDecoder().decode(sig), key, subtle)) return null;
      return parse(new TextDecoder().decode(text));
    } catch {
      return null; // unreachable or too slow
    } finally {
      clearTimeout(timer);
    }
  }

  // Ask the release addresses, if a day has passed since the last answer (an hour, after none).
  // Returns the record, saved.
  async function refresh(area, urls = settings.RELEASE_URLS, { fetch = root.fetch, now = Date.now(), timeoutMs = LIMITS.timeoutMs, key = settings.RELEASE_KEY, subtle = root.crypto?.subtle } = {}) {
    const record = await load(area);
    if (!urls?.length || now - (record.checkedAt || 0) < DAY || now < (record.retryAt || 0)) return record;
    let next = { ...record, retryAt: now + HOUR };
    const answers = await Promise.all(urls.map(base => signedRelease(base, { fetch, timeoutMs, key, subtle })));
    const latest = answers.filter(Boolean).reduce((best, a) => (!best || updateLib.isNewer(a.version, best.version) ? a : best), null);
    if (latest) {
      // A version seen without a date counts from now
      const date = latest.date ?? (latest.version === record.version ? record.date : null) ?? now;
      // When this copy first learned of this version (a record from before seenAt: its last check)
      const seenAt = latest.version === record.version ? (record.seenAt || record.checkedAt || now) : now;
      next = { version: latest.version, date, checkedAt: now, retryAt: 0, seenAt };
    }
    try { await area.set({ [KEY]: next }); } catch { /* storage gone */ }
    return next;
  }

  // What the menu says, or null: a version newer than the one running, out for a day, and known
  // here for two hours.
  function notice(record, running, { urls = settings.RELEASE_URLS, now = Date.now() } = {}) {
    if (!urls?.length || !record?.version || !updateLib.isNewer(record.version, running)) return null;
    if (!Number.isFinite(record.date) || now - record.date < DAY) return null;
    if (now - (record.seenAt || record.checkedAt || 0) < HOLD) return null;
    return { version: record.version, href: `${urls[0]}#update`, text: `Read Free ${record.version} is out` };
  }

  const release = { KEY, LIMITS, HOLD, NAMESPACE, parse, verify, load, refresh, notice };
  root.NYTFix = Object.assign(root.NYTFix || {}, { release });
  if (typeof module === 'object' && module.exports) module.exports = release;
})(globalThis);
