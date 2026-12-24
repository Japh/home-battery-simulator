import test from 'node:test';
import assert from 'node:assert/strict';
import { InputError } from '../site/js/errors.js';
import { ESTIMATED, NOT_SAID } from '../site/js/readings.js';
import { calculate, typicalDay } from '../site/js/results.js';
import { assertClose, fullCoverage, hourlyReadings, keep, period, PLAIN, planOf, readingsFrom, utc } from './helpers.js';

const quoteOf = (rest = {}) => ({ id: 'q1', name: 'Quote', price: 1000, capacity: 1, power: 1, warrantyYears: 10, ...rest });

function results(readings, plan, quotes = [quoteOf()], rest = {}) {
  return calculate({ readings, coverage: fullCoverage(readings), plan, zone: 'UTC', quotes, efficiency: 1, ...PLAIN, wear: 0, ...rest });
}

const solarYear = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 18: 1 }), () => ({ 12: 2 }));

test('bills and savings on a flat rate, worked by hand', () => {
  // Each day imports 1 kWh and exports 2: 0.30 - 0.10 = 0.20. A year of 365.25 days costs 73.05,
  // plus 365.25 for supply. 1 kWh stored gives back 0.8: 0.2 x 0.30 - 1 x 0.05 = 0.01 a day.
  const { baseline, quotes, strategies, issues } = results(solarYear, planOf(0.3), undefined, { efficiency: 0.8 });
  assertClose(assert, baseline.annualBill, 438.3);
  assertClose(assert, baseline.energy.import, 365.25);
  assertClose(assert, baseline.energy.export, 730.5);
  assertClose(assert, baseline.monthlyBills[0], 1.2 * 31);
  assertClose(assert, baseline.monthlyBills[1], 1.2 * 28.25);
  assert.deepEqual(strategies, ['any']);
  assert.deepEqual(issues, []);
  const { best, strategies: { any } } = quotes[0];
  assert.equal(best, 'any');
  assertClose(assert, any.annualBill, 1.01 * 365.25);
  assertClose(assert, any.annualSavings, 0.19 * 365.25);
  assertClose(assert, any.monthlyBills[3], 1.01 * 30);
  assertClose(assert, any.payback, 1000 / (0.19 * 365.25));
  assertClose(assert, any.warrantySavings, 1.9 * 365.25);
  assertClose(assert, any.gain, 1.9 * 365.25 - 1000);
  assertClose(assert, any.breakEvenPrice, 1.9 * 365.25);
  // A day: 1 stored, 0.8 delivered, 0.2 lost, 0.2 imported, 1 exported.
  for (const [flow, daily] of Object.entries({ import: 0.2, export: 1, solarCharge: 1, gridCharge: 0, delivered: 0.8, losses: 0.2 })) {
    assertClose(assert, any.energy[flow], daily * 365.25, flow);
  }
});

test('two rates without solar: only grid charging saves', () => {
  // 3 kWh at 18:00 at 0.50 costs 1.50 a day. 2 kWh bought at 16:00 for 0.40 gives back 1.6, and
  // the other 1.4 costs 0.70: 1.10 a day, saving 0.40.
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 18: 3 }));
  const { quotes: [quote], strategies } = results(readings, planOf(0.2, [period(0.5, 17, 21)]), [quoteOf({ capacity: 2, power: 2 })], { efficiency: 0.8 });
  assert.deepEqual(strategies, ['any', 'highest', 'grid']);
  assert.deepEqual(Object.keys(quote.strategies), strategies);
  assert.equal(quote.best, 'grid');
  assert.equal(quote.strategies.any.annualSavings, 0);
  assert.equal(quote.strategies.any.payback, null);
  assert.equal(quote.strategies.any.breakEvenPrice, null);
  assert.equal(quote.strategies.any.gain, -1000);
  assertClose(assert, quote.strategies.grid.annualSavings, 0.4 * 365.25);
  assertClose(assert, quote.strategies.grid.energy.gridCharge, 2 * 365.25);
});

test('power the battery uses itself adds to the bills of a home it does nothing for', () => {
  // 100 W is 2.4 kWh a day, at 0.30 or 0.72. A quote with no capacity uses it too.
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 18: 1 }));
  for (const capacity of [1, 0]) {
    const { any } = results(readings, planOf(0.3), [quoteOf({ capacity })], { ownUse: 100 }).quotes[0].strategies;
    assertClose(assert, any.annualSavings, -0.72 * 365.25);
    assertClose(assert, any.energy.ownBought, 2.4 * 365.25);
    assert.deepEqual([any.payback, any.breakEvenPrice], [null, null]);
  }
});

test('import and export are not netted, even within an interval', () => {
  // 2 in and 2 out in the same hour cost 2 x 0.30 - 2 x 0.05 = 0.50, not 0.
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 12: 2 }), () => ({ 12: 2 }));
  assertClose(assert, results(readings, planOf(0.3, [], { supplyPerDay: 0 })).baseline.annualBill, 0.5 * 365.25);
});

test('a battery with no capacity saves exactly 0', () => {
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 7: 0.123, 18: 1.7 }), () => ({ 12: 2.31 }));
  const { baseline, quotes } = results(readings, planOf(0.31, [period(0.17, 0, 6), period(0.53, 17, 21)]), [quoteOf({ capacity: 0 })], { efficiency: 0.9 });
  for (const figures of Object.values(quotes[0].strategies)) {
    assert.equal(figures.annualBill, baseline.annualBill);
    assert.equal(figures.annualSavings, 0);
    assert.equal(figures.payback, null);
  }
  assert.equal(quotes[0].best, 'any'); // a tie goes to the first
});

test('storing energy that is worth the same either way saves exactly 0, not a rounding error', () => {
  // Each day's 0.7 kWh of solar is used up by evening, so nothing is left in the battery at the end.
  const readings = hourlyReadings('2025-01-01', '2026-01-01', (date) => ({ 18: 1.1 + 0.1 * date.getUTCDay() }), () => ({ 12: 0.7 }));
  const { any } = results(readings, planOf(0.31, [], { exportRate: 0.31 })).quotes[0].strategies;
  assert.equal(any.annualSavings, 0);
  assert.equal(any.payback, null);
});

test('an 18 month period weighs each season once', () => {
  // 1 kWh a day from January to June, 2 from July to December, with the second half seen twice.
  const readings = hourlyReadings('2024-07-01', '2026-01-01', (date) => ({ 18: date.getUTCMonth() < 6 ? 1 : 2 }));
  // January to June is 31 + 28.25 + 31 + 30 + 31 + 30 = 181.25 days; the rest is 184.
  assertClose(assert, results(readings, planOf(0.3)).baseline.energy.import, 181.25 + 2 * 184);
});

test('part months count by their days of data', () => {
  // July has only its last 10 days, at 3 kWh a day, so a whole July is 93.
  const readings = hourlyReadings('2024-07-22', '2025-07-01', (date) => ({ 18: date.getUTCMonth() === 6 ? 3 : 1 }));
  assertClose(assert, results(readings, planOf(0.3)).baseline.energy.import, 365.25 - 31 + 93);
});

// Daily kWh by month in 2025, 1 unless given, using only the readings that pass a test.
function yearlyImport(kwhByMonth, test) {
  const readings = keep(hourlyReadings('2025-01-01', '2026-01-01', (date) => ({ 18: kwhByMonth[date.getUTCMonth() + 1] ?? 1 })), test);
  const { baseline, issues, estimatedMonths } = results(readings, planOf(0.3), []);
  // The months always add up to the year.
  assertClose(assert, baseline.monthlyBills.reduce((a, b) => a + b), baseline.annualBill, 'sum of months');
  assert.deepEqual(issues, [{ code: 'thin-months', months: estimatedMonths }]);
  return { energy: baseline.energy.import, bills: baseline.monthlyBills, estimatedMonths };
}

test('a thin month is filled from the months either side, not from its own few days', () => {
  // June has 6 days at 100 kWh. May has 2 a day and July 5, so June counts as 3.5.
  const { energy, bills, estimatedMonths } = yearlyImport({ 5: 2, 6: 100, 7: 5 }, (date) => date.getUTCMonth() !== 5 || date.getUTCDate() <= 6);
  assert.deepEqual(estimatedMonths, [6]);
  assertClose(assert, energy, 365.25 + 1 * 31 + 2.5 * 30 + 4 * 31);
  assertClose(assert, bills[5], (3.5 * 0.3 + 1) * 30);
});

test('a month with exactly 7 days is not thin', () => {
  const readings = keep(hourlyReadings('2025-01-01', '2026-01-01', (date) => ({ 18: date.getUTCMonth() === 5 ? 4 : 1 })),
    (date) => date.getUTCMonth() !== 5 || date.getUTCDate() <= 7);
  const { baseline, estimatedMonths } = results(readings, planOf(0.3), []);
  assert.deepEqual(estimatedMonths, []);
  assertClose(assert, baseline.energy.import, 365.25 + 3 * 30);
});

test('two thin months in a row step evenly between their neighbours', () => {
  // May 2 a day, August 5: June is 3 and July 4.
  const { energy, bills, estimatedMonths } = yearlyImport({ 5: 2, 8: 5 }, (date) => date.getUTCMonth() !== 5 && date.getUTCMonth() !== 6);
  assert.deepEqual(estimatedMonths, [6, 7]);
  assertClose(assert, bills[5], (3 * 0.3 + 1) * 30);
  assertClose(assert, bills[6], (4 * 0.3 + 1) * 31);
  assertClose(assert, energy, 365.25 + 1 * 31 + 2 * 30 + 3 * 31 + 4 * 31);
});

test('thin months go round from December to January', () => {
  // November 2 a day, February 5: December is 3 and January 4.
  const { energy, bills, estimatedMonths } = yearlyImport({ 11: 2, 2: 5 }, (date) => date.getUTCMonth() !== 11 && date.getUTCMonth() !== 0);
  assert.deepEqual(estimatedMonths, [1, 12]);
  assertClose(assert, bills[11], (3 * 0.3 + 1) * 31);
  assertClose(assert, bills[0], (4 * 0.3 + 1) * 31);
  assertClose(assert, energy, 365.25 + 1 * 30 + 2 * 31 + 3 * 31 + 4 * 28.25);
});

test('one good month stands for the whole year', () => {
  const { energy } = yearlyImport({ 3: 2 }, (date) => date.getUTCMonth() === 2);
  assertClose(assert, energy, 2 * 365.25);
});

test('if every month is thin the average day is used, with no bills by month', () => {
  // 6 days of January at 2 kWh and 5 of February at 1: 17 kWh in 11 days.
  const readings = hourlyReadings('2025-01-26', '2025-02-06', (date) => ({ 18: date.getUTCMonth() === 0 ? 2 : 1 }));
  const { baseline, issues, estimatedMonths } = results(readings, planOf(0.3), []);
  assertClose(assert, baseline.energy.import, (17 / 11) * 365.25);
  assertClose(assert, baseline.annualBill, ((17 * 0.3) / 11 + 1) * 365.25);
  assert.deepEqual(baseline.monthlyBills, new Array(12).fill(null));
  assert.deepEqual(estimatedMonths, []);
  assert.deepEqual(issues, [{ code: 'thin-months', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }]);
});

test('an 11 month file on UTC+10 is not thrown out by one local hour of December', () => {
  // January to November 2025 on UTC+10, seen in Sydney. Each day stores 1 kWh and saves $1.
  const start = utc('2024-12-31T14:00Z');
  const hours = Array.from({ length: 334 * 24 }, (_, i) => i % 24);
  const readings = readingsFrom(start, 60, hours.map((hour) => (hour === 18 ? 1 : 0)), hours.map((hour) => (hour === 12 ? 1 : 0)));
  const { quotes, estimatedMonths, months } = results(readings, planOf(1, [], { exportRate: 0 }), undefined, { zone: 'Australia/Sydney' });
  assert.deepEqual(estimatedMonths, [12]);
  assert.equal(months.at(-1).days, 1 / 24);
  // Local January lacks its first hour, April has an extra hour and October one less, so their
  // daily averages are 31 / (743 / 24), 30 / (721 / 24) and 31 / (743 / 24). December lies halfway
  // between November, at 1, and January.
  const january = (31 * 24) / 743;
  const expected = january * 31 + 28.25 + 31 + ((30 * 24) / 721) * 30 + 31 + 30 + 31 + 31 + 30 + january * 31 + 30 + ((1 + january) / 2) * 31;
  assertClose(assert, quotes[0].strategies.any.annualSavings, expected);
  assert.ok(Math.abs(expected - 365.25) < 0.1);
});

test('intervals containing a rate change are reported', () => {
  const { issues } = results(solarYear, planOf(0.2, [period(0.5, 17.5, 21)]));
  assert.deepEqual(issues, [{ code: 'rate-changes-inside-intervals', count: 365, of: 8760 }]);
});

test('data quality is measured for the verdict', () => {
  // The last 6 days of January and all the other months but December, which has exactly 7 days.
  const readings = hourlyReadings('2025-01-26', '2025-12-08', () => ({ 18: 1 }));
  readings.estimated.fill(ESTIMATED, 0, 5);
  readings.estimated.fill(NOT_SAID, 5, 12);
  const coverage = { ...fullCoverage(readings), missingMinutes: 120 };
  assert.deepEqual(results(readings, planOf(0.3), [], { coverage }).dataQuality, {
    periodMinutes: 316 * 1440, // 365 days less 25 in January and 24 in December
    missingMinutes: 120,
    intervals: 316 * 24,
    estimatedIntervals: 5,
    notSaidIntervals: 7,
    thinMonths: [1],
    exportMissing: false
  });
});

// Stores 1 kWh of solar worth nothing and uses it in place of 1 kWh at $1, every day.
const YEARLY = 365.25;
function savingsCase(years, warrantyYears, wear) {
  const plan = planOf(1, [], { exportRate: 0 });
  return results(solarYear, plan, [quoteOf({ price: years * YEARLY, warrantyYears })], { wear }).quotes[0].strategies.any;
}

test('payback without wear is price over savings', () => {
  assertClose(assert, savingsCase(3.5, 10, 0).annualSavings, YEARLY);
  assertClose(assert, savingsCase(3.5, 10, 0).payback, 3.5);
  assert.equal(savingsCase(0, 10, 0).payback, 0);
});

test('payback with wear', () => {
  // At 10% the years save 1, 0.9, 0.81, ... of the first.
  assertClose(assert, savingsCase(0.5, 10, 0.1).payback, 0.5);
  assertClose(assert, savingsCase(1.9 + 0.405, 10, 0.1).payback, 2.5);
  assertClose(assert, savingsCase(2.71, 10, 0.1).payback, 3);
  // They can never add up to more than 1 / 0.1 = 10 years' worth.
  assert.equal(savingsCase(10.001, 10, 0.1).payback, null);
  assert.ok(savingsCase(9.9, 10, 0.1).payback > 40); // 0.9^43 is about 0.01
  // At 100% only the first year saves anything.
  assertClose(assert, savingsCase(0.75, 10, 1).payback, 0.75);
  assert.equal(savingsCase(1.01, 10, 1).payback, null);
});

test('savings over a warranty with wear and part of a year', () => {
  assertClose(assert, savingsCase(2, 2.5, 0.1).warrantySavings, (1 + 0.9 + 0.5 * 0.81) * YEARLY);
  assertClose(assert, savingsCase(2, 2.5, 0.1).gain, 0.305 * YEARLY);
  assertClose(assert, savingsCase(2, 0.5, 0.1).warrantySavings, 0.5 * YEARLY);
  assertClose(assert, savingsCase(2, 2.5, 0).warrantySavings, 2.5 * YEARLY);
  assertClose(assert, savingsCase(2, 5, 1).warrantySavings, YEARLY);
  assertClose(assert, savingsCase(2, 10, 1e-12).warrantySavings, 10 * YEARLY);
});

test('quotes are ranked by gain over their own warranties, ties in the order given', () => {
  // Savings are 365.25 a year whatever the size. Gains: 3652.5 - 3000 = 652.5; 5 x 365.25 - 1000
  // = 826.25; 3652.5 - 5000 is a loss; the last ties with the first.
  const quotes = [
    quoteOf({ id: 'a', price: 3000 }), quoteOf({ id: 'b', price: 1000, warrantyYears: 5 }),
    quoteOf({ id: 'c', price: 5000 }), quoteOf({ id: 'd', price: 3000 })
  ];
  const { ranking } = results(solarYear, planOf(1, [], { exportRate: 0 }), quotes);
  assert.deepEqual(ranking, ['b', 'a', 'd', 'c']);
});

test('real months use local time and count the hours lost and gained by clock changes', () => {
  // Hourly, 1 kWh each, for local 1 April to 1 November 2025 in Sydney. April has 30 x 24 + 1
  // hours and October 31 x 24 - 1. Daylight saving puts 1 April at 13:00Z and 1 November too.
  const start = utc('2025-03-31T13:00Z');
  const readings = readingsFrom(start, 60, new Array((utc('2025-10-31T13:00Z') - start) / 60).fill(1));
  const { months } = results(readings, planOf(0.3), [], { zone: 'Australia/Sydney' });
  assert.deepEqual(months.map(({ year, month }) => [year, month]), [4, 5, 6, 7, 8, 9, 10].map((month) => [2025, month]));
  assert.deepEqual(months[0], { year: 2025, month: 4, import: 721, export: 0, days: 721 / 24, coverage: 1 });
  assert.equal(months[6].import, 743);
  assert.equal(months[6].coverage, 1);
});

test('an interval that runs into the next month is shared between them', () => {
  // Hourly from half past, 1 kWh each, for all of January to March 2025 and half an hour either side.
  const readings = readingsFrom(utc('2024-12-31T23:30Z'), 60, new Array(90 * 24 + 1).fill(1));
  const { months } = results(readings, planOf(0.3), []);
  assert.deepEqual(months.map(({ month, import: kwh, coverage }) => [month, kwh, coverage]),
    [[12, 0.5, 0.5 / 744], [1, 744, 1], [2, 672, 1], [3, 744, 1], [4, 0.5, 0.5 / 720]]);
});

test('a month that starts at a midnight the clocks skip', () => {
  // In Asuncion, 1 October 2023 began at 01:00, 04:00Z, and so had 743 hours. November began at 03:00Z.
  const readings = readingsFrom(utc('2023-10-01T03:00Z'), 60, new Array(745).fill(1));
  const { months } = results(readings, planOf(0.3), [], { zone: 'America/Asuncion' });
  assert.deepEqual(months.map(({ month, import: kwh }) => [month, kwh]), [[9, 1], [10, 743], [11, 1]]);
  assert.equal(months[1].coverage, 1);
});

test('strategies that differ by cents are not a tie', () => {
  // 1 kWh a day moved from 0.2001 to 0.20 saves 3.65 cents a year. The others save nothing.
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 18: 1 }));
  const [quote] = results(readings, planOf(0.2, [period(0.2001, 17, 21)])).quotes;
  assertClose(assert, quote.strategies.grid.annualSavings, 0.036525);
  assert.equal(quote.best, 'grid');
});

test('the same month of different years is kept apart, with its coverage', () => {
  const readings = hourlyReadings('2024-12-17', '2026-01-01', () => ({ 18: 1 }), () => ({ 12: 2 }));
  const { months } = results(readings, planOf(0.3), []);
  assert.equal(months.length, 13);
  assert.deepEqual(months[0], { year: 2024, month: 12, import: 15, export: 30, days: 15, coverage: 15 / 31 });
  assert.deepEqual(months[12], { year: 2025, month: 12, import: 31, export: 62, days: 31, coverage: 1 });
});

test('a typical day averages kW by local time, month and kind of day', () => {
  // 7 March 2025 is a Friday. Its half hours use 1 kWh (2 kW), Saturday's 2 kWh (4 kW).
  const readings = readingsFrom(utc('2025-03-07T00:00Z'), 30, Array.from({ length: 96 }, (_, i) => (i < 48 ? 1 : 2)));
  const day = (options) => typicalDay(readings, null, 'UTC', options);
  assert.equal(day().slotMinutes, 30);
  assert.deepEqual(day().import, new Array(48).fill(3));
  assert.deepEqual(day({ months: [3], days: 'weekdays' }).import, new Array(48).fill(2));
  assert.deepEqual(day({ months: null, days: 'weekends' }).import, new Array(48).fill(4));
  assert.deepEqual(day({ months: [4], days: 'all' }).export, new Array(48).fill(null));
});

test('typical day slots hold several short intervals or one long one, and can be empty', () => {
  // Six 5 minute readings from 08:00 of 0.1 kWh each are 0.6 kWh in half an hour: 1.2 kW.
  const short = typicalDay(readingsFrom(utc('2025-03-07T08:00Z'), 5, new Array(6).fill(0.1)), null, 'UTC');
  assert.equal(short.import.length, 48);
  assertClose(assert, short.import[16], 1.2);
  assert.equal(short.import.filter((value) => value !== null).length, 1);
  const long = typicalDay(readingsFrom(utc('2025-03-07T08:00Z'), 60, [3]), null, 'UTC');
  assert.equal(long.slotMinutes, 60);
  assert.equal(long.import.length, 24);
  assert.equal(long.import[8], 3);
});

test('a typical day uses local time and the flows it is given', () => {
  // 21:00Z on Friday is 08:00 on Saturday in Sydney during daylight saving.
  const readings = readingsFrom(utc('2025-03-07T21:00Z'), 60, [3]);
  const flows = { import: new Float64Array([1]), export: new Float64Array([2]) };
  const day = typicalDay(readings, flows, 'Australia/Sydney', { months: null, days: 'weekends' });
  assert.equal(day.import[8], 1);
  assert.equal(day.export[8], 2);
});

test('typical day hours follow the clock asked for', () => {
  // 21:00Z on Friday 7 March 2025 is 08:00 on Saturday in Sydney, but 07:00 on the standard clock.
  const readings = readingsFrom(utc('2025-03-07T21:00Z'), 60, [3]);
  assert.equal(typicalDay(readings, null, 'Australia/Sydney', { clock: 'local' }).import[8], 3);
  const standard = typicalDay(readings, null, 'Australia/Sydney', { clock: 'standard' });
  assert.equal(standard.import[7], 3);
  assert.equal(standard.import[8], null);
});

test('typical day intervals that span two slots are shared by time', () => {
  // 3 kWh from 08:30 and 5 kWh from 09:30. 08:00 gets 1.5 kWh in half an hour, 3 kW; 09:00 gets 1.5
  // and 2.5 in an hour, 4 kW; 10:00 gets 2.5 in half an hour, 5 kW. Exports are half of that.
  const day = typicalDay(readingsFrom(utc('2025-03-07T08:30Z'), 60, [3, 5], [1.5, 2.5]), null, 'UTC');
  assert.deepEqual(day.import.slice(7, 12), [null, 3, 4, 5, null]);
  assert.deepEqual(day.export.slice(7, 12), [null, 1.5, 2, 2.5, null]);
  // An hour over midnight from Friday to Saturday counts half on each.
  const late = readingsFrom(utc('2025-03-07T23:30Z'), 60, [3]);
  assert.deepEqual([23, 0].map((hour) => typicalDay(late, null, 'UTC', { days: 'weekdays' }).import[hour]), [3, null]);
  assert.deepEqual([23, 0].map((hour) => typicalDay(late, null, 'UTC', { days: 'weekends' }).import[hour]), [null, 3]);
});

test('missing or malformed quotes, plans and zones are refused, not crashed on', () => {
  const run = (rest) => () => calculate({ readings: solarYear, coverage: fullCoverage(solarYear), plan: planOf(0.3), zone: 'UTC', quotes: [], efficiency: 1, ...PLAIN, wear: 0, ...rest });
  const refuses = (code) => (error) => error instanceof InputError && error.code === code;
  assert.throws(run({ quotes: undefined }), refuses('quotes-invalid'));
  assert.throws(run({ quotes: null }), refuses('quotes-invalid'));
  assert.throws(run({ quotes: [quoteOf(), null] }), (error) => refuses('quote-malformed')(error) && error.details.index === 1);
  for (const plan of [undefined, null, 'text', {}, { ...planOf(0.3), periods: [null] }]) assert.throws(run({ plan }), refuses('plan-invalid'));
  assert.throws(run({ zone: 'Mars/Base' }), refuses('zone-invalid'));
  assert.throws(() => typicalDay(solarYear, null, undefined), refuses('zone-invalid'));
});

test('numbers out of range are refused', () => {
  const refuses = (code, field) => (error) => error instanceof InputError && error.code === code && error.details.field === field;
  const run = (quote, rest) => () => results(solarYear, planOf(0.3), [quoteOf(quote)], rest);
  for (const field of ['price', 'capacity', 'power']) {
    for (const value of [-1, NaN, Infinity]) assert.throws(run({ [field]: value }), refuses('number-invalid', field));
  }
  for (const value of [0, -1, NaN]) assert.throws(run({ warrantyYears: value }), refuses('number-invalid', 'warrantyYears'));
  for (const value of [0, 1.1, NaN]) assert.throws(run({}, { efficiency: value }), refuses('number-invalid', 'efficiency'));
  for (const value of [-0.1, 1.1, NaN]) assert.throws(run({}, { wear: value }), refuses('number-invalid', 'wear'));
  assert.throws(() => results(solarYear, planOf(-0.3)), refuses('plan-invalid'));
  assert.throws(() => results(readingsFrom(0, 60, []), planOf(0.3), [], { coverage: {} }), refuses('no-readings'));
});
