import test from 'node:test';
import assert from 'node:assert/strict';
import { convert } from '../site/js/convert.js';
import { parseNem12 } from '../site/js/nem12.js';
import { clockTime, date, dateRange, middleCut, money, monthRange, payback, percent, shownDollars } from '../site/js/page/format.js';
import { billMonths, describePoorMonths, describeQuality, estimatesText, gapLength, hourly, isWholeMonth, leftOutTexts, monthlySavings, ratesThroughDay, startingDays, ticks } from '../site/js/page/report-data.js';
import { buildReadings, suggestRoles } from '../site/js/readings.js';
import { calculate } from '../site/js/results.js';
import { long, table } from './converter-data.js';
import { assertClose, fullCoverage, hourlyReadings, keep, period, PLAIN, planOf, readingsFrom, utc } from './helpers.js';

const plain = (text) => text.replaceAll('\u00A0', ' ');

test('whole dollars never show as minus zero', () => {
  assert.deepEqual([-0.4, 0.4, 1234.5, -0.6].map(shownDollars), [0, 0, 1235, -1]);
});

test('numbers read as people write them', () => {
  assert.equal(money(-1234.5), '−$1,235');
  assert.equal(money(-0.4), '$0');
  assert.equal(money(1e6, '£'), '£1,000,000');
  assert.deepEqual([0, 0.004, 0.5, 0.996, 1].map(percent), ['0%', 'less than 1%', '50%', '99%', '100%']);
  assert.deepEqual([0.5, 1, 8, 8.46, 30].map(payback).map(plain), ['less than a year', '1 year', '8 years', '8.5 years', 'more than 25 years']);
  assert.deepEqual([0, 750, 900, 1440].map(clockTime).map(plain), ['12 am', '12:30 pm', '3 pm', '12 am']);
});

test('dates do not depend on the zone of the computer', () => {
  assert.equal(date(utc('2025-01-01T00:00Z')), '1 January 2025');
  assert.equal(dateRange(utc('2025-01-01T00:00Z'), utc('2026-01-01T00:00Z'), { short: true }), '1 Jan to 31 Dec 2025');
});

test('a period fits on a button', () => {
  const range = (from, to) => monthRange(utc(`${from}T00:00Z`), utc(`${to}T00:00Z`));
  assert.equal(range('2025-01-01', '2026-01-01'), '2025');
  assert.equal(range('2025-01-02', '2026-01-01'), 'Jan to Dec 2025');
  assert.equal(range('2025-01-01', '2025-12-31'), 'Jan to Dec 2025');
  assert.equal(range('2025-03-04', '2025-03-06'), 'Mar 2025');
  assert.equal(range('2024-03-01', '2025-03-01'), 'Mar 2024 to Feb 2025');
});

test('long names are cut in the middle', () => {
  const cut = middleCut(`${'a'.repeat(80)}.csv`);
  assert.equal(cut.length, 60);
  assert.ok(cut.endsWith('.csv') && cut.includes('…'));
});

test('half hours become hours, and an unknown half makes the hour unknown', () => {
  const slots = new Array(48).fill(1);
  slots[3] = null;
  const { import: hours } = hourly({ slotMinutes: 30, import: slots, export: slots });
  assert.deepEqual(hours.slice(0, 3), [1, null, 1]);
});

test('rates are shown only if every chosen day has the same ones', () => {
  const plan = planOf(0.27, [period(0.44, 15, 21, { days: [1, 2, 3, 4, 5] })]);
  assert.equal(ratesThroughDay(plan, null, 'all'), null);
  assert.deepEqual(ratesThroughDay(plan, null, 'weekdays').map(({ to, rate, step }) => [to, rate, step]), [[900, 0.27, 1], [1260, 0.44, 4], [1440, 0.27, 1]]);
  assert.deepEqual([startingDays(plan), startingDays(planOf(0.3))], ['weekdays', 'all']);
  const night = ratesThroughDay(planOf(0.3, [period(0.1, 22, 6)]), 1, 'all');
  assert.deepEqual(night.map(({ to, rate }) => [to, rate]), [[360, 0.1], [1320, 0.3], [1440, 0.1]]);
  const summer = planOf(0.3, [period(0.5, 15, 21, { months: [1] })]);
  assert.deepEqual([null, 1, 2].map((month) => ratesThroughDay(summer, month, 'all')?.length), [undefined, 3, 1]);
  // A season is a list of months, which may not all have the same rates.
  assert.deepEqual([[1], [6, 7, 8], [12, 1, 2]].map((months) => ratesThroughDay(summer, months, 'all')?.length), [3, 1, undefined]);
});

test('poor months in words', () => {
  assert.equal(describePoorMonths([1, 1, 0.5, 1, 1, 0.07, 1, 1, 1, 1, 1, 1]), 'March has 50% of its readings and June 7%.');
});

test('axes use round steps and include zero', () => {
  assert.deepEqual(ticks(37, 82), [0, 25, 50, 75, 100]);
  assert.deepEqual(ticks(-5, 12), [-5, 0, 5, 10, 15]);
  assert.equal(ticks(0, 0)[0], 0);
  for (const [low, high] of [[0, 0.03], [-1200, 40], [0, 1999]]) {
    const marks = ticks(low, high);
    assert.ok(marks[0] <= low && marks.at(-1) >= high * 0.999 && marks.length < 9 && marks.includes(0));
  }
});

const YEAR = { start: utc('2024-12-31T14:00Z'), end: utc('2025-12-31T14:00Z') };

test('a share at the start of a sentence has a capital', () => {
  const exam = {
    coverage: YEAR, offsetMinutes: 600, zone: 'Australia/Brisbane', readings: { minutes: [30] },
    quality: { missingMinutes: 100, periodMinutes: 525600, intervals: 17000, estimatedIntervals: 5, notSaidIntervals: 0 }
  };
  const text = describeQuality(exam);
  assert.match(text, /^Less than 1% of readings from 1 January to 31 December 2025 are missing\./);
  assert.match(text, /\. Less than 1% are estimates/);
});

test('estimates are only ruled out where the file says so', () => {
  const say = (estimatedIntervals, notSaidIntervals) => estimatesText({ intervals: 1000, estimatedIntervals, notSaidIntervals });
  assert.equal(say(0, 0), 'None are estimates.');
  assert.equal(say(100, 0), '10% are estimates or substitutes made by the meter company.');
  assert.equal(say(0, 1000), 'The file does not show whether any of the readings used are estimates.');
  assert.equal(say(0, 250), 'For 25% of the readings, the file does not show whether they are estimates. None of the others are.');
  assert.equal(say(5, 995), 'Less than 1% are estimates or substitutes made by the meter company. For 99% of the readings, the file does not show whether they are estimates.');
});

test('a table says whether its readings are estimates only with a column for it, also once downloaded', () => {
  const said = (qualities, qualityColumn, heading = 'Quality') => {
    const rows = Array.from({ length: 48 }, (_, i) => `${1 + Math.floor(i / 24)}/07/2025,${i % 24}:00,1,${qualities[i % qualities.length]}`);
    const { nem12, issues } = convert(table(`Date,Time,kWh,${heading}`, ...rows), long({ qualityColumn }));
    const data = parseNem12(nem12);
    const { readings } = buildReadings(data, { roles: suggestRoles(data.channels), noExport: 'none' });
    // The calculation counts the same readings.
    const { dataQuality } = calculate({ readings, coverage: fullCoverage(readings), plan: planOf(0.3), zone: 'Australia/Hobart', quotes: [], efficiency: 1, ...PLAIN, wear: 0 });
    return [estimatesText(dataQuality), issues.length];
  };
  const unknown = 'The file does not show whether any of the readings used are estimates.';
  assert.deepEqual(said(['A'], null), [unknown, 0]);
  assert.deepEqual(said([''], 3), [unknown, 0]);
  assert.deepEqual(said(['?!'], 3), [unknown, 1]);
  assert.deepEqual(said(['A'], 3), ['None are estimates.', 0]);
  assert.deepEqual(said(['No'], 3, 'Estimated?'), ['None are estimates.', 0]);
  assert.deepEqual(said(['A', 'A', 'A', ''], 3), ['For 25% of the readings, the file does not show whether they are estimates. None of the others are.', 0]);
  assert.deepEqual(said(['E', 'A'], 3), ['50% are estimates or substitutes made by the meter company.', 0]);
});

test('data outside the period is reported', () => {
  const say = (before, after, options) => leftOutTexts({ coverage: { ...YEAR, leftOut: { before, after } }, offsetMinutes: 600, zone: 'Australia/Brisbane' }, options).map(plain);
  assert.deepEqual(say(0, 0), []);
  assert.deepEqual(say(517 * 1440, 1440), [
    '517 days of readings before 1 January 2025 are left out, because the file does not have both power bought and power sent then.',
    '1 day of readings after 31 December 2025 is left out, because the file does not have both power bought and power sent then.'
  ]);
  assert.equal(say(1440, 60, { before: false }).length, 1);
});

test('the length of a gap fits the times beside it when clocks change', () => {
  const length = (start, end, zone = 'Australia/Sydney') => plain(gapLength({ start: utc(start), end: utc(end) }, zone));
  // 6 April 2025, 2:30 am to 2:30 am an hour later.
  assert.equal(length('2025-04-05T15:30Z', '2025-04-05T16:30Z'), '1 hour, as clocks went back');
  assert.equal(length('2025-10-04T15:00Z', '2025-10-04T17:00Z'), '2 hours, as clocks went forward'); // 1 am to 4 am
  assert.equal(length('2025-10-04T15:00Z', '2025-10-04T17:00Z', 'Australia/Brisbane'), '2 hours');
  assert.equal(length('2025-03-01T13:00Z', '2025-04-20T14:00Z'), '50 days');
});

test('a month of the bills is complete if only the edges of the file are absent, by two hours at most', () => {
  const months = (zone, { gaps = [], cut = 0 } = {}) => {
    const hours = 365 * 24 - cut;
    const readings = readingsFrom(YEAR.start, 60, new Array(hours).fill(1));
    const coverage = { ...fullCoverage(readings), gaps };
    const exam = { zone, coverage, months: calculate({ readings, coverage, plan: planOf(0.3), zone, quotes: [], efficiency: 1, ...PLAIN, wear: 0 }).months };
    return billMonths(exam).map((month) => isWholeMonth(month, exam));
  };
  const all = new Array(12).fill(true);
  const but = (m) => all.map((_, i) => i !== m);
  assert.deepEqual(months('Australia/Brisbane'), all);
  assert.deepEqual(months('Australia/Sydney'), all); // January starts an hour late
  assert.deepEqual(months('Australia/Adelaide'), all);
  assert.deepEqual(months('Australia/Perth'), all); // December ends two hours early
  assert.deepEqual(months('Australia/Brisbane', { cut: 2 }), all);
  assert.deepEqual(months('Australia/Brisbane', { cut: 3 }), but(11));
  // Any other gap counts, however short.
  const start = utc('2025-05-10T00:00Z');
  assert.deepEqual(months('Australia/Sydney', { gaps: [{ start, end: start + 30 }] }), but(4));
});

test('lengths of readings are written with a hyphen', () => {
  const say = (minutes) => describeQuality({
    readings: readingsFrom(YEAR.start, minutes, [1, 1]), coverage: YEAR, offsetMinutes: 600, zone: 'Australia/Brisbane',
    quality: { missingMinutes: 0, periodMinutes: 60, intervals: 2, estimatedIntervals: 0, notSaidIntervals: 0 }
  });
  assert.deepEqual([5, 15, 30, 60].map((minutes) => /^All 2 (.*) from/.exec(plain(say(minutes)))?.[1]),
    ['5-minute readings', '15-minute readings', 'half-hour readings', 'hourly readings']);
});

test('a few hours of a month are not compared with a bill', () => {
  // On UTC+10, a year of whole days ends an hour into January on Sydney clocks.
  const readings = readingsFrom(YEAR.start, 60, new Array(365 * 24).fill(1));
  const options = { readings, coverage: fullCoverage(readings), plan: planOf(0.3), quotes: [], efficiency: 1, ...PLAIN, wear: 0 };
  const count = (zone) => {
    const { months } = calculate({ ...options, zone });
    return [months.length, billMonths({ months }).length];
  };
  assert.deepEqual(count('Australia/Sydney'), [13, 12]);
  assert.deepEqual(count('Australia/Brisbane'), [12, 12]);
});

test('monthly bills add up to the yearly ones, with credits and an estimated month', () => {
  // Solar is sent only from October to March, which makes those bills negative. June has no data.
  const summer = (date) => date.getUTCMonth() < 3 || date.getUTCMonth() > 8;
  const readings = keep(hourlyReadings('2025-01-01', '2026-01-01', () => ({ 19: 3 }), (date) => ({ 12: summer(date) ? 60 : 6 })), (date) => date.getUTCMonth() !== 5);
  const quotes = [{ id: '1', name: 'Quote 1', price: 5000, capacity: 5, power: 5, warrantyYears: 10 }];
  const result = calculate({ readings, coverage: fullCoverage(readings), plan: planOf(0.3), zone: 'UTC', quotes, efficiency: 0.9, ...PLAIN, wear: 0 });
  const [quote] = result.quotes;
  const figures = quote.strategies[quote.best];
  const months = monthlySavings(result, figures);
  const total = (field) => months.reduce((sum, month) => sum + month[field], 0);
  assertClose(assert, total('without'), result.baseline.annualBill, 'without');
  assertClose(assert, total('withBattery'), figures.annualBill, 'with');
  assertClose(assert, total('saved'), figures.annualSavings, 'saved');
  assert.ok(months[0].without < 0 && months[0].withBattery < months[0].without && months[6].withBattery > 0);
  assert.deepEqual(months.filter(({ estimated }) => estimated).map(({ month }) => month), [6]);
});

