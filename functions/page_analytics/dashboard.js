'use strict';
// The dashboard: one page, no libraries, nothing loaded from elsewhere.
const crypto = require('node:crypto');

const STYLE = `
:root { color-scheme: light dark; --page: #f6f6f5; --surface: #ffffff; --text: #191919; --muted: #666666; --line: #dddddb; --bar: #257de0; --error: #b3261e; }
@media (prefers-color-scheme: dark) { :root { --page: #101010; --surface: #191919; --text: #efefef; --muted: #9c9c9c; --line: #383836; --bar: #338ced; --error: #ff8a80; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--page); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 16px; }
h1 { font-size: 1.4rem; margin: 8px 0 16px; }
h2 { font-size: 1.05rem; margin: 0 0 8px; }
section, form { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 16px; margin-bottom: 16px; }
label { display: block; font-size: .875rem; color: var(--muted); }
input, select, button { font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--muted); border-radius: 6px; padding: 8px 10px; min-height: 44px; max-width: 100%; }
input { width: 100%; }
button { cursor: pointer; }
:focus-visible { outline: 3px solid var(--bar); outline-offset: 2px; }
#login button { margin-top: 12px; }
.filters { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
.filters select { width: 100%; }
.filters label { flex: 1 1 140px; min-width: 0; }
.big { font-size: 2rem; font-weight: 600; line-height: 1.2; }
.muted { color: var(--muted); font-size: .875rem; }
#error { color: var(--error); font-weight: 600; }
#chart { position: relative; display: flex; align-items: flex-end; height: 180px; border-bottom: 1px solid var(--muted); margin-top: 28px; }
#chart .top { position: absolute; left: 0; right: 0; top: 0; border-top: 1px solid var(--line); }
#chart .top span { position: absolute; bottom: 2px; left: 0; }
#chart .day { position: relative; flex: 1 1 0; min-width: 0; height: 100%; display: flex; align-items: flex-end; justify-content: center; cursor: pointer; }
#chart .day i { width: calc(100% - 2px); max-width: 24px; background: var(--bar); border-radius: 4px 4px 0 0; }
#chart .day:hover, #chart .day.chosen { background: color-mix(in srgb, var(--muted) 18%, transparent); }
.axis { display: flex; justify-content: space-between; }
#tip { min-height: 1.5em; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 24px; align-items: start; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
th, td { text-align: left; padding: 6px 0; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
th { color: var(--muted); font-weight: 500; font-size: .875rem; }
th:last-child, td:last-child { text-align: right; width: 6.5em; padding-left: 12px; font-variant-numeric: tabular-nums; }
summary { cursor: pointer; min-height: 44px; padding: 10px 0; }
`;

const SCRIPT = `
const $ = (id) => document.getElementById(id);
const base = location.pathname.replace(/\\/+$/, '');
let key = ''; // kept in memory only, so a reload asks for it again
let days = [];
let latest = 0;

const number = (n) => n.toLocaleString('en-US');
const said = (n) => n === null ? 'not calculated yet' : number(n) + (n === 1 ? ' view' : ' views');

async function get(path, params) {
  const answer = await fetch(base + path + '?' + new URLSearchParams(params), { headers: { 'x-admin-key': key }, credentials: 'same-origin' });
  const body = await answer.json().catch(() => ({}));
  if (!answer.ok) throw Object.assign(new Error(body.error || 'Error ' + answer.status), { status: answer.status });
  return body;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function fill(tbody, rows, empty) {
  tbody.replaceChildren(...(rows.length ? rows : [[empty, '']]).map(([name, value]) => {
    const row = element('tr');
    row.append(element('td', name), element('td', value));
    return row;
  }));
}

// Runs one load at a time from the reader's point of view: an answer that was overtaken is dropped.
async function load(work) {
  const mine = ++latest;
  $('error').textContent = '';
  document.querySelector('main').setAttribute('aria-busy', 'true');
  try {
    const show = await work();
    if (mine === latest) show();
  } catch (err) {
    if (mine !== latest) return;
    if (err.status === 401) { $('login').hidden = false; $('board').hidden = true; }
    $('error').textContent = err.message;
  } finally {
    if (mine === latest) document.querySelector('main').removeAttribute('aria-busy');
  }
}

const loadDays = () => load(async () => {
  const site = $('site').value;
  const body = await get('/api/days', { site, days: $('range').value });
  const chosen = body.days.some((d) => d.day === $('day').value) ? $('day').value : body.days.at(-1).day;
  const detail = await get('/api/day', { site, day: chosen });
  return () => { days = body.days; showDays(chosen); showDay(detail); };
});

const loadDay = (day) => load(async () => {
  const detail = await get('/api/day', { site: $('site').value, day });
  return () => { $('day').value = day; showDay(detail); };
});

function showDays(chosen) {
  const known = days.filter((d) => d.views !== null);
  const sum = known.reduce((total, d) => total + d.views, 0);
  const max = Math.max(1, ...known.map((d) => d.views));
  $('sum').textContent = number(sum);
  $('missing').textContent = known.length < days.length ? (days.length - known.length) + ' of ' + days.length + ' days not calculated yet' : '';
  $('chart').setAttribute('aria-label', 'Views per day from ' + days[0].day + ' to ' + days.at(-1).day + '. The table below has the same numbers.');
  const top = element('div', undefined, 'top');
  top.append(element('span', number(max), 'muted'));
  $('chart').replaceChildren(top, ...days.map((d) => {
    const cell = element('div', undefined, 'day');
    cell.dataset.day = d.day;
    if (d.views) {
      const bar = element('i');
      bar.style.height = Math.max(1, 100 * d.views / max) + '%';
      cell.append(bar);
    }
    const tell = () => { $('tip').textContent = d.day + ': ' + said(d.views); };
    cell.addEventListener('pointerenter', tell);
    cell.addEventListener('click', () => { tell(); loadDay(d.day); });
    return cell;
  }));
  $('tip').textContent = 'Choose a day to see its pages and referrers.';
  $('first').textContent = days[0].day;
  $('last').textContent = days.at(-1).day;
  $('day').replaceChildren(...days.toReversed().map((d) => {
    const option = element('option', d.day);
    option.value = d.day;
    return option;
  }));
  $('day').value = chosen;
  fill($('table'), days.toReversed().map((d) => [d.day, d.views === null ? 'not calculated yet' : number(d.views)]), '');
}

function showDay(detail) {
  $('dayTitle').textContent = detail.day + ': ' + said(detail.views);
  $('calculated').textContent = detail.calculated_at ? 'Calculated ' + detail.calculated_at.slice(0, 16).replace('T', ' ') + ' UTC' : '';
  for (const kind of ['pages', 'referrers']) fill($(kind), detail[kind].map((r) => [r.name, number(r.views)]), 'Nothing yet');
  for (const cell of document.querySelectorAll('#chart .day')) cell.classList.toggle('chosen', cell.dataset.day === detail.day);
}

$('login').addEventListener('submit', (event) => {
  event.preventDefault();
  key = $('key').value.trim();
  load(async () => {
    const { sites } = await get('/api/sites', {});
    return () => {
      $('key').value = '';
      $('site').replaceChildren(...sites.map((site) => element('option', site)));
      $('login').hidden = true;
      $('board').hidden = false;
      loadDays();
    };
  });
});
$('site').addEventListener('change', loadDays);
$('range').addEventListener('change', loadDays);
$('day').addEventListener('change', () => loadDay($('day').value));
`;

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Page views</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>Page views</h1>
<p id="error" role="alert"></p>
<form id="login">
  <label for="key">Admin key</label>
  <input id="key" type="password" autocomplete="off" required>
  <button>Open</button>
</form>
<div id="board" hidden>
  <div class="filters">
    <label>Site <select id="site"></select></label>
    <label>Period <select id="range"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option></select></label>
  </div>
  <section aria-labelledby="total">
    <h2 id="total">Views per day (UTC)</h2>
    <div class="big" id="sum"></div>
    <div class="muted" id="missing"></div>
    <div id="chart" role="img"></div>
    <div class="axis muted"><span id="first"></span><span id="last"></span></div>
    <div id="tip" class="muted">Choose a day to see its pages and referrers.</div>
    <details><summary>Show as a table</summary>
      <table><thead><tr><th scope="col">Day</th><th scope="col">Views</th></tr></thead><tbody id="table"></tbody></table>
    </details>
  </section>
  <section aria-labelledby="dayTitle">
    <div class="filters"><label>Day <select id="day"></select></label></div>
    <h2 id="dayTitle" aria-live="polite"></h2>
    <p class="muted" id="calculated"></p>
    <div class="columns">
      <table><thead><tr><th scope="col">Page</th><th scope="col">Views</th></tr></thead><tbody id="pages"></tbody></table>
      <table><thead><tr><th scope="col">Referrer</th><th scope="col">Views</th></tr></thead><tbody id="referrers"></tbody></table>
    </div>
  </section>
</div>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;

const hash = (text) => `'sha256-${crypto.createHash('sha256').update(text).digest('base64')}'`;
// Bar heights are set through element.style, which this policy allows. Style attributes in HTML would be refused.
const PAGE_CSP = `default-src 'none'; style-src ${hash(STYLE)}; script-src ${hash(SCRIPT)}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

module.exports = { PAGE, PAGE_CSP };
