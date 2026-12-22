// Annual figures, payback and averages. docs/METHOD.md, sections 7 to 9.

import { checkEfficiency, isNotNegative, requireNumber, runBattery } from './battery.js';
import { InputError } from './errors.js';
import { createSchedule, findZone } from './plan.js';
import { DAY, labelParts, toLabel } from './time.js';

const DAYS_IN_YEAR = 365.25;
const DAYS_IN_MONTH = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const THIN_DAYS = 7; // a month with less data than this is thin
const ROUNDING = 1e-6; // dollars; smaller differences between bills are only rounding

export function calculate({ readings, coverage, plan, zone, quotes, efficiency, wear }) {
  checkEfficiency(efficiency);
  requireNumber(wear, (value) => value >= 0 && value <= 1, { field: 'wear' });
  if (!Array.isArray(quotes)) throw new InputError('quotes-invalid');
  quotes.forEach((quote, index) => {
    if (quote === null || typeof quote !== 'object') throw new InputError('quote-malformed', { index });
    for (const field of ['price', 'capacity', 'power']) requireNumber(quote[field], isNotNegative, { field, quoteId: quote.id });
    requireNumber(quote.warrantyYears, (value) => value > 0, { field: 'warrantyYears', quoteId: quote.id });
  });
  const schedule = createSchedule(plan, zone);
  if (readings.start.length === 0) throw new InputError('no-readings');

  const calendar = readCalendar(readings, findZone(zone));
  const { rate, splitIntervals } = schedule.forReadings(readings);
  const yearOf = (flows) => annualFigures(flows, rate, schedule, calendar);

  const { annualBill, monthlyBills, energy } = yearOf(readings);
  const baseline = { annualBill, monthlyBills, energy: { import: energy.import, export: energy.export } };

  const results = quotes.map((quote) => {
    const strategies = {};
    let best = null;
    for (const strategy of schedule.strategies) {
      const figures = yearOf(runBattery(readings, schedule, quote, strategy, efficiency));
      const difference = baseline.annualBill - figures.annualBill;
      const annualSavings = Math.abs(difference) < ROUNDING ? 0 : difference;
      figures.energy.losses = figures.energy.delivered / efficiency - figures.energy.delivered;
      const warrantySavings = annualSavings * yearsOfSavings(quote.warrantyYears, wear);
      strategies[strategy] = {
        ...figures,
        annualSavings,
        payback: payback(quote.price, annualSavings, wear),
        warrantySavings,
        gain: warrantySavings - quote.price,
        breakEvenPrice: warrantySavings > 0 ? warrantySavings : null
      };
      if (best === null || annualSavings > strategies[best].annualSavings + ROUNDING) best = strategy;
    }
    const { id, name, price, capacity, power, warrantyYears } = quote;
    return { id, name, price, capacity, power, warrantyYears, best, strategies };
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
      estimatedIntervals: readings.estimated.reduce((sum, estimated) => sum + (estimated ? 1 : 0), 0),
      thinMonths,
      exportMissing: false
    }
  };
}

// The local month of each interval, and how much data each month has.
function readCalendar(readings, zone) {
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

function annualFigures(flows, rate, schedule, { monthIndex, daysOfData }) {
  const cost = new Array(12).fill(0);
  for (let i = 0; i < rate.length; i++) {
    cost[monthIndex[i]] += flows.import[i] * rate[i] - flows.export[i] * schedule.exportRate;
  }
  const energy = {};
  for (const flow of ['import', 'export', 'solarCharge', 'gridCharge', 'delivered']) {
    if (!flows[flow]) continue;
    const totals = new Array(12).fill(0);
    for (let i = 0; i < rate.length; i++) totals[monthIndex[i]] += flows[flow][i];
    energy[flow] = annualTotal(totals, daysOfData);
  }
  const dailyCosts = dailyAverages(cost, daysOfData);
  return {
    annualBill: annualTotal(cost, daysOfData) + schedule.supplyPerDay * DAYS_IN_YEAR,
    monthlyBills: DAYS_IN_MONTH.map((days, m) => (dailyCosts ? (dailyCosts[m] + schedule.supplyPerDay) * days : null)),
    energy
  };
}

const sum = (list) => list.reduce((total, value) => total + value, 0);

function annualTotal(totals, daysOfData) {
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

// Total savings over some years, as a multiple of the first year's.
function yearsOfSavings(years, wear) {
  const whole = Math.floor(years);
  return wholeYears(whole, wear) + (years - whole) * (1 - wear) ** whole;
}

// 1 + (1 - wear) + (1 - wear)^2 + ..., in a form that stays accurate when wear is tiny.
function wholeYears(count, wear) {
  if (wear === 0 || count === 0) return count;
  return -Math.expm1(count * Math.log1p(-wear)) / wear;
}

// Years until total savings reach the price, or null for never.
function payback(price, annualSavings, wear) {
  if (annualSavings <= 0) return null;
  const target = price / annualSavings;
  if (wear === 0) return target;
  if (wear === 1) return target <= 1 ? target : null; // all savings come in the first year
  if (target * wear >= 1) return null; // savings shrink too fast to ever add up to the price
  const whole = Math.floor(Math.log1p(-target * wear) / Math.log1p(-wear));
  return whole + (target - wholeYears(whole, wear)) / (1 - wear) ** whole;
}

// Average kW imported and exported through the day, for the readings alone or with a battery's
// flows. `months` lists the months to include, or is null for all of them. `clock` is 'local' or
// 'standard'; the plan's own clock lines the hours up with its periods.
export function typicalDay(readings, flows, zone, { months = null, days = 'all', clock = 'local' } = {}) {
  const { toLocal, toStandard } = findZone(zone);
  const toClock = clock === 'standard' ? toStandard : toLocal;
  const source = flows ?? readings;
  const slotMinutes = readings.minutes.reduce((longest, minutes) => Math.max(longest, minutes), 30);
  const slots = Array.from({ length: DAY / slotMinutes }, () => ({ import: 0, export: 0, minutes: 0 }));
  for (let i = 0; i < readings.start.length; i++) {
    const length = readings.minutes[i];
    const end = readings.start[i] + length;
    // An interval that spans two slots is shared between them by time.
    for (let at = readings.start[i]; at < end;) {
      const { month, weekday, minuteOfDay } = labelParts(toClock(at));
      const part = Math.min(end - at, slotMinutes - (minuteOfDay % slotMinutes));
      at += part;
      if (months !== null && !months.includes(month)) continue;
      const isWeekend = weekday === 0 || weekday === 6;
      if (days !== 'all' && isWeekend !== (days === 'weekends')) continue;
      const slot = slots[Math.floor(minuteOfDay / slotMinutes)];
      slot.import += (source.import[i] * part) / length;
      slot.export += (source.export[i] * part) / length;
      slot.minutes += part;
    }
  }
  const averages = (flow) => slots.map((slot) => (slot.minutes === 0 ? null : (slot[flow] * 60) / slot.minutes));
  return { slotMinutes, import: averages('import'), export: averages('export') };
}
