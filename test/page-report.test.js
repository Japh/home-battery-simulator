import test from 'node:test';
import assert from 'node:assert/strict';
import { clockTime, date, dateRange, middleCut, money, payback, percent } from '../site/js/page/format.js';
import { billMonths, describeHour, describePoorMonths, describeQuality, gapLength, hourly, isWholeMonth, leftOutTexts, lessBought, ratesThroughDay, startingDays, ticks } from '../site/js/page/report-data.js';
import { calculate } from '../site/js/results.js';
import { fullCoverage, period, planOf, readingsFrom, utc } from './helpers.js';

const plain = (text) => text.replaceAll('\u00A0', ' ');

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
});

test('an hour reads as a sentence, with one rate only', () => {
  const flat = new Array(24).fill(1);
  const figures = { without: flat, withBattery: flat.map((_, hour) => (hour === 2 ? null : 0.5)), rates: [{ from: 0, to: 930, rate: 0.1 }, { from: 930, to: 1440, rate: 0.4 }] };
  assert.equal(plain(describeHour(figures, 3, 'import', () => '10c')), '3 am to 4 am, at 10c: 1.00 kWh bought without the battery, 0.50 kWh with it.');
  assert.doesNotMatch(describeHour(figures, 15, 'export', () => '10c'), /10c/); // the rate changes at 3:30 pm
  assert.match(describeHour({ ...figures, without: new Array(24).fill(null) }, 3, 'import', () => ''), /no data\.$/);
});

test('power bought and poor months in words', () => {
  const bought = (without, withIt) => lessBought({ baseline: { energy: { import: without } } }, { energy: { import: withIt } });
  assert.match(bought(100, 43), /57% less/);
  assert.match(bought(100, 110), /10% more/);
  assert.match(bought(0, 0), /no power/);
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
    quality: { missingMinutes: 100, periodMinutes: 525600, intervals: 17000, estimatedIntervals: 5 }
  };
  const text = describeQuality(exam);
  assert.match(text, /^Less than 1% of readings from 1 January to 31 December 2025 are missing\./);
  assert.match(text, /\. Less than 1% are estimates/);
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
    const exam = { zone, coverage, months: calculate({ readings, coverage, plan: planOf(0.3), zone, quotes: [], efficiency: 1, wear: 0 }).months };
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
    quality: { missingMinutes: 0, periodMinutes: 60, intervals: 2, estimatedIntervals: 0 }
  });
  assert.deepEqual([5, 15, 30, 60].map((minutes) => /^All 2 (.*) from/.exec(plain(say(minutes)))?.[1]),
    ['5-minute readings', '15-minute readings', 'half-hour readings', 'hourly readings']);
});

test('a few hours of a month are not compared with a bill', () => {
  // On UTC+10, a year of whole days ends an hour into January on Sydney clocks.
  const readings = readingsFrom(YEAR.start, 60, new Array(365 * 24).fill(1));
  const options = { readings, coverage: fullCoverage(readings), plan: planOf(0.3), quotes: [], efficiency: 1, wear: 0 };
  const count = (zone) => {
    const { months } = calculate({ ...options, zone });
    return [months.length, billMonths({ months }).length];
  };
  assert.deepEqual(count('Australia/Sydney'), [13, 12]);
  assert.deepEqual(count('Australia/Brisbane'), [12, 12]);
});
