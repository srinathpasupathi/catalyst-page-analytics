'use strict';
// Reads the daily totals for the dashboard. No SDK calls.

const DAY_MS = 86_400_000;
const toIso = (day) => String(day).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
const toDay = (ms) => Number(new Date(ms).toISOString().slice(0, 10).replaceAll('-', ''));

// The job writes new totals beside the old ones, publishes them, then deletes the old ones.
// So read the published calculation, then the totals, then check that it is still the published one.
async function steady(readRuns, readRows) {
  let runs = await readRuns();
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await readRows(runs);
    const again = await readRuns();
    const same = runs.size === again.size && [...runs].every(([day, run]) => again.get(day)?.id === run.id);
    if (same) return result;
    runs = again;
  }
  throw new Error('totals changed while reading');
}

// views is null when a day was not calculated yet. That is not the same as no views.
function readDays(store, site, count, now) {
  const [from, to] = [toDay(now - (count - 1) * DAY_MS), toDay(now)];
  return steady(() => store.latestRuns(from, to), async (runs) => {
    const views = await store.siteViews(site, from, to);
    return Array.from({ length: count }, (_, i) => {
      const day = toDay(now - (count - 1 - i) * DAY_MS);
      const run = runs.get(day);
      return {
        day: toIso(day),
        views: run ? views.get(run.id) ?? 0 : null,
        calculated_at: run ? new Date(run.finishedAt).toISOString() : null,
      };
    });
  });
}

function readDay(store, site, day) {
  return steady(() => store.latestRuns(day, day), async (runs) => {
    const run = runs.get(day);
    if (!run) return { day: toIso(day), views: null, calculated_at: null, pages: [], referrers: [] };
    const [total, pages, referrers] = await Promise.all(['site', 'page', 'referrer'].map((kind) => store.items(run.id, site, kind)));
    return { day: toIso(day), views: total[0]?.views ?? 0, calculated_at: new Date(run.finishedAt).toISOString(), pages, referrers };
  });
}

module.exports = { readDays, readDay };
