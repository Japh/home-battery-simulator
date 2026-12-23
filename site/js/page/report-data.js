// The small calculations behind the report's tables and charts.

import { runBattery } from '../battery.js';
import { createSchedule } from '../plan.js';
import { monthStart, typicalDay } from '../results.js';
import { DAY, timeZone, toLabel } from '../time.js';
import { capitalise, clockTime, date, dateRange, dateTime, duration, groupDigits, list, MONTHS, percent, shownDollars } from './format.js';
import { colourStep } from './plan-entry.js';
import { lengthsOf, periodLabels, PLAUSIBLE } from './meter-entry.js';
import { calculationIssueText, converterIssueText, dataIssueText, SET_ONE_ASIDE } from './words.js';

const DAY_CHOICES = { all: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekends: [0, 6] };

// kWh in each hour of the day, from average kW in slots of 30 or 60 minutes. null where there is no data.
export function hourly({ slotMinutes, import: bought, export: sent }) {
  const each = 60 / slotMinutes;
  const join = (slots) => Array.from({ length: 24 }, (_, hour) => {
    const parts = slots.slice(hour * each, (hour + 1) * each);
    return parts.includes(null) ? null : parts.reduce((sum, value) => sum + value, 0) / each;
  });
  return { import: join(bought), export: join(sent) };
}

// The rates of the chosen months and days as { from, to, rate, step }, or null if they are not all alike.
// `month` is 1 to 12, or null for the whole year.
export function ratesThroughDay(plan, month, days) {
  const schedule = createSchedule(plan, 'UTC'); // so that instants are the plan's own clock times
  const edges = [...new Set([0, ...plan.periods.flatMap(({ from, to }) => [from, to % 1440])])].sort((a, b) => a - b);
  let same = null;
  for (const one of month === null ? MONTHS.map((_, m) => m + 1) : [month]) {
    for (const weekday of DAY_CHOICES[days]) {
      const eighth = toLabel(2023, one, 8); // a whole week with no part carried over from the month before
      const midnight = eighth + ((weekday - new Date(eighth * 60000).getUTCDay() + 7) % 7) * 1440;
      const rates = edges.map((minute) => schedule.rateAt(midnight + minute));
      if (same && rates.some((rate, i) => rate !== same[i])) return null;
      same = rates;
    }
  }
  const prices = [...new Set([plan.baseRate, ...plan.periods.map(({ rate }) => rate)])].sort((a, b) => a - b);
  const parts = [];
  same.forEach((rate, i) => {
    const to = edges[i + 1] ?? 1440;
    if (parts.at(-1)?.rate === rate) parts.at(-1).to = to;
    else parts.push({ from: edges[i], to, rate, step: colourStep(prices, rate) });
  });
  return parts;
}

// The different rates of a plan whose rate stays the same all through each month.
export const ratesInUse = (plan) => [...new Set(MONTHS.flatMap((_, m) => (ratesThroughDay(plan, m + 1, 'all') ?? []).map(({ rate }) => rate)))];

// The days to start with: every day, unless the plan's rates depend on the day.
export function startingDays(plan) {
  return ratesThroughDay(plan, null, 'all') === null && ratesThroughDay(plan, null, 'weekdays') !== null ? 'weekdays' : 'all';
}

const known = new WeakMap(); // answer -> Map of what was worked out for it

function once(answer, key, work) {
  if (!known.has(answer)) known.set(answer, new Map());
  const results = known.get(answer);
  if (!results.has(key)) results.set(key, work());
  return results.get(key);
}

const flowsOf = (answer, quote) => once(answer, `flows ${quote.id}`, () => {
  const { exam, plan, efficiency } = answer.inputs;
  return runBattery(exam.readings, createSchedule(plan, exam.zone), quote, quote.best, efficiency);
});

// kWh in each hour with and without the battery: { without, withBattery, rates, peak }. `flow` is 'import' or
// 'export', and `peak` the hour in which the battery makes the most difference.
export function dayFigures(answer, quote, { month, days, flow }) {
  const { exam: { readings, zone }, plan } = answer.inputs;
  const options = { months: month === null ? null : [month], days, clock: plan.clock };
  const without = once(answer, `day ${month} ${days}`, () => hourly(typicalDay(readings, null, zone, options)))[flow];
  const withBattery = once(answer, `day ${month} ${days} ${quote.id}`, () => hourly(typicalDay(readings, flowsOf(answer, quote), zone, options)))[flow];
  let peak = 0;
  const difference = (hour) => Math.abs((without[hour] ?? 0) - (withBattery[hour] ?? 0));
  for (let hour = 1; hour < 24; hour++) if (difference(hour) > difference(peak)) peak = hour;
  return { without, withBattery, rates: ratesThroughDay(plan, month, days), peak };
}

export const hourText = (hour) => `${clockTime(hour * 60)} to ${clockTime((hour + 1) * 60)}`;

// The reading of one hour, for the text under the chart. `rateName` turns a rate into text.
export function describeHour({ without, withBattery, rates }, hour, flow, rateName) {
  if (without[hour] === null) return `${hourText(hour)}: no data.`;
  const at = rates?.find(({ from, to }) => from <= hour * 60 && to >= (hour + 1) * 60);
  const verb = flow === 'import' ? 'bought' : 'sent';
  return `${hourText(hour)}${at ? `, at ${rateName(at.rate)}` : ''}: ${without[hour].toFixed(2)} kWh ${verb} without the battery, ${withBattery[hour].toFixed(2)} kWh with it.`;
}

// { month, without, withBattery, saved, estimated } for each calendar month.
export function monthlySavings({ baseline, estimatedMonths }, { monthlyBills }) {
  return MONTHS.map((_, m) => ({
    month: m + 1, without: baseline.monthlyBills[m], withBattery: monthlyBills[m],
    saved: baseline.monthlyBills[m] - monthlyBills[m], estimated: estimatedMonths.includes(m + 1)
  }));
}

// Is any bill, with or without the battery, below zero in the whole dollars shown?
export const hasCredit = (months) => months.some(({ without, withBattery }) => shownDollars(Math.min(without, withBattery)) < 0);

// How much less, or more, power is bought from the grid with the battery.
export function lessBought({ baseline }, { energy }) {
  if (baseline.energy.import === 0) return 'With this battery you would still have bought no power from the grid.';
  const change = 1 - energy.import / baseline.energy.import;
  if (Math.abs(change) < 0.005) return 'With this battery you would have bought about the same amount of power from the grid.';
  return `With this battery you would have bought ${percent(Math.abs(change))} ${change > 0 ? 'less' : 'more'} power from the grid.`;
}

const READING_NAMES = { 5: '5-minute readings', 15: '15-minute readings', 30: 'half-hour readings', 60: 'hourly readings' };

// Sentences about how complete the data is.
export function describeQuality(exam) {
  const { missingMinutes, periodMinutes, intervals, estimatedIntervals } = exam.quality;
  const lengths = lengthsOf(exam.readings);
  const period = dateRange(...periodLabels(exam));
  const present = missingMinutes === 0
    ? `All ${groupDigits(intervals)} ${lengths.length === 1 ? READING_NAMES[lengths[0]] : 'readings'} from ${period} are present.`
    : `${capitalise(percent(missingMinutes / periodMinutes))} of readings from ${period} are missing. Missing readings are left out, not counted as zero.`;
  const estimates = estimatedIntervals === 0 ? 'None are estimates.'
    : `${capitalise(percent(estimatedIntervals / intervals))} are estimates or substitutes made by the meter company.`;
  return `${present} ${estimates}`;
}

// Far more power than a home uses, often because of the wrong column or unit.
export function implausibleTexts({ perDay }) {
  return ['import', 'export'].filter((flow) => perDay[flow] > PLAUSIBLE)
    .map((flow) => converterIssueText({ code: 'implausible-energy', flow, perDay: perDay[flow] }));
}

// What the file has before power bought and power sent are both there, or after. Taken from what buildReadings()
// says about the period.
export function leftOutTexts({ coverage, offsetMinutes, zone }, { before = true } = {}) {
  const [start, end] = periodLabels({ coverage, offsetMinutes, zone });
  const text = (minutes, side, label, day) => {
    const length = duration(minutes);
    const when = label % DAY === 0 ? date(day) : dateTime(label);
    return `${length} of readings ${side} ${when} ${length.startsWith('1 ') ? 'is' : 'are'} left out, because the file does not have both power bought and power sent then.`;
  };
  const { leftOut } = coverage;
  return [
    ...(before && leftOut.before > 0 ? [text(leftOut.before, 'before', start, start)] : []),
    ...(leftOut.after > 0 ? [text(leftOut.after, 'after', end, end - 1)] : [])
  ];
}

// Everything to know about the data behind an answer, or behind not having one. `found` is from
// checkMeterEntry(), `fileIssues` from reading the file, `resultIssues` from calculate() and `warnings` from convert().
export function dataNotes(found, fileIssues, resultIssues = [], warnings = []) {
  const { exam, solar, usesSolarStart, channels } = found;
  const inUse = new Set(channels.filter(({ role }) => role !== 'ignore' && role !== 'separate').map(({ id }) => id));
  // A channel that was empty from the start is not among those the person was asked about.
  const issues = fileIssues.filter(({ code, channel, nmi }) => channel === undefined || inUse.has(channel)
    || (code.startsWith('channel-') && channels.some((one) => one.id.startsWith(`${nmi},`))) || code === 'unit-not-used');
  const texts = [
    ...warnings.map(converterIssueText),
    ...(exam.readings ? [
      ...implausibleTexts(exam),
      usesSolarStart && `Readings before ${solar} are not used, because power sent to the grid is not recorded until then.`,
      ...leftOutTexts(exam, { before: !usesSolarStart }),
      ...resultIssues.map(calculationIssueText), ...exam.issues.map(dataIssueText)
    ] : []),
    ...issues.map(dataIssueText)
  ].filter(Boolean);
  return [...new Set(texts)];
}

const FROM_WHOM = 'Ask your retailer or network company for';

// What to do when there is no answer: { texts, wholeFile, channel }. wholeFile is whether to offer the other
// answer about solar, and channel the field of a meter that may be listed twice.
export function cannotRemedy({ exam, solar, solarRefused, channels }) {
  const nothing = { wholeFile: false, channel: null };
  const keep = 'then replace this one. Your plan and quote will stay.';
  if (exam.exportMissing) return { ...nothing, texts: [`${FROM_WHOM} a file that includes solar export, sometimes called feed-in or B1, ${keep}`] };
  if (solarRefused) {
    return {
      ...nothing, wholeFile: true,
      texts: [`You said solar was installed around ${solar}, so only the readings from then on are used, and they are not enough.`,
        'If solar was not installed then, use the whole file. If it was, try again once you have readings for a full year after it.']
    };
  }
  const twice = exam.issues.find(({ code }) => code === 'identical-meters');
  if (twice && twice.count * DAY * 2 >= exam.coverage.missingMinutes) {
    return { ...nothing, channel: channels.find(({ id }) => id === twice.channels.at(-1))?.field ?? null, texts: [`${dataIssueText(twice)} ${SET_ONE_ASIDE}`] };
  }
  return { ...nothing, texts: [`${FROM_WHOM} a complete file covering the last 12 months, ${keep}`] };
}

// How long a gap is. The times beside it say something else if the clocks changed in it.
export function gapLength({ start, end }, zoneName) {
  const { toLocal, offsetAt } = timeZone(zoneName);
  const length = duration(end - start);
  const shift = offsetAt(end) - offsetAt(start);
  if (shift === 0 || length === duration(Math.max(toLocal(end) - toLocal(start), 0))) return length;
  return `${length}, as clocks went ${shift > 0 ? 'forward' : 'back'}`;
}

// Months to compare with bills. A few hours at the edge of a file, such as those that a clock change or a
// different time zone leaves over, are not worth comparing.
export const billMonths = ({ months }) => months.filter(({ days }) => days >= 1);

const EDGE = 120; // minutes

// Is a month complete enough to match a bill? Up to two hours may be absent where the file starts or ends, as its
// days may be on another clock than the home's.
export function isWholeMonth({ year, month }, { coverage, zone }) {
  const [start, end] = [month, month + 1].map((one) => monthStart(timeZone(zone), year, one));
  const absent = Math.max(coverage.start - start, 0) + Math.max(end - coverage.end, 0);
  return absent <= EDGE && coverage.gaps.every((gap) => gap.end <= start || gap.start >= end);
}

// "June has 7% of its readings, July 16% and August 62%." Empty if every month is nearly complete.
export function describePoorMonths(shares) {
  const poor = shares.flatMap((share, m) => (share < 0.9 ? [{ name: MONTHS[m], share }] : []));
  if (poor.length === 0) return '';
  const [first, ...rest] = poor;
  return `${list([`${first.name} has ${percent(first.share)} of its readings`, ...rest.map(({ name, share }) => `${name} ${percent(share)}`)])}.`;
}

// Where the parts of one bar of the payback ruler start and end, in px. The parts are at least wide enough to be seen
// beside the post at the end of the warranty. A row that is open has no end, and leaves room for an arrowhead.
export function rulerBar({ warranty, until }, years, width) {
  const x = (year) => (year / years) * width;
  if (until === null) {
    const last = Math.min(x(warranty), width - 13); // the post stays clear of the arrowhead, which is 9 wide
    return { end: last, paid: last, ahead: null, still: last + 2 < width - 12 ? [last + 2, width - 12] : null, isOpen: true };
  }
  const end = x(warranty);
  const paid = until < warranty ? Math.max(Math.min(x(until), end - 6.5), 0) : end;
  return {
    end, paid, ahead: until < warranty ? [paid + 3, end] : null, still: until > warranty ? [end + 2, Math.max(x(until) - 1, end + 6)] : null, isOpen: false
  };
}

// The years to name under the ruler, as many as fit after "0 years": every 5 if a bar is open or there is little room.
export function axisYears({ years, isOpen }, width) {
  const step = isOpen || width < 500 ? 5 : 2;
  const named = [];
  let taken = 70; // the right-hand edge of the last name
  for (let year = step; year <= years; year += step) {
    const at = (year / years) * width;
    const start = at > width - 12 ? Math.min(at, width) - 18 : at - 9;
    if (start < taken) continue;
    taken = start + 26;
    named.push(year);
  }
  return named;
}

// Round numbers for an axis that covers the values and 0: about `count` steps.
export function ticks(low, high, count = 4) {
  const [from, to] = [Math.min(low, 0), Math.max(high, 0)];
  const rough = (to - from) / count || 1;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * size).find((one) => one >= rough * 0.999);
  const list_ = [];
  for (let i = Math.floor(from / step + 1e-9); i <= Math.ceil(to / step - 1e-9); i++) list_.push(Number((i * step).toPrecision(12)) + 0);
  return list_.length > 1 ? list_ : [0, step];
}
