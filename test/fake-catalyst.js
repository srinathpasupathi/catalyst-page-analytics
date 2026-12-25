'use strict';
// A small stand-in for the Catalyst REST API, so the tests run the real @zcatalyst packages
// over real HTTP. It copies the behaviour this repo relies on: rows wrapped by table name,
// ints as strings, unique columns, the 300 row limit and row ids that are not in order of arrival.
// It is not Catalyst. A pass here says nothing about the live service.
const http = require('node:http');

function tokenize(query) {
  const tokens = query.match(/'(?:''|[^'])*'|[A-Za-z_]\w*|\d+|<=|>=|!=|[=<>,+()*]|\S/g) || [];
  let i = 0;
  const peek = () => (tokens[i] || '').toUpperCase();
  return {
    next: () => tokens[i++],
    is: (word) => peek() === word && (i++, true),
    expect(word) { if (peek() !== word) throw new Error(`expected ${word}, got ${tokens[i]}`); i++; },
    done: () => i >= tokens.length,
  };
}

function literal(token) {
  if (/^'/.test(token)) return token.slice(1, -1).replaceAll("''", "'");
  if (/^\d+$/.test(token)) return Number(token);
  if (/^(true|false)$/i.test(token)) return token.toLowerCase() === 'true';
  throw new Error(`not a value: ${token}`);
}

// In ZCQL, = ignores upper and lower case. A unique column does not, see #insert.
const fold = (value) => (typeof value === 'string' ? value.toLowerCase() : value);
const COMPARE = {
  '=': (a, b) => fold(a) === fold(b), '!=': (a, b) => fold(a) !== fold(b),
  '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
};

class FakeCatalyst {
  // tables: { Name: { unique: ['column'], columns: { column: 'int' or the maximum length } } }
  constructor(tables) {
    this.tables = Object.fromEntries(Object.entries(tables).map(([n, t]) => [n, { ...t, rows: [] }]));
    this.requests = [];
    this.nextRowId = 0;
    // Set to (request) => action. Actions: 'lose-answer' (do it, then cut the connection),
    // 'refuse' (500), or a promise to wait for before doing the work.
    this.intercept = () => {};
  }

  async start() {
    this.server = http.createServer((req, res) => this.#handle(req, res));
    await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    process.env.X_ZOHO_CATALYST_CONSOLE_URL = `http://127.0.0.1:${this.server.address().port}`;
  }

  async stop() {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  // What the Catalyst gateway adds to a request before your function sees it.
  static headers = {
    'x-zc-projectid': '1', 'x-zc-project-key': 'test', 'x-zc-environment': 'Development',
    'x-zc-admin-cred-type': 'token', 'x-zc-admin-cred-token': 'fake-admin-token', 'x-zc-user-type': 'admin',
  };

  async #handle(req, res) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const url = new URL(req.url, 'http://x');
    const request = {
      method: req.method,
      path: url.pathname.replace('/baas/v1/project/1', ''),
      query: url.searchParams,
      auth: req.headers.authorization,
      body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : null,
    };
    this.requests.push(request);
    const action = await this.intercept(request);
    let status = 200;
    let data;
    try {
      if (action === 'refuse') throw { status: 500, code: 'INTERNAL_SERVER_ERROR' };
      if (request.auth !== 'Zoho-oauthtoken fake-admin-token') throw { status: 401, code: 'INVALID_TOKEN' };
      data = await this.#run(request);
    } catch (err) {
      status = err.status || 400;
      data = { error_code: err.code || 'ZCQL QUERY ERROR', message: err.message || 'refused' };
    }
    if (action === 'lose-answer') return req.socket.destroy();
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: status === 200 ? 'success' : 'failure', data }));
  }

  async #run({ method, path, query, body }) {
    if (path === '/query') return this.#zcql(body.query);
    const table = /^\/table\/(\w+)\/row$/.exec(path);
    if (table && method === 'POST') return body.map((row) => this.#insert(table[1], row));
    if (table && method === 'DELETE') {
      const ids = query.get('ids').split(',');
      const t = this.tables[table[1]];
      if (!t.rows.some((r) => ids.includes(r.ROWID))) throw { status: 404, code: 'INVALID_ID' };
      t.rows = t.rows.filter((r) => !ids.includes(r.ROWID));
      return ids;
    }
    throw { status: 404, code: 'INVALID_URL' };
  }

  #insert(name, input) {
    const t = this.tables[name];
    if (Object.keys(input).sort().join() !== Object.keys(t.columns).sort().join()) throw { code: 'INVALID_COLUMN' };
    for (const [column, size] of Object.entries(t.columns)) {
      const ok = size === 'int' ? Number.isSafeInteger(input[column]) : typeof input[column] === 'string' && input[column].length <= size;
      if (!ok) throw { code: 'INVALID_INPUT', message: `${name}.${column}` };
    }
    for (const c of t.unique) {
      if (t.rows.some((r) => r[c] === input[c])) throw { status: 409, code: 'DUPLICATE_VALUE' };
    }
    // Unique, but jumps back and forth: 1001, 2, 1003, 4, ...
    const n = ++this.nextRowId;
    const row = { ROWID: String(n % 2 ? n + 1000 : n), ...input };
    t.rows.push(row);
    return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v === null ? null : String(v)]));
  }

  async #zcql(query) {
    const q = tokenize(query);
    const verb = q.next().toUpperCase();
    const wrap = (name, rows, columns) => rows.map((row) => ({
      [name]: Object.fromEntries(columns.map((c) => [c, typeof row[c] === 'number' ? String(row[c]) : row[c] ?? null])),
    }));
    if (verb === 'SELECT') {
      const columns = [];
      const counting = q.is('COUNT');
      if (counting) for (const word of ['(', 'ROWID', ')']) q.expect(word);
      else do columns.push(q.next()); while (q.is(','));
      q.expect('FROM');
      const name = q.next();
      const t = this.#table(name, columns);
      let rows = t.rows.filter(this.#where(q, t));
      if (counting) return [{ [name]: { 'COUNT(ROWID)': String(rows.length) } }];
      if (q.is('ORDER')) {
        q.expect('BY');
        const by = q.next();
        const sign = q.is('DESC') ? -1 : (q.is('ASC'), 1);
        const value = (r) => (by === 'ROWID' ? Number(r.ROWID) : r[by]);
        rows = rows.toSorted((a, b) => sign * (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0));
      }
      let offset = 0;
      let count = 300;
      if (q.is('LIMIT')) {
        count = Number(q.next());
        // The first number is a position that starts at 1. 0 means the same as 1.
        if (q.is(',')) [offset, count] = [Math.max(0, count - 1), Number(q.next())];
        if (count > 300) throw { message: 'ZCQL CANNOT HAVE MORE THAN 300 ROWS in LIMIT' };
      }
      if (!q.done()) throw new Error(`left over: ${q.next()}`);
      return wrap(name, rows.slice(offset, offset + count), columns);
    }
    throw new Error(`not supported: ${verb}`);
  }

  #table(name, columns) {
    const t = this.tables[name];
    if (!t) throw { status: 404, code: 'INVALID_NAME', message: name };
    const unknown = columns.find((c) => c !== 'ROWID' && !(c in t.columns));
    if (unknown) throw new Error(`unknown column ${unknown}`);
    return t;
  }

  #where(q, t) {
    if (!q.is('WHERE')) return () => true;
    const conditions = [];
    do {
      const column = q.next();
      if (column !== 'ROWID' && !(column in t.columns)) throw new Error(`unknown column ${column}`);
      const compare = COMPARE[q.next()];
      const value = literal(q.next());
      const isInt = column === 'ROWID' || t.columns[column] === 'int';
      if (isInt !== (typeof value === 'number')) throw new Error(`wrong type for ${column}`);
      conditions.push((row) => compare(isInt ? Number(row[column]) : row[column], value));
    } while (q.is('AND'));
    if (conditions.length > 5) throw new Error('more than 5 conditions');
    return (row) => conditions.every((c) => c(row));
  }
}

module.exports = { FakeCatalyst };
