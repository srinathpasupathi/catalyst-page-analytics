'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startService, gate, today, iso } = require('./helpers');
const { counter, KEEP_NAMES } = require('../functions/daily_totals/totals');

const DAY = 20261201;
const again = { from: iso(DAY), to: iso(DAY) };

async function start(t) {
  const service = await startService();
  t.after(service.stop);
  t.mock.method(console, 'log', () => {});
  const errors = t.mock.method(console, 'error', () => {});
  service.errorText = () => errors.mock.calls.map((c) => c.arguments.join(' ')).join('\n');
  service.day = async (day = DAY) => (await service.admin(`/api/day?site=www.example.com&day=${iso(day)}`)).body;
  return service;
}

test('from page view to dashboard', async (t) => {
  const { collect, runJob, day, admin } = await start(t);
  for (const [path, referrer] of [['/', 'news.example.org'], ['/', ''], ['/about', 'www.example.com']]) await collect({ path, referrer });
  await collect({ path: '/' }, { origin: 'http://localhost:8080' });
  assert.equal(await runJob(), 'success');
  const result = await day(today());
  assert.equal(result.views, 3);
  assert.deepEqual(result.pages, [{ name: '/', views: 2 }, { name: '/about', views: 1 }]);
  assert.deepEqual(new Set(result.referrers.map((r) => r.name)), new Set(['news.example.org', '(none)', '(same site)']));
  const { days } = (await admin('/api/days?site=www.example.com&days=7')).body;
  assert.deepEqual(days.map((d) => d.views), [null, null, null, null, 0, 0, 3]); // null: not calculated, 0: no views
  assert.equal(days.at(-1).day, iso(today()));
});

test('/About and /about are two pages, from the view to the dashboard', async (t) => {
  const { collect, runJob, day } = await start(t);
  for (const path of ['/About', '/about', '/about']) await collect({ path });
  await runJob();
  assert.deepEqual((await day(today())).pages, [{ name: '/about', views: 2 }, { name: '/About', views: 1 }]);
});

test('all views of a big day are counted, although row ids are not in order', async (t) => {
  const { addViews, runJob, day } = await start(t);
  addViews(DAY, 450);
  addViews(DAY, 301, { page_path: '/b' });
  addViews(DAY + 1, 5);
  assert.equal(await runJob(again), 'success');
  const result = await day();
  assert.equal(result.views, 751);
  assert.deepEqual(result.pages, [{ name: '/', views: 450 }, { name: '/b', views: 301 }]);
});

test('calculating again gives the same totals and leaves nothing behind', async (t) => {
  const { addViews, runJob, day, catalyst } = await start(t);
  addViews(DAY, 7);
  for (let i = 0; i < 3; i++) assert.equal(await runJob(again), 'success');
  assert.equal((await day()).views, 7);
  assert.equal(catalyst.tables.DailyRuns.rows.length, 1);
  assert.equal(catalyst.tables.DailyTotals.rows.length, 3); // site, one page, one referrer
});

test('lost or damaged totals can be made again from the views', async (t) => {
  const { addViews, runJob, day, catalyst } = await start(t);
  addViews(DAY, 7);
  await runJob(again);
  for (const row of catalyst.tables.DailyTotals.rows) row.view_count = 99;
  await runJob(again);
  assert.equal((await day()).views, 7);
  catalyst.tables.DailyTotals.rows.length = 0;
  catalyst.tables.DailyRuns.rows.length = 0;
  await runJob(again);
  assert.equal((await day()).views, 7);
});

test('without parameters a day with no new views is skipped, and a new view is picked up', async (t) => {
  const { addViews, runJob, day, catalyst } = await start(t);
  addViews(today(), 2);
  await runJob();
  catalyst.requests.length = 0;
  await runJob();
  assert.ok(catalyst.requests.every((r) => r.path === '/query')); // no writes
  addViews(today(), 1);
  await runJob();
  assert.equal((await day(today())).views, 3);
});

test('overlapping runs: totals are never doubled or mixed', async (t) => {
  const { addViews, runJob, day, catalyst } = await start(t);
  addViews(DAY, 20);
  for (let round = 0; round < 5; round++) {
    // All three runs have chosen their number before the first one publishes.
    catalyst.intercept = gate(3, (r) => r.path === '/table/DailyRuns/row' && r.method === 'POST');
    assert.deepEqual(await Promise.all([runJob(again), runJob(again), runJob(again)]), ['success', 'success', 'success']);
    const result = await day();
    assert.equal(result.views, 20);
    assert.deepEqual(result.pages, [{ name: '/', views: 20 }]);
  }
});

test('a run does not delete the totals that a newer run is writing', async (t) => {
  const { addViews, runJob, day, catalyst } = await start(t);
  addViews(DAY, 4);
  await runJob(again);
  const [firstStopped, firstMayGo, secondStopped, secondMayGo] = Array.from({ length: 4 }, () => Promise.withResolvers());
  let phase = 1;
  catalyst.intercept = (r) => {
    // The first run has published and is about to clean up.
    if (phase === 1 && r.path === '/query' && /SELECT ROWID, calc_id FROM DailyRuns/.test(r.body.query)) {
      phase = 2;
      firstStopped.resolve();
      return firstMayGo.promise;
    }
    // The second run has written its totals and is about to publish.
    if (phase === 2 && r.path === '/table/DailyRuns/row' && r.method === 'POST') {
      phase = 3;
      secondStopped.resolve();
      return secondMayGo.promise;
    }
    return undefined;
  };
  const first = runJob(again);
  await firstStopped.promise;
  const second = runJob(again);
  await secondStopped.promise;
  firstMayGo.resolve();
  assert.equal(await first, 'success');
  secondMayGo.resolve();
  assert.equal(await second, 'success');
  assert.equal((await day()).views, 4);
  assert.equal(catalyst.tables.DailyTotals.rows.length, 3);
});

test('a crash before publishing keeps the old totals, and the next run cleans up', async (t) => {
  const { addViews, runJob, day, catalyst } = await start(t);
  addViews(DAY, 4);
  await runJob(again);
  addViews(DAY, 1);
  catalyst.intercept = (r) => (r.path === '/table/DailyRuns/row' && r.method === 'POST' ? 'refuse' : undefined);
  assert.equal(await runJob(again), 'failure');
  assert.equal((await day()).views, 4);
  assert.equal(catalyst.tables.DailyTotals.rows.length, 6);
  catalyst.intercept = () => {};
  assert.equal(await runJob(again), 'success');
  assert.equal((await day()).views, 5);
  assert.equal(catalyst.tables.DailyTotals.rows.length, 3);
});

for (const [method, table] of [['POST', 'DailyTotals'], ['POST', 'DailyRuns'], ['DELETE', 'DailyTotals'], ['DELETE', 'DailyRuns']]) {
  test(`a lost answer to ${method} ${table} does not double or lose anything`, async (t) => {
    const { addViews, runJob, day, catalyst } = await start(t);
    addViews(DAY, 4);
    await runJob(again);
    let hits = 0;
    catalyst.intercept = (r) => (r.method === method && r.path === `/table/${table}/row` && hits++ === 0 ? 'lose-answer' : undefined);
    assert.equal(await runJob(again), 'success');
    assert.ok(hits > 1); // the SDK did send it again
    assert.equal((await day()).views, 4);
    assert.equal(catalyst.tables.DailyTotals.rows.length, 3);
    assert.deepEqual(catalyst.tables.DailyRuns.rows.map((row) => row.calc_no), [2]); // its own row was recognised
  });
}

test('totals that were not saved completely are not published', async (t) => {
  const { addViews, runJob, day, catalyst, errorText } = await start(t);
  addViews(DAY, 4);
  await runJob(again);
  addViews(DAY, 1);
  catalyst.intercept = (r) => { if (r.path === '/table/DailyTotals/row' && r.method === 'POST') r.body.pop(); };
  assert.equal(await runJob(again), 'failure');
  assert.match(errorText(), /only 2 of 3 totals/);
  assert.equal((await day()).views, 4);
});

test('deleted views do not silently shrink the totals', async (t) => {
  const { addViews, runJob, day, catalyst, errorText } = await start(t);
  addViews(DAY, 6);
  await runJob(again);
  catalyst.tables.PageViews.rows.splice(0, 5);
  assert.equal(await runJob(again), 'failure');
  assert.match(errorText(), /Views were deleted/);
  assert.equal((await day()).views, 6);
  assert.equal(await runJob({ ...again, allow_fewer: 'yes' }), 'success');
  assert.equal((await day()).views, 1);
});

test('a job that runs out of time says where to go on', async (t) => {
  const { addViews, runJob, errorText } = await start(t);
  addViews(DAY, 2);
  assert.equal(await runJob(again, () => 59_000), 'failure');
  assert.match(errorText(), /from=2026-12-01/);
  assert.equal(await runJob(again, () => undefined), 'failure'); // unknown time is not endless time
});

test('job parameters are checked', async (t) => {
  const { runJob, catalyst } = await start(t);
  for (const params of [{ from: '2026-02-30' }, { from: '1.12.2026' }, { to: '2026-12-01' }, { from: '2026-12-02', to: '2026-12-01' }, { from: '2020-01-01' }, { from: '2999-01-01' }]) {
    assert.equal(await runJob(params), 'failure', JSON.stringify(params));
  }
  assert.equal(catalyst.requests.length, 0);
});

test('rare pages are added up, so the parts still match the total', () => {
  const totals = counter();
  for (let i = 0; i < KEEP_NAMES + 50; i++) totals.add({ site: 's', path: `/${i}`, referrer: '(none)' });
  totals.add({ site: 's', path: '/7', referrer: '(none)' });
  const pages = totals.rows().filter((r) => r.kind === 'page');
  assert.equal(pages.length, KEEP_NAMES + 1);
  assert.deepEqual([pages[0].name, pages[0].views], ['/7', 2]);
  assert.deepEqual([pages.at(-1).name, pages.at(-1).views], ['(other)', 50]);
  assert.equal(pages.reduce((sum, p) => sum + p.views, 0), KEEP_NAMES + 51);
});

test('the dashboard reads again when totals are replaced while it reads', async (t) => {
  const { addViews, runJob, day, catalyst } = await start(t);
  addViews(DAY, 4);
  await runJob(again);
  addViews(DAY, 1);
  let replaced = false;
  catalyst.intercept = async (r) => {
    if (!replaced && r.path === '/query' && r.body.query.startsWith('SELECT item_name')) {
      replaced = true;
      await runJob(again); // deletes the totals that the dashboard is about to read
    }
  };
  const result = await day();
  assert.equal(result.views, 5);
  assert.deepEqual(result.pages, [{ name: '/', views: 5 }]);
});

test('the dashboard needs the admin key', async (t) => {
  const { call, catalyst } = await start(t);
  const addresses = ['/api/sites', '/api/days?site=www.example.com', '/api/day?site=www.example.com&day=2026-12-01'];
  for (const address of addresses) {
    for (const headers of [{}, { 'x-admin-key': 'wrong' }, { 'x-admin-key': process.env.ADMIN_KEY_HASH }]) {
      assert.equal((await call('GET', address, { headers })).status, 401, address);
    }
  }
  for (const value of ['', 'replace-with-sha256-of-the-admin-key']) {
    process.env.ADMIN_KEY_HASH = value;
    assert.equal((await call('GET', '/api/sites', { headers: { 'x-admin-key': value } })).status, 503);
  }
  assert.equal(catalyst.requests.length, 0);
});

test('bad dashboard questions never reach Data Store', async (t) => {
  const { admin, call, catalyst } = await start(t);
  for (const address of [
    "/api/days?site=x'%20OR%201=1", '/api/days', '/api/days?site=www.example.com&days=0', '/api/days?site=www.example.com&days=91',
    '/api/day?site=www.example.com&day=20261201', "/api/day?site=www.example.com&day=2026-12-01'",
  ]) assert.equal((await admin(address)).status, 400, address);
  assert.equal((await admin('/api/other?site=www.example.com')).status, 404);
  assert.equal((await call('GET', '/nothing')).status, 404);
  assert.equal((await call('POST', '/')).status, 405);
  assert.equal(catalyst.requests.length, 0);
});

test('the page is locked down and sets no cookie', async (t) => {
  const { call } = await start(t);
  const page = await call('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*script-src 'sha256-/);
  assert.equal(page.headers.get('set-cookie'), null);
  assert.doesNotMatch(page.text, /https?:\/\//); // nothing from elsewhere
  assert.doesNotMatch(page.text, /localStorage|sessionStorage|document\.cookie|innerHTML/);
});

test('every call uses the admin scope', async (t) => {
  const { collect, runJob, day, catalyst } = await start(t);
  await collect({ path: '/' });
  await runJob();
  await day();
  assert.deepEqual([...new Set(catalyst.requests.map((r) => r.auth))], ['Zoho-oauthtoken fake-admin-token']);
});
