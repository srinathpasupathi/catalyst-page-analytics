'use strict';
// The only file of this function that talks to Catalyst.
const { Datastore } = require('@zcatalyst/datastore');

const PAGE = 300; // a SELECT returns at most 300 rows and does not say when there are more
const BATCH = 100;
const CALL_TIMEOUT_MS = 30_000; // SDK calls have no timeout of their own

// The SDK rejects with a plain object. Its other fields can hold request headers, so keep these two.
async function call(promise) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('no answer in time')), CALL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([promise, timeout]);
  } catch (err) {
    throw Object.assign(new Error(`Data Store: ${err?.code || ''} ${err?.message || ''}`), { code: err?.code });
  } finally {
    clearTimeout(timer);
  }
}

// Only whole numbers and our own hex ids go into ZCQL here. Paths and hosts are sent as JSON rows.
function int(value) {
  if (!/^\d{1,19}$/.test(String(value))) throw new Error('expected a whole number');
  return String(value);
}
function hex(value) {
  if (!/^[0-9a-f]{32}$/.test(value)) throw new Error('expected an id');
  return `'${value}'`;
}

function createStore(app) {
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);

  const query = async (table, zcql) => ((await call(datastore.executeZCQLQuery(zcql))) || []).map((row) => row[table]);
  const count = async (table, where) => Number((await query(table, `SELECT COUNT(ROWID) FROM ${table} WHERE ${where}`))[0]?.['COUNT(ROWID)'] || 0);

  async function* pages(table, columns, where) {
    for (let last = '0'; ;) {
      const rows = await query(table,
        `SELECT ROWID, ${columns} FROM ${table} WHERE ${where} AND ROWID > ${int(last)} ORDER BY ROWID ASC LIMIT ${PAGE}`);
      yield rows;
      if (rows.length < PAGE) return;
      last = rows.at(-1).ROWID;
    }
  }

  // false if a unique value was already there.
  async function insert(table, rows) {
    try {
      await call(datastore.table(table).insertRows(rows));
      return true;
    } catch (err) {
      if (err.code !== 'DUPLICATE_VALUE') throw err;
      return false;
    }
  }

  async function remove(table, ids) {
    for (let i = 0; i < ids.length; i += BATCH) {
      try {
        await call(datastore.table(table).deleteRows(ids.slice(i, i + BATCH)));
      } catch (err) {
        if (err.code !== 'INVALID_ID') throw err; // another run deleted them first
      }
    }
  }

  return {
    async latestRun(day) {
      const [row] = await query('DailyRuns', `SELECT calc_no, view_count FROM DailyRuns WHERE view_day = ${int(day)} ORDER BY calc_no DESC LIMIT 1`);
      return row ? { no: Number(row.calc_no), views: Number(row.view_count) } : null;
    },

    countViews: (day) => count('PageViews', `view_day = ${int(day)}`),

    // ROWID order is not the order of arrival, so a view that arrives now can be missed.
    // The next run sees that the number of views differs, and counts again.
    async eachView(day, visit, checkTime) {
      for await (const rows of pages('PageViews', 'site_host, page_path, referrer_host', `view_day = ${int(day)}`)) {
        for (const row of rows) visit({ site: row.site_host, path: row.page_path, referrer: row.referrer_host });
        checkTime();
      }
    },

    async saveTotals(run, totals, checkTime) {
      const rows = totals.map((total, i) => ({
        total_key: `${run.id}:${i}`, calc_id: run.id, calc_no: run.no, view_day: run.day,
        site_host: total.site, total_kind: total.kind, item_name: total.name, view_count: total.views,
      }));
      for (let i = 0; i < rows.length; i += BATCH) {
        // The id is random, so a duplicate can only be this batch, sent again by the SDK.
        await insert('DailyTotals', rows.slice(i, i + BATCH));
        checkTime();
      }
      const saved = await count('DailyTotals', `calc_id = ${hex(run.id)}`);
      if (saved !== rows.length) throw new Error(`only ${saved} of ${rows.length} totals were saved`);
    },

    // run_key is unique. This insert, not an UPDATE, decides whose totals count.
    async publish(run, at) {
      const key = `${run.day}:${run.no}`;
      if (await insert('DailyRuns', [{
        run_key: key, view_day: run.day, calc_no: run.no, calc_id: run.id, view_count: run.views, finished_at: at,
      }])) return true;
      // The SDK can send an insert twice after a lost answer. Then the duplicate is our own row.
      const [row] = await query('DailyRuns', `SELECT calc_id FROM DailyRuns WHERE view_day = ${int(run.day)} AND calc_no = ${int(run.no)} LIMIT 1`);
      return row?.calc_id === run.id;
    },

    // Only up to our own number: a run with a higher number may be writing its totals right now.
    async deleteReplaced(run) {
      const where = `view_day = ${int(run.day)} AND calc_no <= ${int(run.no)}`;
      for (const table of ['DailyRuns', 'DailyTotals']) {
        const old = [];
        for await (const rows of pages(table, 'calc_id', where)) old.push(...rows.filter((row) => row.calc_id !== run.id));
        await remove(table, old.map((row) => String(row.ROWID)));
      }
    },
  };
}

module.exports = { createStore };
