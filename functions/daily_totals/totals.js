'use strict';
// Builds the totals of one day from the stored page views. No SDK calls.
const crypto = require('node:crypto');

const KEEP_NAMES = 200; // pages and referrers per site and day. The rest is added up as "(other)".
const OTHER = '(other)';

// Counts views without keeping them. Names are compared here and not in ZCQL, whose = ignores upper
// and lower case: /About and /about are two pages.
// Call add() for each view, then rows().
function counter() {
  const sites = new Map();
  let views = 0;
  const plusOne = (map, name) => map.set(name, (map.get(name) || 0) + 1);

  function top(map) {
    const sorted = [...map].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const rest = sorted.slice(KEEP_NAMES).reduce((sum, [, n]) => sum + n, 0);
    return rest ? [...sorted.slice(0, KEEP_NAMES), [OTHER, rest]] : sorted;
  }

  return {
    add(view) {
      if (!sites.has(view.site)) sites.set(view.site, { page: new Map(), referrer: new Map(), views: 0 });
      const site = sites.get(view.site);
      plusOne(site.page, view.path);
      plusOne(site.referrer, view.referrer);
      site.views++;
      views++;
    },
    views: () => views,
    rows: () => [...sites].flatMap(([site, { page, referrer, views: total }]) => [
      { site, kind: 'site', name: site, views: total },
      ...top(page).map(([name, n]) => ({ site, kind: 'page', name, views: n })),
      ...top(referrer).map(([name, n]) => ({ site, kind: 'referrer', name, views: n })),
    ]),
  };
}

// Returns 'unchanged' or the number of views that were counted.
//
// New totals are written beside the old ones. They count from the moment their row is in DailyRuns,
// so the dashboard never sees half a day. The number in that row is chosen before the views are read,
// and it is unique: if another run published in the meantime, this one starts again.
async function calculateDay(store, day, { force = false, allowFewer = false, now = Date.now, checkTime = () => {} } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    checkTime();
    const latest = await store.latestRun(day);
    // Views are only ever added, so the same number of views means the same views.
    if (!force && latest && latest.views === await store.countViews(day)) return 'unchanged';

    const totals = counter();
    await store.eachView(day, (view) => totals.add(view), checkTime);
    if (latest && totals.views() < latest.views && !allowFewer) {
      throw new Error(`${day} has ${totals.views()} stored views, but its totals were made from ${latest.views}. ` +
        'Views were deleted, so the totals are kept. Use allow_fewer=yes if that is what you want');
    }
    const run = { day, no: (latest?.no || 0) + 1, id: crypto.randomBytes(16).toString('hex'), views: totals.views() };
    await store.saveTotals(run, totals.rows(), checkTime);
    const published = await store.publish(run, now());
    if (published) {
      await store.deleteReplaced(run);
      return run.views;
    }
  }
  throw new Error(`other runs kept publishing ${day} first`);
}

module.exports = { counter, calculateDay, KEEP_NAMES };
