'use strict';
// Decides what is counted and what is stored about it. No SDK calls.
const crypto = require('node:crypto');

const MAX_PATH = 200;
const NONE = '(none)'; // opened directly, or the browser did not say
const SAME_SITE = '(same site)';

// Honest bots name themselves, and tools for scripts send their own name or nothing.
// Bots that pretend to be a browser get through. Cubot is a phone.
const BOTS = /(?<!cu)bot\b|bot[/;_-]|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|monitor|uptime|pingdom|scrap|phantomjs|puppeteer|playwright|selenium|curl|wget|python|java\/|go-http|axios|node|okhttp|libwww|httpclient/i;

function isBot(userAgent) {
  return typeof userAgent !== 'string' || userAgent.trim() === '' || BOTS.test(userAgent);
}

// "https://www.example.com,https://example.com" becomes a Map from origin to host.
function parseSites(text) {
  const sites = new Map();
  for (const part of String(text || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const url = URL.canParse(part) ? new URL(part) : null;
    if (!url || !/^https?:$/.test(url.protocol) || part !== url.origin || !/^[a-z0-9.:-]{1,100}$/.test(url.host)) {
      throw new Error('ALLOWED_SITES must be a list like https://www.example.com,https://example.com');
    }
    sites.set(url.origin, url.host);
  }
  if (!sites.size) throw new Error('ALLOWED_SITES is empty');
  return sites;
}

function cleanPath(input, origin) {
  if (typeof input !== 'string' || !input.startsWith('/') || !URL.canParse(origin + input)) return null;
  // pathname has no query string and no fragment, and everything unusual in it is percent-encoded.
  return new URL(origin + input).pathname
    .split('/')
    .map((part) => (/@|%40/i.test(part) ? ':email' : part))
    .join('/')
    .slice(0, MAX_PATH);
}

function cleanReferrer(input, host) {
  const name = String(input ?? '').toLowerCase();
  if (!name) return NONE;
  if (name === host.replace(/:\d+$/, '')) return SAME_SITE;
  // A name with a dot that is not an IP address. Everything else is not worth keeping.
  if (name.length > 100 || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(name)) return NONE;
  return name;
}

// The complete row that is stored for one page view, or null if the body makes no sense.
function toRow(body, origin, host, now) {
  if (body === null || typeof body !== 'object') return null;
  const path = cleanPath(body.path, origin);
  if (path === null) return null;
  return {
    // Random for each view, not for each visitor. It stops the SDK from storing one view twice.
    event_key: crypto.randomUUID(),
    view_day: Number(new Date(now).toISOString().slice(0, 10).replaceAll('-', '')),
    site_host: host,
    page_path: path,
    referrer_host: cleanReferrer(body.referrer, host),
  };
}

module.exports = { isBot, parseSites, toRow };
