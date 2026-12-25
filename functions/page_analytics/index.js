'use strict';
const crypto = require('node:crypto');
const { isBot, parseSites, toRow } = require('./view');
const { readDays, readDay } = require('./report');
const { openStore } = require('./store');
const { PAGE, PAGE_CSP } = require('./dashboard');

const MAX_BODY_BYTES = 2048;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '');
    if (path === '/collect') return await collect(req, res);
    if (req.method !== 'GET') throw new HttpError(405, 'Use GET');
    if (path === '') return reply(res, 200, PAGE, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PAGE_CSP });
    if (path.startsWith('/api/')) return await api(req, res, path, url.searchParams);
    throw new HttpError(404, 'No such address');
  } catch (err) {
    if (err instanceof HttpError) return reply(res, err.status, { error: err.message });
    // These two fields only: an SDK error can carry request headers, with tokens in them.
    console.error(`page_analytics failed: ${err?.code || ''} ${err?.message || 'no message'}`);
    return reply(res, 503, { error: 'Not available right now' });
  }
};

async function collect(req, res) {
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST');
  const origin = req.headers.origin;
  const host = parseSites(process.env.ALLOWED_SITES).get(origin);
  if (!host) throw new HttpError(403, 'This site is not in ALLOWED_SITES');
  const body = await readJson(req);
  // The user agent is looked at here and never stored. The IP address is not read at all.
  if (isBot(req.headers['user-agent'])) return reply(res, 204);
  const row = toRow(body, origin, host, Date.now());
  if (!row) throw new HttpError(400, 'Send JSON with a path');
  await (await openStore(req)).saveView(row);
  return reply(res, 204);
}

async function api(req, res, path, params) {
  requireAdmin(req.headers['x-admin-key']);
  const sites = [...new Set(parseSites(process.env.ALLOWED_SITES).values())];
  if (path === '/api/sites') return reply(res, 200, { sites });

  const site = params.get('site');
  if (!sites.includes(site)) throw new HttpError(400, 'Unknown site');
  if (path === '/api/days') {
    const count = params.get('days') || '30';
    if (!/^\d{1,2}$/.test(count) || Number(count) < 1 || Number(count) > 90) throw new HttpError(400, 'days must be 1 to 90');
    return reply(res, 200, { site, time_zone: 'UTC', days: await readDays(await openStore(req), site, Number(count), Date.now()) });
  }
  if (path === '/api/day') {
    const day = params.get('day') || '';
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new HttpError(400, 'day must look like 2026-12-24');
    return reply(res, 200, { site, time_zone: 'UTC', ...await readDay(await openStore(req), site, Number(day.replaceAll('-', ''))) });
  }
  throw new HttpError(404, 'No such address');
}

function requireAdmin(given) {
  const expected = process.env.ADMIN_KEY_HASH || '';
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('ADMIN_KEY_HASH is not a SHA-256 hash, so the dashboard is closed');
  const hash = crypto.createHash('sha256').update(String(given ?? '')).digest();
  if (!given || !crypto.timingSafeEqual(hash, Buffer.from(expected, 'hex'))) throw new HttpError(401, 'Wrong or missing admin key');
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk); // read to the end, but do not keep it
  }
  if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Body is too large');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Body is not valid JSON');
  }
}

function reply(res, status, body, headers = {}) {
  res.writeHead(status, {
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers,
  });
  res.end(typeof body === 'object' ? JSON.stringify(body) : body);
}
