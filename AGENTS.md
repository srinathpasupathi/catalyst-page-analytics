# Notes for coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Page view analytics for small websites. The code here sets no cookie, but Catalyst adds technical cookies to its answers, so never claim "no cookies". Two Node.js functions (stack `node24`) on Catalyst by Zoho, with Data Store and Job Scheduling.

## Layout

- `site/analytics.js`: the script for the website. No build step.
- `functions/page_analytics/`: Advanced I/O function. `view.js` decides what is stored, `report.js` reads totals, `dashboard.js` is the page, `store.js` has all SDK calls.
- `functions/daily_totals/`: Job function. `totals.js` counts and has the order of the steps, `store.js` has all SDK calls.
- `test/fake-catalyst.js`: a fake Catalyst REST API. The tests run the real SDK against it.

## Commands

- `npm run setup` installs the packages of both functions. `npm test` runs everything. Use Node 22 or later.
- `npm run dev` runs everything locally with made-up data.
- `catalyst deploy --only functions:page_analytics,functions:daily_totals`. Ask the user first.

## Catalyst rules this code relies on

- Use `@zcatalyst/*` 1.x, not `zcatalyst-sdk-node`. On Node 20 an unpinned install silently gives 0.0.4.
- Always pass the scope: `zcAuth.init(req, { scope: 'admin' })`. In a job, pass the context instead of `req`.
- Always pass the app to the service class, so calls run with the scope you chose.
- SDK errors are often plain objects. Log only `code` and `message`: other fields can hold request headers with tokens.
- SDK calls have no timeout of their own.
- The SDK sends writes again after a socket error. After `DUPLICATE_VALUE`, check whether the row is already ours.
- Data Store has no transactions. A conditional UPDATE is not a lock; use an insert into a unique column. There is no UPDATE in this repo.
- ZCQL returns rows as `{ TableName: {...} }`, numbers as strings, and at most 300 rows by default without a warning.
- ROWID order is not the order of insertion. It is fine for reading a fixed set page by page, and not for "newest".
- ZCQL `=` ignores upper and lower case. Unique columns do not. Never look up a path or a referrer in ZCQL. Hosts are stored in lower case.
- `deleteRows` fails with `INVALID_ID` when none of the rows exist any more.
- In `catalyst.json` the key for the functions folder is `source`.

## Do not change

- Do not store anything about the visitor: no IP address, no user agent, no hash of them, no ID. If the user asks for a new column in `PageViews`, update "What is stored" in the README in the same change.
- Do not read the IP address for a rate limit either. The README says that this code does not read it.
- Do not add a claim that this complies with a law.
- Keep `credentials: 'omit'` in the script. Do not use `sendBeacon`, cookies or browser storage.
- Keep the order in `calculateDay`: choose the number, read the views, write the totals, check them, publish, delete the old ones.
- `deleteReplaced` must stop at its own number. A newer run may be writing at that moment.
- `event_key`, `total_key` and `run_key` must be unique columns.
- Do not put a value into ZCQL that did not go through `int()`, `hex()` or `text()`.
- In the dashboard, use `textContent`, never `innerHTML`. Paths and referrers come from strangers.
- Do not commit `functions/page_analytics/catalyst-config.json`.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
