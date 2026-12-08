const test = require('node:test');
const assert = require('node:assert/strict');
const archive = require('../extension/src/archive.js');
const { TIMEMAP } = require('./fixtures.js');

test('newestFirst takes the newest few mementos, newest first', () => {
  const m = [1, 2, 3, 4, 5].map(time => ({ url: `u${time}`, time }));
  assert.deepEqual(archive.newestFirst(m, 3).map(x => x.time), [5, 4, 3]);
  assert.deepEqual(archive.newestFirst(m.slice(0, 2), 3).map(x => x.time), [2, 1]);
});

test('timemapUrl and searchUrl use the mirror and the raw article URL', () => {
  const url = 'https://www.nytimes.com/2026/11/14/world/x.html';
  assert.equal(archive.timemapUrl(url), `https://archive.ph/timemap/${url}`);
  assert.equal(archive.timemapUrl(url, 'archive.is'), `https://archive.is/timemap/${url}`);
  assert.equal(archive.searchUrl(url), `https://archive.ph/${url}`);
});

test('parseTimemap reads the real timemap shape', () => {
  const mementos = archive.parseTimemap(TIMEMAP);
  assert.equal(mementos.length, 1);
  assert.equal(mementos[0].url, 'http://archive.md/20261114050535/https://www.nytimes.com/2026/11/14/world/europe/test-article.html');
  assert.equal(mementos[0].time, Date.UTC(2026, 10, 14, 5, 5, 35));
});

test('parseTimemap sorts mementos oldest first and skips non-mementos', () => {
  const text = [
    '<https://www.nytimes.com/a.html>; rel="original"',
    '<http://archive.md/20261114120000/https://www.nytimes.com/a.html>; rel="last memento"; datetime="Sat, 14 Nov 2026 12:00:00 GMT"',
    '<http://archive.md/20261113080000/https://www.nytimes.com/a.html>; rel="first memento"; datetime="Fri, 13 Nov 2026 08:00:00 GMT"',
    '<http://archive.md/20261114010000/https://www.nytimes.com/a.html>; rel="memento"; datetime="Sat, 14 Nov 2026 01:00:00 GMT"',
  ].join(',\n');
  const times = archive.parseTimemap(text).map(m => new Date(m.time).toISOString());
  assert.deepEqual(times, ['2026-11-13T08:00:00.000Z', '2026-11-14T01:00:00.000Z', '2026-11-14T12:00:00.000Z']);
});

test('parseTimemap returns [] for an empty or non-timemap body', () => {
  assert.deepEqual(archive.parseTimemap(''), []);
  assert.deepEqual(archive.parseTimemap('<html><body>No results</body></html>'), []);
});

test('toMirror rewrites http://archive.md mementos to https on the chosen mirror', () => {
  const m = 'http://archive.md/20261114050535/https://www.nytimes.com/2026/11/14/world/x.html';
  assert.equal(archive.toMirror(m), 'https://archive.ph/20261114050535/https://www.nytimes.com/2026/11/14/world/x.html');
  assert.equal(archive.toMirror(m, 'archive.is'), 'https://archive.is/20261114050535/https://www.nytimes.com/2026/11/14/world/x.html');
});

test('isArchiveUrl only allows https archive.today mirrors', () => {
  assert.equal(archive.isArchiveUrl('https://archive.ph/timemap/https://www.nytimes.com/x.html'), true);
  assert.equal(archive.isArchiveUrl('https://archive.md/20261114050535/https://www.nytimes.com/x.html'), true);
  assert.equal(archive.isArchiveUrl('http://archive.ph/x'), false);
  assert.equal(archive.isArchiveUrl('https://archive.ph.evil.example/x'), false);
  assert.equal(archive.isArchiveUrl('https://evil.example/https://archive.ph/'), false);
  assert.equal(archive.isArchiveUrl('not a url'), false);
});

test('looksBlocked spots rate limits and CAPTCHA pages but not big snapshots', () => {
  assert.equal(archive.looksBlocked(429, ''), 'rate-limited');
  assert.equal(archive.looksBlocked(200, '<html><form id="captcha"><div class="g-recaptcha"></div></form></html>'), 'captcha');
  assert.equal(archive.looksBlocked(200, 'captcha ' + 'x'.repeat(300000)), null);
  assert.equal(archive.looksBlocked(200, '<html>an ordinary page</html>'), null);
  assert.equal(archive.looksBlocked(200, '<script src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x.js"></script>'), 'captcha');
  assert.equal(archive.looksBlocked(200, '<p>window.sendCaptcha = 1</p>'), 'captcha');
  assert.equal(archive.looksBlocked(200, '<p>An article about captcha farms</p><a href="/captcha-farms">more</a>'), null, 'the word alone');
});

test('looksBlocked reads any page under the size limit quickly', () => {
  // Shapes that made the earlier single pattern go back over the page again and again
  for (const page of ['<a class='.repeat(22000), `<a${' class=x'.repeat(24000)}`, '<a '.repeat(66000), '<script src='.repeat(16000), `<${' '.repeat(199990)}`, `<a id=${'captcha'.repeat(28000)}`]) {
    const started = Date.now();
    archive.looksBlocked(200, page);
    assert.ok(Date.now() - started < 1000, `${page.slice(0, 12)}…: ${Date.now() - started} ms`);
  }
});

test("snapshotLink: an archive.today address written out in full, or nothing", () => {
  assert.equal(archive.snapshotLink('https://archive.ph/20261114130000/https://www.nytimes.com/x.html'), 'https://archive.ph/20261114130000/https://www.nytimes.com/x.html');
  assert.equal(archive.snapshotLink('https:archive.ph/20261114130000/x'), 'https://archive.ph/20261114130000/x', 'loosely written: in full');
  assert.equal(archive.snapshotLink('https:/archive.ph/../../x?q'), 'https://archive.ph/x?q');
  for (const url of ['javascript:alert(1)', 'http://archive.ph/x', 'https://evil.example/x', '//archive.ph/x', '/x', '', null]) assert.equal(archive.snapshotLink(url), null, String(url));
});

test('newestUrl asks the chosen mirror for the newest snapshot', () => {
  assert.equal(archive.newestUrl('https://www.theatlantic.com/x/1/'), 'https://archive.ph/newest/https://www.theatlantic.com/x/1/');
  assert.equal(archive.newestUrl('https://www.ft.com/content/x', 'archive.is'), 'https://archive.is/newest/https://www.ft.com/content/x');
});

test("mementoAt reads a snapshot's time from its address, and only from an archive.today one", () => {
  const url = 'https://archive.ph/20261112214313/https://www.theatlantic.com/international/2026/11/x/689417/';
  assert.deepEqual(archive.mementoAt(url), { url, time: Date.UTC(2026, 10, 12, 21, 43, 13) });
  assert.equal(archive.mementoAt('https://archive.ph/newest/https://www.theatlantic.com/x/1/'), null, 'the lookup URL itself');
  assert.equal(archive.mementoAt('https://archive.ph/CYVvk'), null, 'a short link');
  assert.equal(archive.mementoAt('https://evil.example/20261112214313/https://www.theatlantic.com/x/1/'), null);
  assert.equal(archive.mementoAt('http://archive.ph/20261112214313/https://www.theatlantic.com/x/1/'), null, 'https only');
  assert.equal(archive.mementoAt('not a url'), null);
});

test('secondMirror: another permitted address, never one that only redirects to the first', () => {
  const { secondMirror, MIRRORS } = archive;
  for (const mirror of MIRRORS) {
    assert.ok(MIRRORS.includes(secondMirror(mirror)), mirror);
    assert.notEqual(secondMirror(mirror), mirror);
  }
  assert.equal(secondMirror(), 'archive.is');
  assert.equal(secondMirror('archive.today'), 'archive.is', 'archive.today redirects to archive.ph');
  assert.equal(secondMirror('archive.is'), 'archive.ph');
  const manifest = require('../extension/manifest.json');
  for (const mirror of MIRRORS) assert.ok(manifest.host_permissions.includes(`https://${secondMirror(mirror)}/*`), mirror);
});

// A CAPTCHA stops every article until it's completed, so the word alone isn't one: an article's own
// address or title can hold it.
test('looksBlocked: a CAPTCHA page, not a page that mentions one', () => {
  const { looksBlocked } = archive;
  for (const page of [
    '<html><form><div class="g-recaptcha" data-sitekey="x"></div></form></html>',
    '<html><script src="https://www.google.com/recaptcha/api.js"></script><script>function sendCaptcha(t) {}</script></html>',
    '<html><div id="h-captcha"></div></html>',
    '<html><script src="/cdn-cgi/challenge-platform/h/b/orchestrate.js"></script></html>',
  ]) assert.equal(looksBlocked(200, page), 'captcha', page);
  for (const page of [
    '<https://archive.ph/timegate/https://www.example.com/2026/11/why-captcha-is-dying.html>; rel="timegate",\n<http://archive.md/20261114050535/https://www.example.com/2026/11/why-captcha-is-dying.html>; rel="first memento"; datetime="Sat, 14 Nov 2026 05:05:35 GMT"',
    '<html><input name="q" value="https://www.example.com/why-captcha-is-dying.html"><a href="https://www.example.com/why-captcha-is-dying.html">No results</a></html>',
    '<html><h1>The CAPTCHA is dying</h1><p>Every captcha you solve, reCAPTCHA or hCaptcha…</p></html>',
  ]) assert.equal(looksBlocked(200, page), null, page);
  assert.equal(looksBlocked(429, ''), 'rate-limited');
});

// The page the reader completes a CAPTCHA on: a lookup's own address shows a visit no check when
// there's no snapshot yet (archive.ph, 2026-11-27), so it's the search page there
test('checkPage: a snapshot as it is; a lookup gives way to the search page at the same address', () => {
  const article = 'https://www.ft.com/content/4aba8386-35cc-463b-a79c-a0c85c362c89';
  const snapshot = 'https://archive.is/20261114130000/https://www.ft.com/content/4aba8386-35cc-463b-a79c-a0c85c362c89';
  assert.equal(archive.checkPage(snapshot), snapshot);
  assert.equal(archive.checkPage(archive.newestUrl(article)), `https://archive.ph/${article}`);
  assert.equal(archive.checkPage(archive.newestUrl(article, 'archive.is')), `https://archive.is/${article}`);
  assert.equal(archive.checkPage(archive.timemapUrl(article, 'archive.ph')), `https://archive.ph/${article}`);
  assert.equal(archive.checkPage(archive.newestUrl('https://www.example.com/a?id=7')), 'https://archive.ph/https://www.example.com/a?id=7');
  assert.equal(archive.checkPage(`https://archive.ph/${article}`), `https://archive.ph/${article}`);
  assert.equal(archive.checkPage('https://archive.ph/'), 'https://archive.ph/');
  assert.equal(archive.checkPage('https://evil.example/newest/https://www.ft.com/'), 'https://evil.example/newest/https://www.ft.com/');
});
