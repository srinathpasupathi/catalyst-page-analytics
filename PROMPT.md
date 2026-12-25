# The prompt

Open this folder in your coding agent and paste this:

```text
Set up this repo in my Catalyst project. Read README.md and AGENTS.md first.

1. Check that I have Node 22 or later and the Catalyst CLI, and that I'm logged in. If not, tell me what to run and wait.
2. Run `npm run setup` and `npm test`. Stop if a test fails.
3. Read me the section "What is stored" of README.md, and ask whether the addresses of my pages contain names, tokens or other personal data. If they do, propose a change to cleanPath in functions/page_analytics/view.js, with a test.
4. Show me my Catalyst projects and ask which one to use. Don't pick one for me.
5. Run `catalyst init` for that project. Keep the existing catalyst.json and functions folder.
6. Create the tables PageViews, DailyTotals and DailyRuns exactly as in the README, including Is Unique on event_key, total_key and run_key.
   If you have no tool for that, give me the steps for the console and wait until I'm done.
7. Tell me to run `npm run new-admin-key` in my own terminal and to keep the key.
   Copy catalyst-config.example.json to catalyst-config.json in the same folder. Ask me for the hash only, never the key, and for the addresses of my websites.
8. Show me what will be deployed and ask before you run `catalyst deploy --only functions:page_analytics,functions:daily_totals`.
9. Tell me where to put site/analytics.js and give me the script tag with my function URL.
10. Give me the console steps for the job pool and an hourly cron for daily_totals, and wait until I'm done.
11. Ask me to visit my website and to submit the job once. Then tell me how to open the dashboard. I enter the key myself.
```
