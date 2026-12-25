'use strict';
// The only file of this function that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const PAGE = 300; // a SELECT returns at most 300 rows and does not say when there are more
const CALL_TIMEOUT_MS = 20_000; // SDK calls have no timeout of their own

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('no answer in time')), CALL_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Every value that goes into a ZCQL string passes through one of these.
function int(value) {
  if (!/^\d{1,19}$/.test(String(value))) throw new Error('expected a whole number');
  return String(value);
}
function text(value, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('unexpected value for a query');
  return `'${value}'`;
}
const HOST = /^[a-z0-9.:-]{1,100}$/;
const ID = /^[0-9a-f]{32}$/;

const toRun = (row) => ({
  day: Number(row.view_day), no: Number(row.calc_no), id: row.calc_id, finishedAt: Number(row.finished_at),
});
const toItem = (row) => ({ name: row.item_name, views: Number(row.view_count) });

async function openStore(req) {
  // Admin scope: visitors of a website are not Catalyst users, and the dashboard has its own key.
  // Always pass the app to the service class, so calls run with the scope you chose.
  const app = await withTimeout(zcAuth.init(req, { scope: 'admin' }));
  const datastore = new Datastore(app);

  async function query(table, zcql) {
    const rows = await withTimeout(datastore.executeZCQLQuery(zcql));
    return (rows || []).map((row) => row[table]);
  }

  async function all(table, columns, where) {
    const found = [];
    for (let last = '0'; ;) {
      const rows = await query(table,
        `SELECT ROWID, ${columns} FROM ${table} WHERE ${where} AND ROWID > ${int(last)} ORDER BY ROWID ASC LIMIT ${PAGE}`);
      found.push(...rows);
      if (rows.length < PAGE) return found;
      last = rows.at(-1).ROWID;
    }
  }

  return {
    async saveView(row) {
      try {
        await withTimeout(datastore.table('PageViews').insertRow(row));
      } catch (err) {
        // event_key is random, so a duplicate is this same view: the SDK sent it again after a lost answer.
        if (err?.code !== 'DUPLICATE_VALUE') throw err;
      }
    },

    // The newest calculation of each day, as a Map from day to run.
    async latestRuns(from, to) {
      const latest = new Map();
      const rows = await all('DailyRuns', 'view_day, calc_no, calc_id, finished_at', `view_day >= ${int(from)} AND view_day <= ${int(to)}`);
      for (const run of rows.map(toRun)) {
        if (!(latest.get(run.day)?.no > run.no)) latest.set(run.day, run);
      }
      return latest;
    },

    // Views per calculation, as a Map from calculation id to views.
    async siteViews(site, from, to) {
      const rows = await all('DailyTotals', 'calc_id, view_count',
        `site_host = ${text(site, HOST)} AND total_kind = 'site' AND view_day >= ${int(from)} AND view_day <= ${int(to)}`);
      return new Map(rows.map((row) => [row.calc_id, Number(row.view_count)]));
    },

    async items(calcId, site, kind) {
      const rows = await query('DailyTotals',
        `SELECT item_name, view_count FROM DailyTotals WHERE calc_id = ${text(calcId, ID)} AND site_host = ${text(site, HOST)} ` +
        `AND total_kind = ${text(kind, /^(site|page|referrer)$/)} ORDER BY view_count DESC LIMIT ${PAGE}`);
      return rows.map(toItem);
    },
  };
}

module.exports = { openStore };
