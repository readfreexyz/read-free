// The toolbar menu's "Read Free 0.20.0 is out" (src/release.js), with the network stubbed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const release = require('../extension/src/release.js');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 18, 12);
const URLS = ['https://readfree.example/', 'https://mirror.example/rf/'];
const latest = (version, date = '2026-11-16T09:00:00Z') => `read-free-release 1\nversion=${version}\nzip=read-free-${version}.zip\nsha256=${'a'.repeat(64)}\nsize=1234\ndate=${date}\n`;
const reply = (body, status = 200) => ({ ok: status < 400, status, arrayBuffer: async () => new TextEncoder().encode(body).buffer });
function memoryArea(data = {}) {
  return { data, async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; }, async set(items) { Object.assign(data, structuredClone(items)); } };
}

// Signed as tools/release.sh signs: ssh-keygen -Y sign, with a key made for the tests
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'readfree-release-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const makeKey = name => {
  const file = path.join(dir, name);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'read-free', '-f', file]);
  return { file, line: fs.readFileSync(`${file}.pub`, 'utf8').split(' ').slice(0, 2).join(' ') };
};
const KEY = makeKey('key');
const OTHER = makeKey('other');
function sign(text, { key = KEY, namespace = 'read-free-release' } = {}) {
  const file = path.join(dir, 'latest.txt');
  fs.writeFileSync(file, text);
  fs.rmSync(`${file}.sig`, { force: true });
  execFileSync('ssh-keygen', ['-q', '-Y', 'sign', '-f', key.file, '-n', namespace, file]);
  return fs.readFileSync(`${file}.sig`, 'utf8');
}
// A fake network: each address's latest.txt (signed with the test key unless a .sig is given)
function site(byBase, asked = []) {
  return async (url, init) => {
    asked.push([url, init]);
    const base = Object.keys(byBase).find(b => url.startsWith(b));
    const served = base && byBase[base];
    if (!served || typeof served === 'number') return reply('', served || 404);
    const { text, sig = sign(text) } = typeof served === 'string' ? { text: served } : served;
    return url.endsWith('.sig') ? reply(sig) : reply(text);
  };
}
const withKey = { key: KEY.line };

test('latest.txt: the version and date, nothing else', () => {
  assert.deepEqual(release.parse(latest('0.20.0')), { version: '0.20.0', date: Date.UTC(2026, 10, 16, 9) });
  assert.deepEqual(release.parse('read-free-release 1\nversion=1.2\n'), { version: '1.2', date: null });
  for (const text of ['', 'version=0.20.0\n', latest('0.20.0').replace('release 1', 'release 2'), latest('0.20.0; rm -rf /'), latest('<b>1</b>'), 'x'.repeat(5000), null])
    assert.equal(release.parse(text), null, JSON.stringify(text)?.slice(0, 40));
  assert.equal(release.parse(latest('0.20.0', 'yesterday')).date, null);
});

test('refresh: at most once a day, every address asked, the newest signed release kept', async () => {
  const area = memoryArea();
  const asked = [];
  const fetch = site({ 'https://readfree.example/': 503, 'https://mirror.example/rf/': latest('0.20.0') }, asked);
  const record = await release.refresh(area, URLS, { fetch, now: NOW, ...withKey });
  assert.deepEqual(asked.map(a => a[0]).sort(), ['https://mirror.example/rf/latest.txt', 'https://mirror.example/rf/latest.txt.sig', 'https://readfree.example/latest.txt', 'https://readfree.example/latest.txt.sig']);
  for (const [, init] of asked) {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
  }
  assert.deepEqual(record, { version: '0.20.0', date: Date.UTC(2026, 10, 16, 9), checkedAt: NOW, retryAt: 0, seenAt: NOW });
  assert.deepEqual(area.data.release, record);
  // Within the day: no request
  await release.refresh(area, URLS, { fetch: async () => assert.fail('asked again'), now: NOW + DAY - 1, ...withKey });
  // A day on: asked again
  await release.refresh(area, URLS, { fetch: site({ 'https://readfree.example/': latest('0.20.0') }), now: NOW + DAY, ...withKey });
  assert.equal(area.data.release.seenAt, NOW, 'the same version: first seen when it first was');
  await release.refresh(area, URLS, { fetch: site({ 'https://readfree.example/': latest('0.21.0') }), now: NOW + 2 * DAY, ...withKey });
  assert.equal(area.data.release.version, '0.21.0');
  assert.equal(area.data.release.seenAt, NOW + 2 * DAY, 'a new version: seen now');
});

test('refresh: an address with an older signed release doesn\'t hide a newer one', async () => {
  const fetch = site({ 'https://readfree.example/': latest('0.20.0'), 'https://mirror.example/rf/': latest('0.21.0') });
  assert.equal((await release.refresh(memoryArea(), URLS, { fetch, now: NOW, ...withKey })).version, '0.21.0');
});

test('refresh: an address that fails, hangs or sends too much doesn\'t silence the others', async () => {
  const good = site({ 'https://mirror.example/rf/': latest('0.21.0') });
  const first = url => url.startsWith('https://readfree.example/');
  const failing = {
    'unreachable': async () => { throw new TypeError('Failed to fetch'); },
    'never answers': (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    'too big': async () => reply('x'.repeat(release.LIMITS.bytes + 1)),
  };
  for (const [why, fail] of Object.entries(failing)) {
    const fetch = (url, init) => (first(url) ? fail(url, init) : good(url, init));
    const record = await release.refresh(memoryArea(), URLS, { fetch, now: NOW, timeoutMs: 50, ...withKey });
    assert.equal(record.version, '0.21.0', why);
  }
});

test('refresh: a latest.txt without the release key\'s signature is not believed', async () => {
  const known = { release: { version: '0.20.0', date: 5, checkedAt: NOW - 2 * DAY, retryAt: 0 } };
  const text = latest('9.0.0');
  const cases = {
    'no signature': { text, sig: '' },
    'signed with another key': { text, sig: sign(text, { key: OTHER }) },
    'signed for something else': { text, sig: sign(text, { namespace: 'file' }) },
    'changed after signing': { text: text.replace('9.0.0', '9.0.1'), sig: sign(text) },
    'not a signature': { text, sig: '-----BEGIN SSH SIGNATURE-----\nU1NIU0lH\n-----END SSH SIGNATURE-----\n' },
  };
  for (const [why, served] of Object.entries(cases)) {
    const area = memoryArea(structuredClone(known));
    const record = await release.refresh(area, URLS, { fetch: site({ 'https://readfree.example/': served }), now: NOW, ...withKey });
    assert.equal(record.version, '0.20.0', why);
    assert.equal(record.retryAt, NOW + HOUR, `${why}: as if nothing answered`);
  }
  // Where the browser can't check Ed25519: no notice, rather than an unchecked one
  const noCrypto = await release.refresh(memoryArea(), URLS, { fetch: site({ 'https://readfree.example/': text }), now: NOW, ...withKey, subtle: null });
  assert.equal(noCrypto.version, undefined);
});

test('verify: the release key in settings checks a signature made with tools/release.sh\'s command', async () => {
  const settings = require('../extension/src/settings.js');
  const installer = fs.readFileSync(path.join(__dirname, '..', 'website', 'install.sh'), 'utf8');
  assert.equal(settings.RELEASE_KEY, installer.match(/^SIGNER='.* (ssh-ed25519 \S+)'$/m)[1], 'the same key as website/install.sh');
  const text = latest('0.20.0');
  assert.equal(await release.verify(new TextEncoder().encode(text), sign(text), KEY.line), true);
  assert.equal(await release.verify(new TextEncoder().encode(text), sign(text), settings.RELEASE_KEY), false, 'not the test key');
});

test('refresh: nothing answers, so try again in an hour, keeping what was known', async () => {
  const area = memoryArea({ release: { version: '0.20.0', date: 5, checkedAt: NOW - 2 * DAY, retryAt: 0 } });
  const down = async () => { throw new TypeError('offline'); };
  const record = await release.refresh(area, URLS, { fetch: down, now: NOW, ...withKey });
  assert.deepEqual(record, { version: '0.20.0', date: 5, checkedAt: NOW - 2 * DAY, retryAt: NOW + HOUR });
  await release.refresh(area, URLS, { fetch: async () => assert.fail('within the hour'), now: NOW + HOUR - 1, ...withKey });
  assert.equal((await release.refresh(area, URLS, { fetch: site({ 'https://readfree.example/': latest('0.20.1') }), now: NOW + HOUR, ...withKey })).version, '0.20.1');
});

test('refresh: no addresses, no requests', async () => {
  assert.deepEqual(await release.refresh(memoryArea(), [], { fetch: async () => assert.fail('asked') }), {});
});

test('refresh: a release without a date counts from when it was first seen', async () => {
  const area = memoryArea();
  const fetch = site({ 'https://readfree.example/': 'read-free-release 1\nversion=0.20.0\n' });
  assert.equal((await release.refresh(area, URLS, { fetch, now: NOW, ...withKey })).date, NOW);
  assert.equal((await release.refresh(area, URLS, { fetch, now: NOW + 2 * DAY, ...withKey })).date, NOW, 'still the first sighting');
});

test('notice: a newer version, a day old, linking to the first address', () => {
  const record = { version: '0.20.0', date: NOW - DAY };
  assert.deepEqual(release.notice(record, '0.19.0', { urls: URLS, now: NOW }), { version: '0.20.0', href: 'https://readfree.example/#update', text: 'Read Free 0.20.0 is out' });
  assert.equal(release.notice(record, '0.20.0', { urls: URLS, now: NOW }), null, 'the same');
  assert.equal(release.notice(record, '0.20.1', { urls: URLS, now: NOW }), null, 'older');
  assert.equal(release.notice({ version: '0.19.10', date: NOW - DAY }, '0.19.9', { urls: URLS, now: NOW })?.version, '0.19.10', 'numerically');
  assert.equal(release.notice({ ...record, date: NOW - DAY + 1 }, '0.19.0', { urls: URLS, now: NOW }), null, 'not a day old: those with the script have it by then');
  assert.equal(release.notice(record, '0.19.0', { urls: [], now: NOW }), null, 'no addresses');
  assert.equal(release.notice({}, '0.19.0', { urls: URLS, now: NOW }), null);
  // Known here for two hours first: a computer waking from sleep a day after a release learns of
  // it with its hourly updater, which installs it in the meantime
  assert.equal(release.notice({ ...record, seenAt: NOW - release.HOLD + 1 }, '0.19.0', { urls: URLS, now: NOW }), null, 'just learned of it');
  assert.equal(release.notice({ ...record, seenAt: NOW - release.HOLD }, '0.19.0', { urls: URLS, now: NOW })?.version, '0.20.0', 'two hours on');
  assert.equal(release.notice({ ...record, checkedAt: NOW - 60000 }, '0.19.0', { urls: URLS, now: NOW }), null, 'a record from before seenAt: its last check');
});
