import test from 'node:test';
import assert from 'node:assert/strict';
import { runBattery } from '../site/js/battery.js';
import { billParts, daysTogether, drawnDays, examineBattery, KNOWN, NO_READINGS, OUTSIDE, SKIPPED } from '../site/js/detail.js';
import { createSchedule } from '../site/js/plan.js';
import { averageDay, calculate, typicalDay } from '../site/js/results.js';
import { DAY } from '../site/js/time.js';
import { assertClose, fullCoverage, hourlyReadings, keep, period, PLAIN, planOf, readingsFrom, utc } from './helpers.js';

const total = (list) => list.reduce((sum, value) => sum + value, 0);
const dayOf = (text) => utc(`${text}T00:00Z`) / DAY;

// Coverage with the gaps between the readings, as buildReadings() gives it.
function coverageOf(readings) {
  const coverage = fullCoverage(readings);
  let last = coverage.start;
  readings.start.forEach((start, i) => {
    if (start > last) coverage.gaps.push({ start: last, end: start });
    coverage.missingMinutes += start - last;
    last = start + readings.minutes[i];
  });
  return coverage;
}

const TWO_RATES = planOf(0.27, [period(0.44, 15, 21, { name: 'Peak' })]);
const BATTERY = { capacity: 5, power: 2 };

function examine(readings, { plan = TWO_RATES, zone = 'UTC', battery = BATTERY, strategy = 'any', efficiency = 0.9 } = {}) {
  return examineBattery({ readings, coverage: coverageOf(readings), plan, zone, battery, strategy, efficiency, ...PLAIN });
}

const home = (from = '2025-01-01', to = '2026-01-01') => hourlyReadings(from, to, (date) => ({ 7: 0.8, 18: 1.5 + date.getUTCDate() / 20, 19: 2 }),
  (date) => ({ 11: 1 + (date.getUTCDate() % 5), 12: 2 }));

const FLOWS = ['any', 'highest', 'grid'];

test('the parts of a bill add up to the annual bill, without and with the battery', () => {
  const plans = {
    flat: planOf(0.3),
    'two rates': TWO_RATES,
    'seasons and names': planOf(0.2, [
      period(0.5, 15, 21, { name: 'Peak', days: [1, 2, 3, 4, 5], months: [6, 7, 8] }), period(0.4, 15, 21, { name: 'Peak', months: [12, 1, 2] }), period(0.1, 22, 6, { name: 'Night' })
    ]),
    'no time left over': planOf(0.9, [period(0.3, 0, 12, { name: 'Morning' }), period(0.4, 12, 24, { name: 'Rest' })]),
    free: planOf(0, [], { exportRate: 0, supplyPerDay: 0 })
  };
  const files = {
    'a year': home(), '14 months': home('2024-11-01'), 'a thin month': keep(home(), (date) => date.getUTCMonth() !== 5 || date.getUTCDate() < 4), 'one week': home('2025-03-01', '2025-03-08'),
    'no solar': hourlyReadings('2025-01-01', '2026-01-01', () => ({ 18: 3 }))
  };
  for (const [planName, plan] of Object.entries(plans)) {
    for (const [fileName, readings] of Object.entries(files)) {
      for (const zone of ['UTC', 'Australia/Hobart']) {
        const quotes = [{ id: '1', name: 'Quote 1', price: 5000, warrantyYears: 10, ...BATTERY }];
        const result = calculate({ readings, coverage: coverageOf(readings), plan, zone, quotes, efficiency: 0.9, ...PLAIN, wear: 0 });
        for (const strategy of result.strategies) {
          const { parts } = examine(readings, { plan, zone, strategy });
          const about = `${planName}, ${fileName}, ${zone}, ${strategy}`;
          assertClose(assert, total(parts.map((part) => part.without)), result.baseline.annualBill, `${about}, without`);
          assertClose(assert, total(parts.map((part) => part.with)), result.quotes[0].strategies[strategy].annualBill, `${about}, with`);
        }
      }
    }
  }
});

test('the parts of a bill, worked by hand', () => {
  // 1 kWh bought at 7 am and at 6 pm and 2 kWh sent at noon, every day. The battery covers both.
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 7: 1, 18: 1 }), () => ({ 12: 3 }));
  const { parts } = examine(readings, { efficiency: 1, battery: { capacity: 1, power: 5 } });
  assert.deepEqual(parts.map(({ kind, name, rate }) => [kind, name, rate]), [['rate', 'Peak', 0.44], ['other', null, 0.27], ['supply', null, null], ['credit', null, 0.05]]);
  const [peak, other, supply, credit] = parts;
  assertClose(assert, peak.without, 365.25 * 0.44);
  assertClose(assert, peak.with, 0);
  assertClose(assert, other.without, 365.25 * 0.27);
  assertClose(assert, other.with, 365.25 * 0.27);
  assert.deepEqual([supply.without, supply.with], [365.25, 365.25]);
  assertClose(assert, credit.without, -365.25 * 3 * 0.05);
  assertClose(assert, credit.with, -365.25 * 2 * 0.05);
});

test('a rate with several times is one part, and one that never applies is left out', () => {
  const plan = planOf(0.2, [period(0.5, 7, 9, { name: 'Peak' }), period(0.5, 17, 20, { name: 'Peak' }), period(0.1, 2, 3, { name: 'Never', months: [6] })]);
  const { parts } = examine(home('2025-01-01', '2025-02-01'), { plan });
  assert.deepEqual(parts.map(({ kind, name, rate }) => [kind, name, rate]).slice(0, 2), [['rate', 'Peak', 0.5], ['other', null, 0.2]]);
  assert.equal(parts.length, 4);
  // A period past midnight keeps its name on the next day, and two names with one price stay apart.
  const night = planOf(0.3, [period(0.3, 22, 6, { name: 'Night', days: [1] }), period(0.3, 7, 8, { name: 'Early' })]);
  const readings = readingsFrom(utc('2025-01-06T00:00Z'), 60, new Array(48).fill(1)); // Monday and Tuesday
  const { names, index } = createSchedule(night, 'UTC').namesFor(readings);
  assert.deepEqual([names, [...index].map((n) => names[n]?.[0] ?? '-').join('')], [[null, 'Night', 'Early'], `-------E--------------NN${'NNNNNN'}-E----------------`]);
});

test('the bills of every day add up to the energy cost of the whole period, however it is cut into weeks', () => {
  for (const strategy of FLOWS) {
    for (const zone of ['UTC', 'Australia/Hobart', 'Australia/Lord_Howe']) {
      const readings = keep(home('2025-03-01', '2025-05-02'), (date) => date.getUTCDate() !== 11 || date.getUTCHours() > 4);
      const schedule = createSchedule(TWO_RATES, zone);
      const flows = runBattery(readings, schedule, BATTERY, strategy, { ...PLAIN, efficiency: 0.9 });
      const { rate } = schedule.forReadings(readings);
      const cost = (from) => total([...rate].map((price, i) => from.import[i] * price - from.export[i] * 0.05));
      const { days } = examine(readings, { zone, strategy });
      const whole = daysTogether(days, 0, days.count);
      assertClose(assert, whole.saved, cost(readings) - cost(flows), 'saved');
      assertClose(assert, whole.without.import, total(readings.import), 'bought without');
      assertClose(assert, whole.with.import, total(flows.import), 'bought with');
      assertClose(assert, whole.with.export, total(flows.export), 'sent with');
      assertClose(assert, whole.gridCharge, total(flows.gridCharge), 'grid');
      let weeks = 0;
      for (let start = 0; start < days.count; start += 7) weeks += daysTogether(days, start).saved;
      assertClose(assert, weeks, whole.saved, 'weeks');
    }
  }
});

test('what a week saves, worked by hand', () => {
  // Each day 2 kWh of solar is kept for 6 pm, where it is worth 44c and not 5c.
  const readings = hourlyReadings('2025-01-01', '2025-01-20', () => ({ 18: 3 }), () => ({ 12: 2 }));
  const { days } = examine(readings, { efficiency: 1 });
  const week = daysTogether(days, 4);
  assertClose(assert, week.saved, 7 * 2 * (0.44 - 0.05));
  assert.deepEqual([week.length, week.missing, week.fullDays], [7, 0, 0]);
  assertClose(assert, week.without.import, 21);
  assertClose(assert, week.with.import, 7);
  assertClose(assert, week.with.export, 0);
  assert.equal(daysTogether(days, 16).length, 3); // up to the end
  assert.equal(daysTogether(examine(readings, { battery: { capacity: 2, power: 5 }, efficiency: 1 }).days, 0).fullDays, 7);
});

test('a day counts as filling the battery only if charging makes it full that day', () => {
  // Sun on the first two days fills it, and nothing is used until the eighth.
  const readings = hourlyReadings('2025-01-01', '2025-01-15', (date) => ({ 18: date.getUTCDate() === 8 ? 3 : 0 }), (date) => ({ 12: [1, 2, 9].includes(date.getUTCDate()) ? 2 : 0 }));
  const { days } = examine(readings, { battery: { capacity: 3, power: 5 }, efficiency: 1 });
  assert.deepEqual([...days.full], [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...days.stored], [2, 3, 3, 3, 3, 3, 3, 0, 2, 2, 2, 2, 2, 2]);
  assert.deepEqual([daysTogether(days, 0).gained, daysTogether(days, 2).gained, daysTogether(days, 7).gained], [3, -1, -1]);
});

test('a battery that costs more to run than it saves has negative weeks', () => {
  const { days } = examine(home('2025-01-01', '2025-02-01'), { plan: planOf(0.3, [], { exportRate: 0.3 }), efficiency: 0.8 });
  assert.ok(daysTogether(days, 3).saved < 0);
});

test('grid charging can raise what is bought', () => {
  const readings = hourlyReadings('2025-01-01', '2025-01-20', () => ({ 18: 3 }));
  const { days, picture } = examine(readings, { strategy: 'grid', plan: planOf(0.05, [period(0.5, 15, 21)]), efficiency: 0.8 });
  const week = daysTogether(days, 7);
  assert.ok(week.with.import > week.without.import && week.gridCharge > 0 && week.saved > 0);
  assertClose(assert, total([...picture.gridCharge]) - total([...picture.delivered]), total([...days.with.import]) - total([...days.without.import]), 'grid');
});

test('days say what is missing', () => {
  const { days } = examine(keep(home('2025-01-01', '2025-01-24'), (date) => !(date.getUTCDate() === 9 && date.getUTCHours() === 12)));
  assert.deepEqual([...days.missing].map((minutes, day) => minutes && [day, minutes]).filter(Boolean), [[8, 60]]);
  assert.equal(daysTogether(days, 5).missing, 60);
});

test('the hours of a month, and what is bought at the highest rate and with the battery empty, worked by hand', () => {
  // 2 kWh of solar at noon, 1 kWh used at 5 pm and 3 kWh at 6 pm at the highest rate, and 1 kWh at 10 pm.
  const readings = hourlyReadings('2025-01-10', '2025-03-01', () => ({ 17: 1, 18: 3, 22: 1 }), () => ({ 12: 2 }));
  const { months, days } = examine(readings, { battery: { capacity: 5, power: 2 }, efficiency: 1 });
  assert.deepEqual(months.list, [{ year: 2025, month: 1, from: 0, length: 22 }, { year: 2025, month: 2, from: 22, length: 28 }]);
  const at = (name, month, hour) => months[name][month * 24 + hour];
  for (const [month, count] of [[0, 22], [1, 28]]) {
    assert.deepEqual(['import', 'delivered', 'dear', 'dearSupplied', 'dearMinutes', 'empty', 'dearEmpty', 'known'].map((name) => at(name, month, 18)), [3, 1, 3, 1, 60, 2, 2, 60].map((value) => value * count));
    assert.deepEqual(['import', 'delivered', 'dear', 'dearEmpty', 'dearMinutes', 'empty'].map((name) => at(name, month, 22)), [count, 0, 0, 0, 0, count]);
    assert.deepEqual([at('empty', month, 17), at('solarCharge', month, 12), at('export', month, 12)], [0, 2 * count, 2 * count]);
  }
  const week = daysTogether(days, 0);
  assert.deepEqual([week.without.dear, week.with.dear], [28, 14]);
  assertClose(assert, week.without.cost, 7 * (4 * 0.44 + 0.27 - 2 * 0.05));
  assertClose(assert, week.with.cost, 7 * (2 * 0.44 + 0.27));
});

test('days are the days of the home, with an hour or two of a file on another clock at the edges', () => {
  // A year on UTC+10 starts at 1 am and ends an hour into the next year in Sydney.
  const readings = readingsFrom(utc('2024-12-31T14:00Z'), 60, new Array(365 * 24).fill(1));
  const { days, picture } = examine(readings, { zone: 'Australia/Sydney' });
  assert.deepEqual([days.first, days.count], [dayOf('2025-01-01'), 366]);
  assert.deepEqual([days.outside[0], days.missing[0], days.outside[365], days.without.import[365]], [60, 0, 23 * 60, 1]);
  assert.equal(total([...days.missing]), 0);
  // The one hour of the next year has no column.
  assert.deepEqual([picture.first, picture.count, picture.why[0], picture.why[1]], [days.first, 365, OUTSIDE, KNOWN]);
  // Clocks went back on 6 April and forward on 5 October.
  const [april, october] = [dayOf('2025-04-06') - days.first, dayOf('2025-10-05') - days.first];
  assert.deepEqual([days.without.import[april], days.without.import[october]], [25, 23]);
  assert.deepEqual([picture.minutes[april * 24 + 2], picture.import[april * 24 + 2]], [120, 2]);
  assert.equal(picture.why[october * 24 + 2], SKIPPED);
  assert.equal(total([...picture.import]), 365 * 24 - 1);
  const late = readingsFrom(utc('2024-12-31T12:00Z'), 60, new Array(26).fill(1)); // 11 pm to 1 am two days later
  const { first, count } = drawnDays(late, { import: late.import, export: late.export }, coverageOf(late), 'Australia/Sydney');
  assert.deepEqual([first, count], [dayOf('2025-01-01'), 1]);
});

test('the picture tells no readings from no power', () => {
  const readings = keep(readingsFrom(utc('2025-01-01T00:00Z'), 30, new Array(96).fill(0)), (date) => date.getUTCDate() !== 2 || date.getUTCHours() !== 5);
  const picture = drawnDays(readings, { import: readings.import, export: readings.export }, coverageOf(readings), 'UTC');
  assert.deepEqual([picture.first, picture.count, picture.slots, picture.slotMinutes], [dayOf('2025-01-01'), 2, 48, 30]);
  assert.deepEqual([...picture.why].flatMap((why, cell) => (why === KNOWN ? [] : [[cell, why]])), [[58, NO_READINGS], [59, NO_READINGS]]);
});

test('short intervals share a cell, and one that spans two is split by time', () => {
  const five = drawnDays(readingsFrom(0, 5, new Array(12).fill(0.1)), { import: new Array(12).fill(0.1), export: new Array(12).fill(0) }, { start: 0, end: 60 }, 'UTC');
  assert.deepEqual([five.slotMinutes, five.minutes[0], five.minutes[1], five.minutes[2]], [30, 30, 30, 0]);
  assert.ok(Math.abs(five.import[0] - 0.6) < 1e-6);
  const hourly = readingsFrom(0, 60, [1, 3]);
  const split = drawnDays(hourly, { import: hourly.import, export: hourly.export }, { start: 0, end: 120 }, 'Asia/Kolkata'); // UTC+5:30
  assert.deepEqual([...split.import.subarray(5, 8)], [0.5, 2, 1.5]);
});

test('the typical day by month and kind of day is that of typicalDay()', () => {
  const readings = home('2025-01-01', '2025-07-01');
  for (const strategy of FLOWS) {
    const { typical } = examine(readings, { strategy, zone: 'Australia/Hobart', plan: { ...TWO_RATES, clock: 'standard' } });
    const schedule = createSchedule({ ...TWO_RATES, clock: 'standard' }, 'Australia/Hobart');
    const flows = runBattery(readings, schedule, BATTERY, strategy, { ...PLAIN, efficiency: 0.9 });
    for (const months of [null, [1, 2], [6]]) {
      for (const days of ['all', 'weekdays', 'weekends']) {
        const day = averageDay(typical, { months, days });
        const without = typicalDay(readings, null, 'Australia/Hobart', { months, days, clock: 'standard' });
        const withIt = typicalDay(readings, flows, 'Australia/Hobart', { months, days, clock: 'standard' });
        assert.deepEqual([day.import, day.export], [without.import, without.export]);
        withIt.import.forEach((value, slot) => assertClose(assert, day.import[slot] + day.gridCharge[slot] - day.delivered[slot], value));
        withIt.export.forEach((value, slot) => assertClose(assert, day.export[slot] - day.solarCharge[slot], value));
      }
    }
  }
});

test('the parts can be worked out on their own', () => {
  const readings = home();
  const schedule = createSchedule(TWO_RATES, 'UTC');
  const parts = billParts(readings, readings, schedule, 'UTC');
  assert.ok(parts.every((part) => part.without === part.with));
});
