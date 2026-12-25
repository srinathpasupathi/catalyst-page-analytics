'use strict';
const { zcAuth } = require('@zcatalyst/auth');
const { calculateDay } = require('./totals');
const { createStore } = require('./store');

const DAY_MS = 86_400_000;
const DAYS_BACK = 3; // today, yesterday and the day before, so one missed run heals by itself
const MAX_DAYS = 400;
const STOP_BEFORE_MS = 60_000; // time to finish cleanly

module.exports = async (jobRequest, context) => {
  try {
    const { days, force, allowFewer } = readParams(jobRequest.getAllJobParams() || {}, Date.now());
    // Admin scope: a scheduled job has no signed-in user.
    const store = createStore(await zcAuth.init(context, { scope: 'admin' }));
    for (const day of days) {
      const checkTime = () => {
        if (!(Number(context.getRemainingExecutionTimeMs()) > STOP_BEFORE_MS)) {
          throw new Error(`out of time. Submit the job again with from=${iso(day)}`);
        }
      };
      console.log(`daily_totals: ${iso(day)} ${await calculateDay(store, day, { force, allowFewer, checkTime })}`);
    }
    context.closeWithSuccess();
  } catch (err) {
    // These two fields only: an SDK error can carry request headers, with tokens in them.
    console.error(`daily_totals stopped: ${err?.code || ''} ${err?.message || 'no message'}`);
    context.closeWithFailure();
  }
};

const toDay = (ms) => Number(new Date(ms).toISOString().slice(0, 10).replaceAll('-', ''));
const iso = (day) => String(day).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');

// Without parameters: the last days, and only those with new views. With `from` (and `to`): these days, always.
function readParams({ from, to, allow_fewer: allowFewer }, now) {
  const parse = (name, text) => {
    const ms = /^\d{4}-\d\d-\d\d$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
    if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== text) throw new Error(`${name} must be a date like 2026-12-24`);
    return ms;
  };
  if (to && !from) throw new Error('to needs from');
  const last = to ? parse('to', to) : now;
  const first = from ? parse('from', from) : now - (DAYS_BACK - 1) * DAY_MS;
  const days = [];
  for (let ms = first; toDay(ms) <= toDay(Math.min(last, now)); ms += DAY_MS) {
    days.push(toDay(ms));
    if (days.length > MAX_DAYS) throw new Error(`at most ${MAX_DAYS} days in one job`);
  }
  if (!days.length) throw new Error('from is later than to or than today');
  return { days, force: Boolean(from), allowFewer: allowFewer === 'yes' };
}
