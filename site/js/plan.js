// Electricity rates over time. docs/METHOD.md, section 5, and the charging window in section 6.

import { InputError } from './errors.js';
import { DAY, isTimeZone, labelParts, timeZone } from './time.js';

const WEEK = [0, 1, 2, 3, 4, 5, 6];
const YEAR = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
// Far enough past any time at a month's lowest rate to find a highest-rate start. The same month
// comes round within a year, and always holds several whole weeks, and so a start.
const LOOK_AHEAD = 400 * DAY;
const CLOCK_CHANGE_STEP = 15; // clocks change on a quarter hour

// How a rate compares with the others in its month. Per-interval arrays hold the index.
export const STATUSES = ['flat', 'highest', 'lowest', 'between'];
const [FLAT, HIGHEST, LOWEST, BETWEEN] = STATUSES.keys();

const monthsOf = (period) => period.months ?? YEAR;
const runsPastMidnight = (period) => period.to < period.from;
const nextMonth = (month) => month % 12 + 1;
const previousMonth = (month) => (month + 10) % 12 + 1;

export function findZone(name) {
  if (!isTimeZone(name)) throw new InputError('zone-invalid', { zone: name });
  return timeZone(name);
}

// Everything wrong with a plan, as { code, field, periodIndex, ... }. Empty if it can be used.
export function checkPlan(plan) {
  if (plan === null || typeof plan !== 'object') return [{ code: 'plan-malformed', field: 'plan' }];
  const problems = [];
  const isRate = (value) => Number.isFinite(value) && value >= 0;
  const isMinute = (value, last) => Number.isInteger(value) && value >= 0 && value <= last;
  const isListFrom = (list, allowed) => Array.isArray(list) && list.length > 0 && list.every((item) => allowed.includes(item));

  if (plan.clock !== 'local' && plan.clock !== 'standard') problems.push({ code: 'clock-invalid', field: 'clock' });
  for (const field of ['baseRate', 'exportRate', 'supplyPerDay']) {
    if (!isRate(plan[field])) problems.push({ code: 'rate-invalid', field });
  }
  if (!Array.isArray(plan.periods)) return [...problems, { code: 'periods-invalid', field: 'periods' }];

  const usable = [];
  plan.periods.forEach((period, periodIndex) => {
    const before = problems.length;
    const report = (code, field) => problems.push({ code, field, periodIndex });
    if (period === null || typeof period !== 'object') {
      report('period-malformed', 'periods');
      return;
    }
    if (!isRate(period.rate)) report('rate-invalid', 'rate');
    if (!isListFrom(period.days, WEEK)) report('days-invalid', 'days');
    if (period.months !== null && !isListFrom(period.months, YEAR)) report('months-invalid', 'months');
    if (!isMinute(period.from, DAY - 1)) report('time-invalid', 'from');
    if (!isMinute(period.to, DAY)) report('time-invalid', 'to');
    if (period.from === period.to) report('period-empty', 'to');
    if (problems.length > before) return;
    for (const otherIndex of usable) {
      const other = plan.periods[otherIndex];
      if (other.rate !== period.rate && overlaps(other, period)) {
        problems.push({ code: 'periods-overlap', field: 'from', periodIndex, otherIndex });
      }
    }
    usable.push(periodIndex);
  });
  return problems;
}

// A period cut at midnight. `carried` marks the part that falls on the day after it starts.
function pieces(period) {
  return period.days.flatMap((day) => (runsPastMidnight(period)
    ? [{ day, from: period.from, to: DAY, carried: false }, { day: (day + 1) % 7, from: 0, to: period.to, carried: true }]
    : [{ day, from: period.from, to: period.to, carried: false }]));
}

function overlaps(a, b) {
  const shareMonth = monthsOf(a).some((month) => monthsOf(b).includes(month));
  // The carried part of one can also meet the other on the first day of the next month.
  const meetsNextMonth = (carried, own) => monthsOf(carried).some((month) => monthsOf(own).includes(nextMonth(month)));
  return pieces(a).some((x) => pieces(b).some((y) => x.day === y.day && x.from < y.to && y.from < x.to
    && (shareMonth || (x.carried && !y.carried && meetsNextMonth(a, b)) || (y.carried && !x.carried && meetsNextMonth(b, a)))));
}

// Minutes needed to fill a battery from empty, in whole intervals.
export function fillMinutes({ capacity, power }, minutes) {
  if (capacity === 0 || power === 0) return 0;
  // Without rounding, 8.3 kWh at 8.3 kW comes to just over 12 intervals of 5 minutes, and so 13.
  return Math.ceil(Number(((capacity * 60) / (power * minutes)).toPrecision(12))) * minutes;
}

export function createSchedule(plan, zoneName) {
  const problems = checkPlan(plan);
  if (problems.length > 0) throw new InputError('plan-invalid', { problems });

  const zone = findZone(zoneName);
  const toClock = plan.clock === 'local' ? zone.toLocal : zone.toStandard;
  const edges = [...new Set([0, ...plan.periods.flatMap(({ from, to }) => [from, to % DAY])])].sort((a, b) => a - b);

  // The rate at a time of day, its period, and the month whose highest and lowest rate it is judged by.
  function rateOn(weekday, month, monthOfDayBefore, minute) {
    const carried = plan.periods.find((period) => runsPastMidnight(period) && minute < period.to
      && period.days.includes((weekday + 6) % 7) && monthsOf(period).includes(monthOfDayBefore));
    if (carried) return { rate: carried.rate, period: carried, judgedBy: monthOfDayBefore };
    const own = plan.periods.find((period) => minute >= period.from && (runsPastMidnight(period) || minute < period.to)
      && period.days.includes(weekday) && monthsOf(period).includes(month));
    return { rate: own ? own.rate : plan.baseRate, period: own ?? null, judgedBy: month };
  }

  // Month -> its different rates, as if the month's periods repeated every week.
  const monthRates = new Map(YEAR.map((month) => [month,
    new Set(WEEK.flatMap((weekday) => edges.map((minute) => rateOn(weekday, month, month, minute).rate)))]));

  function statusOf(rate, month) {
    const rates = monthRates.get(month);
    if (rates.size === 1) return FLAT;
    if (rate === Math.max(...rates)) return HIGHEST;
    return rate === Math.min(...rates) ? LOWEST : BETWEEN;
  }

  const dayTables = new Map();

  // The part of a day that contains a clock label, as { to, rate, period, status }; `to` is a minute of the day.
  function partAt(label) {
    const { day, month, weekday, minuteOfDay } = labelParts(label);
    const monthOfDayBefore = day === 1 ? previousMonth(month) : month;
    const key = `${weekday} ${month} ${monthOfDayBefore}`;
    if (!dayTables.has(key)) {
      dayTables.set(key, edges.map((minute, i) => {
        const { rate, period, judgedBy } = rateOn(weekday, month, monthOfDayBefore, minute);
        return { to: edges[i + 1] ?? DAY, rate, period, status: statusOf(rate, judgedBy) };
      }));
    }
    return dayTables.get(key).find((part) => minuteOfDay < part.to);
  }

  const isSameRate = (a, b) => a.rate === b.rate && a.status === b.status;

  // Stretches of one rate and status between two instants, as { at, rate, period, status }, in order.
  function stretches(from, to, isSame = isSameRate) {
    const list = [];
    for (let at = from; at < to;) {
      const label = toClock(at);
      const part = partAt(label);
      const last = list.at(-1);
      if (!last || !isSame(last, part)) list.push({ at, rate: part.rate, period: part.period, status: part.status });
      let next = at + part.to - labelParts(label).minuteOfDay;
      const offset = label - at;
      if (toClock(next) - next !== offset) { // the clocks change on the way, so stop there
        let change = (Math.floor(at / CLOCK_CHANGE_STEP) + 1) * CLOCK_CHANGE_STEP;
        while (change < next && toClock(change) - change === offset) change += CLOCK_CHANGE_STEP;
        next = Math.min(next, change);
      }
      at = next;
    }
    return list;
  }

  function describe({ start, minutes }) {
    const count = start.length;
    const rate = new Float64Array(count);
    const status = new Uint8Array(count);
    let splitIntervals = 0;
    const waitUntil = () => ({ minutes: new Float64Array(count).fill(Infinity), ahead: new Int32Array(count) });
    const highest = waitUntil();
    const dearer = mostRates > 2 ? waitUntil() : highest; // the same with two rates
    const described = () => ({
      rate, status, lowestUntilHighest: highest.minutes, highestAhead: highest.ahead, lowestUntilDearer: dearer.minutes, dearerAhead: dearer.ahead, splitIntervals
    });
    if (count === 0) return described();

    const list = stretches(start[0], start[count - 1] + LOOK_AHEAD + 1);
    // Lowest-rate minutes before each stretch. The one rate of a flat month is its lowest too.
    const lowestBefore = [0];
    for (let k = 1; k < list.length; k++) {
      const { at, status: earlier } = list[k - 1];
      lowestBefore.push(lowestBefore[k - 1] + (earlier === LOWEST || earlier === FLAT ? list[k].at - at : 0));
    }
    // From a time at the lowest rate, the next stretch at the highest is the next highest-rate start, and the next one at the
    // highest or in between is the next start of a dearer rate.
    function nextOf(statuses) {
      const next = new Array(list.length).fill(-1);
      for (let k = list.length - 2; k >= 0; k--) next[k] = statuses.includes(list[k + 1].status) ? k + 1 : next[k + 1];
      return next;
    }
    const waits = [{ ...highest, next: nextOf([HIGHEST]) }];
    if (dearer !== highest) waits.push({ ...dearer, next: nextOf([HIGHEST, BETWEEN]) });

    let k = 0;
    for (let i = 0; i < count; i++) {
      while (k + 1 < list.length && list[k + 1].at <= start[i]) k++;
      rate[i] = list[k].rate;
      status[i] = list[k].status;
      for (const { minutes: left, ahead, next } of waits) {
        const at = next[k];
        ahead[i] = at;
        // The next month's highest rate can be this month's lowest, and then charging gains nothing.
        if (status[i] === LOWEST && list[at].rate > rate[i]) left[i] = lowestBefore[at] - lowestBefore[k] - (start[i] - list[k].at);
      }
      for (let j = k + 1; j < list.length && list[j].at < start[i] + minutes[i]; j++) {
        if (list[j].rate !== list[j - 1].rate) {
          splitIntervals++;
          break;
        }
      }
    }
    return described();
  }

  // The rates by name, and which one each interval starts in: { names, index }. The first name is null, for all
  // times that no period covers. Periods with the same name count as one.
  function namesFor({ start }) {
    const names = [null, ...new Set(plan.periods.map(({ name }) => name))];
    const numberOf = ({ period }) => (period ? names.indexOf(period.name, 1) : 0);
    const index = new Uint8Array(start.length);
    const list = start.length === 0 ? [] : stretches(start[0], start.at(-1) + 1, (a, b) => numberOf(a) === numberOf(b));
    let k = 0;
    for (let i = 0; i < start.length; i++) {
      while (k + 1 < list.length && list[k + 1].at <= start[i]) k++;
      index[i] = numberOf(list[k]);
    }
    return { names, index };
  }

  const described = new WeakMap();
  const mostRates = Math.max(...[...monthRates.values()].map((rates) => rates.size));

  return {
    exportRate: plan.exportRate,
    supplyPerDay: plan.supplyPerDay,
    // The strategies worth showing, in table order.
    strategies: mostRates === 1 ? ['any'] : mostRates === 2 ? ['any', 'highest', 'grid'] : ['any', 'highest', 'above-lowest', 'grid', 'grid-above-lowest'],
    rateAt: (instant) => partAt(toClock(instant)).rate,
    statusAt: (instant) => STATUSES[partAt(toClock(instant)).status],
    nameAt: (instant) => partAt(toClock(instant)).period?.name ?? null, // null where no period applies
    namesFor,
    // For each interval: its rate, its status and the lowest-rate minutes left before the next
    // highest-rate start (Infinity if it is not at the lowest rate, or that start is no dearer).
    // `highestAhead` is a number for that start, the same for all intervals before it. `lowestUntilDearer` and `dearerAhead`
    // are the same for the next start of any rate above the lowest. Also how many intervals contain a rate change. Worked out
    // once for each set of readings.
    forReadings(readings) {
      if (!described.has(readings)) described.set(readings, describe(readings));
      return described.get(readings);
    }
  };
}
