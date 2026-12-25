# Test results

Measured on 25 December 2026 in the Development environment of one Catalyst project (India data centre), with made-up page views.
These are observations from one short session, not guarantees.

Functions: `node24` stack. Packages: the exact versions in the `package.json` files.

## Collecting views

| Request | Answer |
|---|---|
| A view from an allowed website | `204`, one row in `PageViews` |
| A bot that names itself | `204`, no row |
| A wrong body | `400` |
| A website that is not in the list | `403` |
| A wrong method | `405` |
| More than 2,048 bytes | `413` |

Query string and fragment were cut off the path, and an email address in the path became `:email`.

In Chrome, on a page with another address than the function, the `Origin` header arrived. The request with `keepalive` also arrived when the page was left at once.

## Cookies

The answers of the function, for `/collect` and for the dashboard, carried two cookies that this code does not set:

| Cookie | Attributes |
|---|---|
| A name that starts with `zalb_` | `Path=/; Secure; HttpOnly` |
| `ZD_CSRF_TOKEN` | `Path=/; Secure; SameSite=None` |

With the script as it is (`credentials: 'omit'`), Chrome kept neither and sent none. With `credentials: 'include'` or `sendBeacon`, Chrome kept `ZD_CSRF_TOKEN`. Opening the dashboard stored both as session cookies.

## Many views at once

Three rounds for each row. Catalyst answered the refused requests with 429 before the function ran.

| Views at the same moment | Refused |
|---|---|
| 5 | 0, 0, 0 |
| 10 | 0, 0, 0 |
| 20 | 0, 3, 3 |
| 40 | 15, 22, 23 |

The table then held 162 rows. That is every accepted view, once.

## Daily totals

| Test | Result |
|---|---|
| 4 jobs submitted together | One correct set of totals |
| The calculation started 2, 3, 5, 8 and 8 times side by side, inside a helper function | One correct set at the end each time. With 5 and 8, three runs published and the others stopped with a message |
| 77 dashboard requests during those runs | Every answer was consistent |
| Totals deleted, then the job started again, 1,500 views | The same totals as before |
| Rows of a run that never published, written by hand | Not visible on the dashboard, and cleaned up by the next run |
| 18 views deleted, then the job started again | The job stopped and kept the old totals |
| The same with `allow_fewer` = `yes` | The lower number was accepted |

## Dashboard

Looked at in 1280 px and 375 px width, in light and dark. No sideways scrolling, and no errors from the browser or the content security policy.

## Automated tests

37 of 37 pass on Node.js 24. With the rule for publishing totals broken on purpose, the test for overlapping runs fails.

## Not tested live

- The hourly cron, wrong job parameters, and a job that runs out of time or is stopped halfway.
- Browsers other than Chrome.
- The Production environment and other data centres.
