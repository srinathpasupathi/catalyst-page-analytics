'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { FakeCatalyst } = require('./fake-catalyst');

const ADMIN = 'admin-key-for-tests';
const SITE = 'https://www.example.com';
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

const TABLES = {
  PageViews: { unique: ['event_key'], columns: { event_key: 36, view_day: 'int', site_host: 100, page_path: 200, referrer_host: 100 } },
  DailyTotals: {
    unique: ['total_key'],
    columns: { total_key: 50, calc_id: 32, calc_no: 'int', view_day: 'int', site_host: 100, total_kind: 10, item_name: 200, view_count: 'int' },
  },
  DailyRuns: { unique: ['run_key'], columns: { run_key: 30, view_day: 'int', calc_no: 'int', calc_id: 32, view_count: 'int', finished_at: 'int' } },
};

// Starts the fake Catalyst and the real function behind a real HTTP server.
async function startService({ port = 0 } = {}) {
  const catalyst = new FakeCatalyst(TABLES);
  await catalyst.start();
  process.env.ALLOWED_SITES = `${SITE},http://localhost:8080`;
  process.env.ADMIN_KEY_HASH = crypto.createHash('sha256').update(ADMIN).digest('hex');
  const handler = require('../functions/page_analytics');
  const server = http.createServer((req, res) => {
    Object.assign(req.headers, FakeCatalyst.headers);
    return handler(req, res);
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  async function call(method, address, { body, headers } = {}) {
    const answer = await fetch(url + address, { method, headers, body });
    const text = await answer.text();
    return { status: answer.status, headers: answer.headers, text, body: text.startsWith('{') ? JSON.parse(text) : null };
  }
  const collect = (body, headers = {}) => call('POST', '/collect', {
    body: typeof body === 'string' ? body : JSON.stringify(body), headers: { origin: SITE, 'user-agent': BROWSER, ...headers },
  });
  const admin = (address) => call('GET', address, { headers: { 'x-admin-key': ADMIN } });

  // Runs the real job function. Returns 'success' or 'failure'.
  async function runJob(params = {}, remaining = () => 899500) {
    const closed = [];
    await require('../functions/daily_totals')(
      { getAllJobParams: () => params },
      {
        catalystHeaders: FakeCatalyst.headers, headers: FakeCatalyst.headers,
        getRemainingExecutionTimeMs: remaining,
        closeWithSuccess: () => closed.push('success'),
        closeWithFailure: () => closed.push('failure'),
      },
    );
    if (closed.length !== 1) throw new Error(`the job was closed ${closed.length} times`);
    return closed[0];
  }

  let added = 0;
  // Puts views straight into the table.
  function addViews(day, count, over = {}) {
    for (let i = 0; i < count; i++) {
      const n = ++added;
      catalyst.tables.PageViews.rows.push({
        ROWID: String(n % 2 ? n + 100_000 : n), event_key: `test-${n}`, view_day: day, site_host: 'www.example.com', page_path: '/', referrer_host: '(none)', ...over,
      });
    }
  }

  async function stop() {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await catalyst.stop();
  }
  return { catalyst, url, call, collect, admin, runJob, addViews, stop };
}

// Runs site/analytics.js the way a browser would and returns what it sent.
function runScript({ href = `${SITE}/`, referrer = '', webdriver = false, prerendering = false, endpoint = 'https://analytics.example/collect', fail = false } = {}) {
  const sent = [];
  const listeners = {};
  const window = {};
  const document = {
    currentScript: { dataset: endpoint ? { endpoint } : {} }, referrer, prerendering,
    addEventListener: (name, run) => { listeners[name] = run; },
  };
  const fetchIt = (address, options) => { sent.push({ address, ...options }); return fail ? Promise.reject(new Error('blocked')) : Promise.resolve(); };
  // Using document.cookie throws here, and localStorage does not exist.
  Object.defineProperty(document, 'cookie', { get() { throw new Error('read a cookie'); }, set() { throw new Error('set a cookie'); } });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../site/analytics.js'), 'utf8'),
    { window, document, navigator: { webdriver }, location: new URL(href), URL, JSON, fetch: fetchIt });
  return { sent, window, listeners };
}

const today = () => Number(new Date().toISOString().slice(0, 10).replaceAll('-', ''));
const iso = (day) => String(day).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');

// Holds requests that match until `count` of them have arrived, then lets them all go.
function gate(count, matches) {
  let arrived = 0;
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return (request) => {
    if (arrived >= count || !matches(request)) return undefined;
    if (++arrived === count) open();
    return opened;
  };
}

module.exports = { startService, runScript, gate, today, iso, ADMIN, SITE, BROWSER };
