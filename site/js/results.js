// Annual figures, payback and averages. docs/METHOD.md, sections 7 to 9.

import { chargesFromGrid, checkSettings, isNotNegative, requireNumber, runBattery } from './battery.js';
import { InputError } from './errors.js';
import { createForecast } from './forecast.js';
import { createSchedule, findZone } from './plan.js';
import { ESTIMATED, NOT_SAID } from './readings.js';
import { stepsOf } from './steps.js';
import { DAY, labelParts, toLabel } from './time.js';
import { createRun, yearsOf, yearsToList, yearsWithForecast } from './wear.js';

export const DAYS_IN_YEAR = 365.25;
const DAYS_IN_MONTH = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const THIN_DAYS = 7; // a month with less data than this is thin
const ROUNDING = 1e-6; // dollars; smaller differences between bills are only rounding
const CHART_YEARS = 28; // how far a chart can go to show a payback of 25 years; else it is one and a half warranties

export function calculate({ readings, coverage, plan, zone, quotes, efficiency, ownUse, reserve, wear }) {
  const settings = { efficiency, ownUse, reserve };
  checkSettings(settings);
  requireNumber(wear, (value) => value >= 0 && value <= 1, { field: 'wear' });
  if (!Array.isArray(quotes)) throw new InputError('quotes-invalid');
  quotes.forEach((quote, index) => {
    if (quote === null || typeof quote !== 'object') throw new InputError('quote-malformed', { index });
    for (const field of ['price', 'capacity', 'power']) requireNumber(quote[field], isNotNegative, { field, quoteId: quote.id });
    requireNumber(quote.warrantyYears, (value) => value > 0, { field: 'warrantyYears', quoteId: quote.id });
    if (quote.warrantyEnergy != null) requireNumber(quote.warrantyEnergy, (value) => value > 0, { field: 'warrantyEnergy', quoteId: quote.id });
  });
  const schedule = createSchedule(plan, zone);
  if (readings.start.length === 0) throw new InputError('no-readings');

  const calendar = readCalendar(readings, findZone(zone));
  const { rate, splitIntervals } = schedule.forReadings(readings);
  const yearOf = (flows) => annualFigures(flows, rate, schedule, calendar);

  const { annualBill, monthlyBills, energy } = yearOf(readings);
  const baseline = { annualBill, monthlyBills, energy: { import: energy.import, export: energy.export } };

  const { monthIndex, daysOfData } = calendar;
  const weights = DAYS_IN_MONTH.map((_, month) => annualTotal(DAYS_IN_MONTH.map((__, m) => (m === month ? 1 : 0)), daysOfData));
  const charted = Math.ceil(Math.max(CHART_YEARS, ...quotes.map(({ warrantyYears }) => Math.max(warrantyYears * 1.5, warrantyYears + 1))));
  const listed = yearsToList(wear, charted);
  const span = { wear, charted, listed };
  const unlessNothing = (savings) => (Math.abs(savings) < ROUNDING ? 0 : savings);

  const results = quotes.map((quote) => {
    const firstYear = (strategy, targets = null) => {
      const figures = yearOf(runBattery(readings, schedule, quote, strategy, settings, targets));
      const given = figures.energy.delivered + figures.energy.ownStored;
      figures.energy.losses = given / efficiency - given;
      return { ...figures, annualSavings: unlessNothing(baseline.annualBill - figures.annualBill) };
    };
    // Adds what later years come to, given a list of them.
    const withYears = (figures, years, empty) => {
      const savingsByYear = years.map(({ savings }) => unlessNothing(savings));
      const givenByYear = years.map(({ given }) => given);
      const all = {
        ...figures, savingsByYear, givenByYear, earlyEnd: earlyEnd(quote, givenByYear),
        cycles: quote.capacity > 0 ? givenByYear[0] / (efficiency * quote.capacity) : 0, savingsLater: laterSavings(savingsByYear.at(-1), empty, wear)
      };
      return { ...all, warrantyGiven: addedUp(endOf(quote, all), givenByYear), ...worthOf(quote, all) };
    };
    const inYear = ({ annualSavings, energy }) => ({ savings: annualSavings, given: energy.delivered + energy.ownStored });

    const strategies = {};
    let best = null;
    for (const strategy of schedule.strategies) {
      const steps = stepsOf(readings, schedule, quote, strategy, settings, monthIndex);
      const run = createRun(readings, schedule, quote, steps, settings, { monthIndex, weights });
      const empty = run(0).savings;
      const first = firstYear(strategy);
      const years = yearsOf(run, quote.capacity, inYear(first), span);
      const figures = withYears(first, years, empty);
      strategies[strategy] = figures;
      if (chargesFromGrid(strategy)) {
        // The same with a perfect forecast, or null if that saves no more in the first year.
        const targetsFor = createForecast(readings, schedule, quote, steps, settings);
        const forecast = firstYear(strategy, targetsFor(quote.capacity));
        figures.forecast = forecast.annualSavings > first.annualSavings + ROUNDING
          ? withYears(forecast, yearsWithForecast(run, targetsFor, quote.capacity, inYear(forecast), years, span), empty) : null;
      }
      if (best === null || comparedSavings(quote, figures) > comparedSavings(quote, strategies[best]) + ROUNDING) best = strategy;
    }
    const { id, name, price, capacity, power, warrantyYears, warrantyEnergy = null } = quote;
    return { id, name, price, capacity, power, warrantyYears, warrantyEnergy, best, strategies };
  });

  const issues = [];
  const { thinMonths } = calendar;
  if (thinMonths.length > 0) issues.push({ code: 'thin-months', months: thinMonths });
  if (splitIntervals > 0) issues.push({ code: 'rate-changes-inside-intervals', count: splitIntervals, of: readings.start.length });

  const gainOf = (quote) => quote.strategies[quote.best].gain;
  return {
    baseline,
    quotes: results,
    strategies: schedule.strategies,
    months: calendar.realMonths,
    estimatedMonths: thinMonths.length < 12 ? thinMonths : [], // filled in from their neighbours
    ranking: [...results].sort((a, b) => gainOf(b) - gainOf(a)).map(({ id }) => id),
    issues,
    dataQuality: {
      periodMinutes: coverage.end - coverage.start,
      missingMinutes: coverage.missingMinutes,
      intervals: readings.start.length,
      estimatedIntervals: countOf(readings.estimated, ESTIMATED),
      notSaidIntervals: countOf(readings.estimated, NOT_SAID), // whether they are estimates
      thinMonths,
      exportMissing: false
    }
  };
}

const countOf = (list, value) => list.reduce((count, one) => count + (one === value ? 1 : 0), 0);

// When a battery has given out the energy its warranty covers, in years, or null if that is not before its years are up. The
// energy of a year is spread evenly within it.
function earlyEnd({ warrantyYears, warrantyEnergy }, givenByYear) {
  if (warrantyEnergy == null) return null;
  let total = 0;
  for (let i = 0; i < warrantyYears; i++) {
    if (givenByYear[i] > 0 && total + givenByYear[i] >= warrantyEnergy) {
      const end = i + (warrantyEnergy - total) / givenByYear[i];
      return end < warrantyYears - 1e-9 ? end : null;
    }
    total += givenByYear[i];
  }
  return null;
}

// The years that a warranty lasts, given the figures of one way of running the battery.
export const endOf = ({ warrantyYears }, figures) => figures.earlyEnd ?? warrantyYears;

// What the ways of running one battery are compared by: the savings over the warranty of each. A way that saves nothing by then counts
// for all the quoted years if that is worse, as it would otherwise look better for wearing out its warranty sooner.
export function comparedSavings(quote, figures) {
  const { earlyEnd: early, warrantySavings } = figures;
  return early == null || warrantySavings > 0 ? warrantySavings : Math.min(warrantySavings, savedAfter(quote.warrantyYears, figures));
}

// What a battery's savings amount to at a price.
function worthOf(quote, figures) {
  const { price } = quote;
  const warrantySavings = savedAfter(endOf(quote, figures), figures);
  return {
    payback: payback(price, figures),
    warrantySavings,
    gain: warrantySavings - price,
    breakEvenPrice: warrantySavings > 0 ? warrantySavings : null
  };
}

// One of the quotes that calculate() returned, as it would be at another price. The price changes neither the bills nor
// which strategy saves the most.
export function atPrice(quote, price) {
  requireNumber(price, isNotNegative, { field: 'price', quoteId: quote.id });
  const moved = (figures) => ({ ...figures, ...worthOf({ ...quote, price }, figures), ...(figures.forecast && { forecast: moved(figures.forecast) }) });
  const strategies = Object.fromEntries(Object.entries(quote.strategies).map(([strategy, figures]) => [strategy, moved(figures)]));
  return { ...quote, price, strategies };
}

// Total savings after some years, up to the last one listed.
export const savedAfter = (years, { savingsByYear }) => addedUp(years, savingsByYear);

function addedUp(years, byYear) {
  const whole = Math.floor(years);
  let total = 0;
  for (let i = 0; i < whole; i++) total += byYear[i];
  return whole === years ? total : total + (years - whole) * byYear[whole];
}

// The most that can still be saved after the years listed, if savings fall in a straight line from those of the `last` year to
// those of a battery that holds nothing. These are 0, or below it for a battery that uses power itself.
function laterSavings(last, empty, wear) {
  if (last <= 0) return 0;
  if (wear === 0) return Infinity;
  const above = last - empty; // this part gets less by the wear, and the rest stays
  const after = (count) => count * empty + (above * (1 - wear) * -Math.expm1(count * Math.log1p(-wear))) / wear;
  return empty >= -ROUNDING ? (above * (1 - wear)) / wear : after(Math.floor(Math.log(-empty / above) / Math.log1p(-wear)));
}

// Years until total savings reach the price, or null for never. It is Infinity if that is later than the years listed.
function payback(price, { savingsByYear, savingsLater }) {
  let total = 0;
  for (const [i, savings] of savingsByYear.entries()) {
    if (savings > 0 && total + savings >= price) return i + Math.max(price - total, 0) / savings;
    total += savings;
  }
  if (savingsLater === Infinity) return savingsByYear.length + (price - total) / savingsByYear.at(-1); // they never get less
  return total + savingsLater > price ? Infinity : null;
}

// The local month of each interval, and how much data each month has.
export function readCalendar(readings, zone) {
  const { start, minutes } = readings;
  const monthIndex = new Uint8Array(start.length); // 0 for January
  const minutesOfData = new Array(12).fill(0);
  const realMonths = [];

  // The month an instant is in, given that months are asked for in order.
  function monthOf(instant) {
    const last = realMonths.at(-1);
    if (last && instant < last.end) return last;
    const { year, month } = labelParts(zone.toLocal(instant));
    const added = { year, month, start: monthStart(zone, year, month), end: monthStart(zone, year, month + 1), import: 0, export: 0, minutes: 0 };
    realMonths.push(added);
    return added;
  }

  for (let i = 0; i < start.length; i++) {
    const { month } = monthOf(start[i]);
    monthIndex[i] = month - 1;
    minutesOfData[month - 1] += minutes[i];
    // An interval that runs into the next month is shared between the two by time.
    const end = start[i] + minutes[i];
    for (let at = start[i]; at < end;) {
      const real = monthOf(at);
      const part = Math.min(end, real.end) - at;
      real.import += (readings.import[i] * part) / minutes[i];
      real.export += (readings.export[i] * part) / minutes[i];
      real.minutes += part;
      at += part;
    }
  }
  const daysOfData = minutesOfData.map((total) => total / DAY);
  return {
    monthIndex,
    daysOfData,
    thinMonths: daysOfData.flatMap((days, m) => (days < THIN_DAYS ? [m + 1] : [])),
    realMonths: realMonths.map((real) => ({
      year: real.year,
      month: real.month,
      import: real.import,
      export: real.export,
      days: real.minutes / DAY,
      coverage: real.minutes / (real.end - real.start)
    }))
  };
}

// The instant a local month starts. Month 13 is January of the next year.
export function monthStart(zone, year, month) {
  const label = toLabel(year, month, 1);
  // Clocks that go forward at midnight skip the label itself.
  return zone.fromLocal(label)[0] ?? label - zone.offsetAt(label - DAY);
}

// A total for each calendar month, added up in a typed array, which is faster for years of readings.
function byMonth(add) {
  const totals = new Float64Array(12);
  add(totals);
  return Array.from(totals);
}

function annualFigures(flows, rate, schedule, { monthIndex, daysOfData }) {
  const { import: bought, export: sent } = flows;
  const { exportRate } = schedule;
  const cost = byMonth((totals) => {
    for (let i = 0; i < rate.length; i++) totals[monthIndex[i]] += bought[i] * rate[i] - sent[i] * exportRate;
  });
  const energy = {};
  for (const flow of ['import', 'export', 'solarCharge', 'gridCharge', 'delivered', 'ownSolar', 'ownBought', 'ownStored']) {
    const values = flows[flow];
    if (!values) continue;
    energy[flow] = annualTotal(byMonth((totals) => {
      for (let i = 0; i < rate.length; i++) totals[monthIndex[i]] += values[i];
    }), daysOfData);
  }
  const dailyCosts = dailyAverages(cost, daysOfData);
  return {
    annualBill: annualTotal(cost, daysOfData) + schedule.supplyPerDay * DAYS_IN_YEAR,
    monthlyBills: DAYS_IN_MONTH.map((days, m) => (dailyCosts ? (dailyCosts[m] + schedule.supplyPerDay) * days : null)),
    energy
  };
}

const sum = (list) => list.reduce((total, value) => total + value, 0);

// What monthly totals come to in a typical year.
export function annualTotal(totals, daysOfData) {
  const daily = dailyAverages(totals, daysOfData);
  if (!daily) return (sum(totals) * DAYS_IN_YEAR) / sum(daysOfData);
  return sum(daily.map((average, m) => average * DAYS_IN_MONTH[m]));
}

// Each calendar month's daily average, or null if all of them are thin. Thin months lie on a
// straight line between the nearest months that are not, going round from December to January.
function dailyAverages(totals, daysOfData) {
  const isThin = (m) => daysOfData[m] < THIN_DAYS;
  if (daysOfData.every((_, m) => isThin(m))) return null;
  const average = (m) => totals[m] / daysOfData[m];
  return totals.map((_, m) => {
    if (!isThin(m)) return average(m);
    let back = 1;
    while (isThin((m - back + 12) % 12)) back++;
    let ahead = 1;
    while (isThin((m + ahead) % 12)) ahead++;
    const before = average((m - back + 12) % 12);
    const after = average((m + ahead) % 12);
    return before + ((after - before) * back) / (back + ahead);
  });
}

// Average kW imported and exported through the day, for the readings alone or with a battery's
// flows. `months` lists the months to include, or is null for all of them. `clock` is 'local' or
// 'standard'; the plan's own clock lines the hours up with its periods.
export function typicalDay(readings, flows, zone, { months = null, days = 'all', clock = 'local' } = {}) {
  const source = flows ?? readings;
  return averageDay(dayTable(readings, { import: source.import, export: source.export }, zone, clock), { months, days });
}

const KINDS = 2; // of days: Monday to Friday, and weekends

// What averageDay() needs for any choice of months and days: the kWh of each series, a list with a value for each
// interval, in every slot of the day, by month and kind of day.
export function dayTable(readings, series, zone, clock = 'local') {
  const { toLocal, toStandard } = findZone(zone);
  const toClock = clock === 'standard' ? toStandard : toLocal;
  const slotMinutes = readings.minutes.reduce((longest, minutes) => Math.max(longest, minutes), 30);
  const slots = DAY / slotMinutes;
  const names = Object.keys(series);
  const minutes = new Float64Array(12 * KINDS * slots);
  const sums = Object.fromEntries(names.map((name) => [name, new Float64Array(minutes.length)]));
  let day = null;
  let first = 0; // the first slot of that day's month and kind
  for (let i = 0; i < readings.start.length; i++) {
    const length = readings.minutes[i];
    const end = readings.start[i] + length;
    // An interval that spans two slots is shared between them by time.
    for (let at = readings.start[i]; at < end;) {
      const label = toClock(at);
      if (Math.floor(label / DAY) !== day) {
        day = Math.floor(label / DAY);
        const { month, weekday } = labelParts(label);
        first = ((month - 1) * KINDS + (weekday === 0 || weekday === 6 ? 1 : 0)) * slots;
      }
      const minuteOfDay = label - day * DAY;
      const part = Math.min(end - at, slotMinutes - (minuteOfDay % slotMinutes));
      at += part;
      const slot = first + Math.floor(minuteOfDay / slotMinutes);
      for (const name of names) sums[name][slot] += (series[name][i] * part) / length;
      minutes[slot] += part;
    }
  }
  return { slotMinutes, minutes, sums };
}

// { slotMinutes, ... } with the average kW of each series through the day, null where there is no data.
export function averageDay({ slotMinutes, minutes, sums }, { months = null, days = 'all' } = {}) {
  const slots = DAY / slotMinutes;
  const rows = [];
  for (let month = 1; month <= 12; month++) {
    if (months !== null && !months.includes(month)) continue;
    if (days !== 'weekends') rows.push((month - 1) * KINDS * slots);
    if (days !== 'weekdays') rows.push(((month - 1) * KINDS + 1) * slots);
  }
  const total = (list, slot) => rows.reduce((all, row) => all + list[row + slot], 0);
  const averages = (list) => Array.from({ length: slots }, (_, slot) => (total(minutes, slot) === 0 ? null : (total(list, slot) * 60) / total(minutes, slot)));
  return { slotMinutes, ...Object.fromEntries(Object.entries(sums).map(([name, list]) => [name, averages(list)])) };
}
