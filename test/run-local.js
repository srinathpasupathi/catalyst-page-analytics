'use strict';
// Try everything without Catalyst: npm run dev
// The function runs on port 9000 and an example website on port 8080. Data is kept in memory.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { startService, iso, ADMIN } = require('./helpers');

const page = (title) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title><script defer src="/analytics.js" data-endpoint="http://127.0.0.1:9000/collect"></script>
<h1>${title}</h1><p><a href="/">Home</a> <a href="/pricing?campaign=x">Pricing</a> <a href="/members/ann@example.com">Profile</a></p>`;
const TITLES = { '/': 'Home', '/pricing': 'Pricing', '/members/ann@example.com': 'Profile' };

async function main() {
  const { addViews, runJob } = await startService({ port: 9000 });
  // Made-up views for the last 30 days, so there is something to see.
  for (let ago = 0; ago < 30; ago++) {
    if (ago === 12) continue; // a day that was never calculated
    const day = Number(new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10).replaceAll('-', ''));
    const many = 20 + ((ago * 37) % 60);
    addViews(day, many);
    addViews(day, many >> 1, { page_path: '/pricing', referrer_host: 'news.example.org' });
    addViews(day, many >> 2, { page_path: `/blog/${'a-rather-long-title-'.repeat(4)}end`, referrer_host: '(same site)' });
    await runJob({ from: iso(day), to: iso(day) });
  }
  setInterval(() => runJob(), 10_000);

  http.createServer((req, res) => {
    const script = req.url === '/analytics.js';
    const title = TITLES[req.url.split('?')[0]];
    res.writeHead(script || title ? 200 : 404, { 'Content-Type': script ? 'text/javascript' : 'text/html' });
    res.end(script ? fs.readFileSync(path.join(__dirname, '../site/analytics.js')) : page(title || 'Not found'));
  }).listen(8080, 'localhost');
  console.log(`\nWebsite    http://localhost:8080\nDashboard  http://127.0.0.1:9000\nAdmin key  ${ADMIN}\nNew views show up after at most 10 seconds.\n`);
}

main();
