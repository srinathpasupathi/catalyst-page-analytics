'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startService, runScript, today, SITE, BROWSER } = require('./helpers');

async function start(t) {
  const service = await startService();
  t.after(service.stop);
  service.stored = () => service.catalyst.tables.PageViews.rows;
  return service;
}

test('exactly these columns are stored, and nothing else about the visitor', async (t) => {
  const { collect, stored, catalyst } = await start(t);
  const answer = await collect({ path: '/pricing?email=ann@example.com#top', referrer: 'News.Example.org', name: 'Ann' }, {
    'x-forwarded-for': '203.0.113.7', 'x-real-ip': '203.0.113.7', cookie: 'id=42', 'accept-language': 'sv', referer: `${SITE}/secret`,
  });
  assert.equal(answer.status, 204);
  assert.equal(answer.headers.get('set-cookie'), null);
  assert.equal(stored().length, 1);
  const { ROWID, event_key: key, ...row } = stored()[0];
  assert.deepEqual(row, { view_day: today(), site_host: 'www.example.com', page_path: '/pricing', referrer_host: 'news.example.org' });
  assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
  // Nothing of it reaches Catalyst on another way either.
  const sent = JSON.stringify(catalyst.requests);
  for (const secret of ['203.0.113.7', 'Safari', 'id=42', 'ann@', 'Ann', 'secret', '"sv"']) assert.ok(!sent.includes(secret), secret);
});

test('two views by the same visitor cannot be connected', async (t) => {
  const { collect, stored } = await start(t);
  await collect({ path: '/' });
  await collect({ path: '/' });
  assert.equal(new Set(stored().map((row) => row.event_key)).size, 2);
});

test('paths are cleaned', async (t) => {
  const { collect, stored } = await start(t);
  for (const [given, kept] of [
    ['/', '/'],
    ['/a/../b', '/b'],
    ['/About', '/About'],
    ['/members/ann@example.com/edit', '/members/:email/edit'],
    ['/members/ann%40example.com', '/members/:email'],
    ['/caf\u00e9', '/caf%C3%A9'],
    ["/it's<b>", "/it's%3Cb%3E"],
    [`/${'x'.repeat(500)}`, `/${'x'.repeat(199)}`],
  ]) {
    assert.equal((await collect({ path: given })).status, 204, given);
    assert.equal(stored().at(-1).page_path, kept);
  }
});

test('referrers are host names only', async (t) => {
  const { collect, stored } = await start(t);
  for (const [given, kept] of [
    ['', '(none)'], [undefined, '(none)'], ['www.example.com', '(same site)'], ['203.0.113.7', '(none)'], ['[2001:db8::1]', '(none)'],
    ['https://news.example/path?q=1', '(none)'], ['localhost', '(none)'], [{ a: 1 }, '(none)'], ['x'.repeat(300), '(none)'], ['a.example', 'a.example'],
  ]) {
    assert.equal((await collect({ path: '/', referrer: given })).status, 204);
    assert.equal(stored().at(-1).referrer_host, kept, String(given));
  }
});

test('only allowed sites are counted', async (t) => {
  const { collect, stored, catalyst } = await start(t);
  for (const origin of ['https://evil.example', 'http://www.example.com', 'https://www.example.com:8443', 'https://www.example.com.evil.example', 'null', '']) {
    assert.equal((await collect({ path: '/' }, { origin })).status, 403, origin);
  }
  assert.equal(catalyst.requests.length, 0);
  assert.equal((await collect({ path: '/' }, { origin: 'http://localhost:8080' })).status, 204);
  assert.equal(stored()[0].site_host, 'localhost:8080');
});

test('bots are not counted, browsers are', async (t) => {
  const { collect, stored } = await start(t);
  for (const agent of [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)', 'Mozilla/5.0 HeadlessChrome/140.0 Safari/537.36',
    'curl/8.7.1', 'python-requests/2.34', 'AhrefsBot/7.0', '',
  ]) assert.equal((await collect({ path: '/' }, { 'user-agent': agent })).status, 204, agent);
  assert.equal(stored().length, 0);
  for (const agent of [
    BROWSER, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 12; CUBOT) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  ]) await collect({ path: '/' }, { 'user-agent': agent });
  assert.equal(stored().length, 4);
});

test('bad and oversized bodies are refused before Data Store', async (t) => {
  const { collect, call, catalyst } = await start(t);
  for (const body of ['', 'x', 'null', '[]', '{}', '{"path":5}', '{"path":"about"}', '{"path":"https://x.example/"}']) {
    assert.equal((await collect(body)).status, 400, body);
  }
  assert.equal((await collect({ path: '/', referrer: 'x'.repeat(3000) })).status, 413);
  assert.equal((await call('GET', '/collect')).status, 405);
  assert.equal(catalyst.requests.length, 0);
});

test('a body in chunks without a length is limited too', async (t) => {
  const { url, stored } = await start(t);
  const send = (text) => fetch(`${url}/collect`, {
    method: 'POST', duplex: 'half', headers: { origin: SITE, 'user-agent': BROWSER },
    body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } }),
  });
  assert.equal((await send('{"path":"/chunk"}')).status, 204);
  assert.equal((await send(`{"path":"/${'x'.repeat(5000)}"}`)).status, 413);
  assert.equal(stored().length, 1);
});

test('a view is stored once when the answer of Data Store gets lost', async (t) => {
  const { collect, stored, catalyst } = await start(t);
  let lost = 0;
  catalyst.intercept = ({ path }) => (path.includes('PageViews') && lost++ === 0 ? 'lose-answer' : undefined);
  assert.equal((await collect({ path: '/' })).status, 204);
  assert.equal(lost, 2); // the SDK did send it again
  assert.equal(stored().length, 1);
});

test('when Data Store is down the answer is 503 and the log has no secrets', async (t) => {
  const { collect, catalyst } = await start(t);
  const log = t.mock.method(console, 'error', () => {});
  catalyst.intercept = () => 'refuse';
  assert.equal((await collect({ path: '/' })).status, 503);
  const text = JSON.stringify(log.mock.calls.map((c) => c.arguments));
  assert.match(text, /INTERNAL_SERVER_ERROR/);
  assert.doesNotMatch(text, /fake-admin-token/);
});

test('a wrong ALLOWED_SITES closes everything', async (t) => {
  const { collect } = await start(t);
  t.mock.method(console, 'error', () => {});
  for (const value of ['', '*', 'www.example.com', 'https://www.example.com/', 'https://*.example.com', 'ftp://example.com']) {
    process.env.ALLOWED_SITES = value;
    assert.equal((await collect({ path: '/' })).status, 503, value);
  }
});

test('the website script sends the path and the referring host, without cookies', async (t) => {
  const { sent } = runScript({ href: `${SITE}/pricing?token=abc#plans`, referrer: 'https://news.example.org/story?id=5' });
  assert.equal(sent.length, 1);
  const { address, body, ...options } = sent[0];
  assert.deepEqual(JSON.parse(body), { path: '/pricing', referrer: 'news.example.org' });
  assert.equal(address, 'https://analytics.example/collect');
  assert.deepEqual({ ...options }, { method: 'POST', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'strict-origin', keepalive: true });
  const { collect, stored } = await start(t);
  assert.equal((await collect(body)).status, 204);
  assert.equal(stored()[0].page_path, '/pricing');
});

test('the website script stays quiet when it should', async () => {
  assert.equal(runScript({ webdriver: true }).sent.length, 0);
  assert.equal(runScript({ endpoint: '' }).sent.length, 0);
  runScript({ fail: true }); // a blocked request must not become an unhandled rejection
  await new Promise(setImmediate);
  const page = runScript({ prerendering: true });
  assert.equal(page.sent.length, 0);
  page.listeners.prerenderingchange();
  assert.equal(page.sent.length, 1);
});

test('countPageView counts a page change inside an app as same site', () => {
  const { sent, window } = runScript({ referrer: 'https://news.example.org/' });
  window.countPageView();
  assert.deepEqual(sent.map((s) => JSON.parse(s.body).referrer), ['news.example.org', 'www.example.com']);
});
