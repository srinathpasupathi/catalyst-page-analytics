# Privacy-minded page view analytics on Catalyst by Zoho

Page view analytics for a small website, hosted in your own project on [Catalyst by Zoho](https://catalyst.zoho.com/): a small script, a collect endpoint and a dashboard with views, pages and referrers per day.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

What it does:

- Counts page views, pages and referring sites per day, for one or more websites.
- Its own code sets no cookie, uses no browser storage, and stores no IP address and no visitor ID. [What is stored](#what-is-stored) lists every column. Catalyst adds two technical cookies to its answers, see [Cookies](#cookies).
- Keeps each view as a row. A job builds the daily totals from the rows, so the totals can be made again at any time.
- Accepts only the websites you list, limits the size of a request, and leaves out bots that say they are bots.
- Shows a dashboard behind an admin key. It works on a phone.

It counts views, not visitors. Without an ID for a visitor there is no way to tell whether two views come from the same person.

## Status

Measured on 25 December 2026 in the Development environment (India data centre). The details are in [RESULTS.md](RESULTS.md).

- **Run live:** the script on a website in Chrome, wrong and oversized requests, bots, up to 40 views at once, overlapping calculations, making the totals again, and the dashboard at desktop and phone width.
- **Tested locally only:** crashed runs and lost answers. The 37 automated tests run both functions with the real `@zcatalyst` packages against a small fake of the Catalyst API (`test/fake-catalyst.js`).
- **Not tested:** the hourly cron, a job that runs out of time, browsers other than Chrome, the Production environment, and other data centres.

## How it fits together

```text
your website, analytics.js
  -> POST /collect    page_analytics, Advanced I/O function
                        allowed site? size? bot? clean the path
                        -> one row in PageViews

cron, once an hour
  -> daily_totals     Job function
                        reads the views of a day
                        -> new rows in DailyTotals, then one row in DailyRuns

you, with the admin key
  -> GET /            page_analytics: dashboard, reads DailyRuns and DailyTotals
```

New totals are written beside the old ones. They count from the moment their row is in `DailyRuns`, and only then are the old ones deleted. So the dashboard never shows half a day, and a run that crashes changes nothing.

## What is stored

One row in `PageViews` for each view:

| Column | Content | Example |
|---|---|---|
| `event_key` | A random ID for this one view. It is made on the server and never sent to the browser | `5f0c...` |
| `view_day` | The day in UTC | `20261224` |
| `site_host` | Your website | `www.example.com` |
| `page_path` | The path, without query string and fragment, 200 characters at most | `/pricing` |
| `referrer_host` | The host name of the page before, without its path. Or `(none)` or `(same site)` | `news.example.org` |

Data Store adds [four columns of its own](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/) to every row: `ROWID`, `CREATORID`, `CREATEDTIME` and `MODIFIEDTIME`. **So the time of each view is stored too**, by Data Store and not by this code. `CREATORID` is a Catalyst account, not your visitor.

`DailyTotals` and `DailyRuns` hold only sums of these rows.

**Looked at, but not stored:** the user agent, to leave out bots, and the `Origin` header, to check the website.

**Not read by this code:** the IP address, cookies, the language, the screen size.

What this does not cover:

- **Personal data in your addresses.** If a page is called `/members/jane-doe`, that name is stored. Parts of a path that contain an `@` become `:email`. Nothing else is recognised. Change `cleanPath` in `functions/page_analytics/view.js` if your paths contain names, tokens or order numbers.
- **Logs of others.** Every web request carries an IP address. This code does not read it, but Catalyst, your web host and networks in between can have logs of their own. This repo says nothing about those.
- **The law.** Whether you need consent, a privacy notice or a contract depends on where you and your visitors are. This README is a description of the code, not legal advice, and it makes no claim that using it complies with any law.

## Cookies

The code in this repo sets no cookie. **Catalyst adds two technical cookies to the answers of a function**, so do not write "no cookies" into your privacy notice without checking.

- **Your visitors:** the script sends its request with `credentials: 'omit'`. With that, Chrome kept neither cookie and sent none back.
- **You, on the dashboard:** opening it stores both as session cookies in your browser.

The script file itself comes from your own website, so Catalyst adds nothing to it.

## Quickest way

Clone this repo, open it in a coding agent, and paste the prompt from [PROMPT.md](PROMPT.md).

## Try it without Catalyst

You need Node.js 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` starts an example website and the dashboard with made-up numbers, and prints both addresses and the key. Data is kept in memory.

## Set it up yourself

You also need a Catalyst project and the Catalyst CLI (`npm install -g zcatalyst-cli`, then `catalyst login`).

1. In the console, open **CloudScale > Data Store** and create three tables. Names are case-sensitive.

   `PageViews`

   | Column | Type | Settings |
   |---|---|---|
   | `event_key` | Var Char, 36 | **Is Unique**, Is Mandatory |
   | `view_day` | Int | Is Mandatory |
   | `site_host` | Var Char, 100 | Is Mandatory |
   | `page_path` | Var Char, 200 | Is Mandatory |
   | `referrer_host` | Var Char, 100 | Is Mandatory |

   `DailyTotals`

   | Column | Type | Settings |
   |---|---|---|
   | `total_key` | Var Char, 50 | **Is Unique**, Is Mandatory |
   | `calc_id` | Var Char, 32 | Is Mandatory |
   | `calc_no` | Int | Is Mandatory |
   | `view_day` | Int | Is Mandatory |
   | `site_host` | Var Char, 100 | Is Mandatory |
   | `total_kind` | Var Char, 10 | Is Mandatory. `site`, `page` or `referrer` |
   | `item_name` | Var Char, 200 | Is Mandatory |
   | `view_count` | Int | Is Mandatory |

   `DailyRuns`

   | Column | Type | Settings |
   |---|---|---|
   | `run_key` | Var Char, 30 | **Is Unique**, Is Mandatory |
   | `view_day` | Int | Is Mandatory |
   | `calc_no` | Int | Is Mandatory |
   | `calc_id` | Var Char, 32 | Is Mandatory |
   | `view_count` | Int | Is Mandatory |
   | `finished_at` | BigInt | Is Mandatory. Epoch milliseconds |

   Set **Is Unique** when you create the column, because [it cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). Clear all permissions of the App User role on all three tables: only the functions need them.

2. Create an admin key. Put the **hash** and your websites into the config file, and keep the key. Git ignores the config file.

   ```bash
   npm run new-admin-key
   cp functions/page_analytics/catalyst-config.example.json functions/page_analytics/catalyst-config.json
   ```

   | Variable | Meaning |
   |---|---|
   | `ALLOWED_SITES` | Your websites, separated by commas. Each one exactly as in the browser, with `https://` and without a slash at the end. `www.example.com` and `example.com` are two sites |
   | `ADMIN_KEY_HASH` | SHA-256 of the admin key. If it is missing or malformed, the dashboard data answers 503 |

3. Link the folder and deploy. Check afterwards that the content of `catalyst.json` is unchanged. Note the URL of `page_analytics`. The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

   ```bash
   catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
   catalyst deploy --only functions:page_analytics,functions:daily_totals
   ```

4. Copy `site/analytics.js` to your website, and add this line to each page:

   ```html
   <script defer src="/analytics.js" data-endpoint="YOUR_FUNCTION_URL/collect"></script>
   ```

   If your site has a Content Security Policy, add the host of the function to `connect-src`. For an app that changes pages without loading them, call `countPageView()` after each change of the address.

5. In the console, open **Job Scheduling** and create a [job pool](https://docs.catalyst.zoho.com/en/job-scheduling/help/implementation/create-jobpool/) of type Function. Its memory [must be higher](https://docs.catalyst.zoho.com/en/job-scheduling/help/jobpool/key-concepts/) than the memory of `daily_totals`. Then create a [pre-defined cron](https://docs.catalyst.zoho.com/en/job-scheduling/help/implementation/submit-job-predefined-cron/) that submits a job for `daily_totals` to that pool every hour. Once a day works too, but then today's numbers stay old.

6. Visit your website, submit the job once by hand, and open the function URL in a browser. Enter the admin key.

## Recalculating

Without parameters, the job looks at today and the two days before, and calculates those with new views. Submit a job for `daily_totals` with parameters to calculate other days:

| Parameter | Meaning |
|---|---|
| `from` | First day, `YYYY-MM-DD`. These days are always calculated again |
| `to` | Last day. Default: today. At most 400 days in one job |
| `allow_fewer` | `yes` accepts that a day now has fewer views than before |

If the job runs out of time, it ends as failed and its log says from which day to go on.

**If you delete rows from `PageViews`, their days can no longer be calculated correctly.** The job notices that there are fewer views than last time and keeps the old totals. Use `allow_fewer` = `yes` when you want the lower number, for example after you removed spam. That parameter does not bring back what you deleted.

## API

```bash
URL=YOUR_FUNCTION_URL       # no slash at the end

# What the script sends. Origin must be one of ALLOWED_SITES.
curl -i -X POST "$URL/collect" -H "Origin: https://www.example.com" \
  -A "Mozilla/5.0 (test) Safari/605" -d '{"path":"/pricing","referrer":"news.example.org"}'

curl "$URL/api/sites" -H "x-admin-key: $ADMIN_KEY"
curl "$URL/api/days?site=www.example.com&days=30" -H "x-admin-key: $ADMIN_KEY"
curl "$URL/api/day?site=www.example.com&day=2026-12-24" -H "x-admin-key: $ADMIN_KEY"
```

`/collect` answers 204 when it accepts a view, and also when it leaves out a bot. Other answers: 400 for a wrong body, 403 for a site that is not listed, 413 above 2,048 bytes, and 503 when the view could not be stored.

In `/api/days`, `"views": null` means that the day was not calculated yet. `0` means that nobody came.

## Things that can catch you out

- **The numbers are too low, never exact.** Many visitors block analytics scripts. The script does not try again when a view could not be stored, for example when Catalyst answers 429.
- **Anyone can send made-up views.** A browser sends the correct `Origin` header, but a program can write whatever it wants there. The list of sites keeps other websites out, not an attacker. There is no limit per visitor, because that would need an ID or an IP address. [API Gateway throttling](https://docs.catalyst.zoho.com/en/cloud-scale/help/api-gateway/key-concepts/) can be put in front.
- **Bots that pretend to be a browser are counted.** Only those that name themselves are left out, and automated browsers that admit it. The list is `BOTS` in `functions/page_analytics/view.js`.
- **`/About` and `/about` are two pages**, because on many web servers they are. So are `/about` and `/about/`. Host names are always in lower case. If your server treats paths alike, change `cleanPath`, for example with `toLowerCase()`. Do not compare paths in ZCQL: its `=` ignored upper and lower case when measured on 25 December 2026 in the Development environment, while a unique column did not.
- **Do not replace the `fetch` in the script with `sendBeacon`.** `sendBeacon` sends and keeps cookies of the function's address. The script uses `credentials: 'omit'`, which does neither. For the same reason, serve `analytics.js` from your own website.
- **All days are UTC days.** The dashboard says so.
- **Only the 200 most viewed pages and referrers** of a day are kept by name for each site. The rest is added up as `(other)`. The views themselves are all still in `PageViews`.
- **A view can show up one run later.** Rows are read in ROWID order, which is not the order of arrival, so a view that arrives during a run can be missed. The next run sees that the number differs and calculates the day again.
- **`PageViews` only grows.** Nothing is deleted for you, because without the rows there is no recalculation. Decide how long you want to keep them.
- **A site that you remove from `ALLOWED_SITES`** disappears from the dashboard. Its rows stay.
- **Install with Node 22 or later.** On Node 20, a plain `npm install @zcatalyst/auth` silently gives you 0.0.4 instead of 1.0.1. This repo pins exact versions.
- **A deploy replaces the environment variables** of `page_analytics` with the ones in `catalyst-config.json`. Change them there, not only in the console.

## When not to use this

- Your site has a lot of traffic. Each view is one request, one function call and one row, and Catalyst refuses requests [above a concurrency limit](https://docs.catalyst.zoho.com/en/faq/cloud-scale/component-concurrency-limit-reached/). In a short test, 5 and 10 views at the same moment were all accepted. Of 20 at once, up to 3 were refused, and of 40 at once, 15 to 23. A refused view is not counted. This is meant for a small site.
- You need visitors, sessions, countries, devices or campaigns. This stores none of that, on purpose.
- You need numbers for billing. Use your server's own logs.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-cron-heartbeat](https://github.com/srinathpasupathi/catalyst-cron-heartbeat): get an alert when a scheduled job did not run
- [catalyst-feed-digest](https://github.com/srinathpasupathi/catalyst-feed-digest): read RSS and Atom feeds and make one digest a day
- [catalyst-scheduled-reports](https://github.com/srinathpasupathi/catalyst-scheduled-reports): email a daily or weekly report from a table, once per period
- [catalyst-slack-slow-command](https://github.com/srinathpasupathi/catalyst-slack-slow-command): answer a Slack command at once and post the result later

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
