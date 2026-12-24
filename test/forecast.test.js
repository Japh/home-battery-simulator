import test from 'node:test';
import assert from 'node:assert/strict';
import { everydayCapacity, runBattery } from '../site/js/battery.js';
import { createSchedule } from '../site/js/plan.js';
import { calculate } from '../site/js/results.js';
import { assertClose, forecastTargets, fullCoverage, hourlyReadings, period, PLAIN, planOf, readingsFrom, utc } from './helpers.js';

const MIDNIGHT = utc('2025-03-07T00:00Z');
const total = (list) => list.reduce((sum, value) => sum + value, 0);

const known = new WeakMap(); // schedule -> { readings, rate }, as trying every target asks for the same rates many times

function costOf(flows, readings, schedule) {
  if (known.get(schedule)?.readings !== readings) known.set(schedule, { readings, rate: schedule.forReadings(readings).rate });
  const { rate } = known.get(schedule);
  let cost = 0;
  for (let i = 0; i < rate.length; i++) cost += flows.import[i] * rate[i] - flows.export[i] * schedule.exportRate;
  return cost;
}

// Two days with 0.8 kWh used at 07:00, and maybe solar at 12:00. The highest rate is from 06:00 to 08:00, so 4 kWh at 4 kW
// charges at 05:00. It gives back 80%, so 0.8 takes 1 kWh from it.
function twoDays(solar, { low = 0.2, high = 0.5, exportRate = 0.05 } = {}) {
  const at = (hour, value) => Array.from({ length: 48 }, (_, i) => (i % 24 === hour ? value : 0));
  const readings = readingsFrom(MIDNIGHT, 60, at(7, 0.8), at(12, solar));
  const schedule = createSchedule(planOf(low, [period(high, 6, 8)], { exportRate }), 'UTC');
  const battery = { capacity: 4, power: 4 };
  const settings = { ...PLAIN, efficiency: 0.8 };
  const targets = forecastTargets(readings, schedule, battery, 'grid', settings);
  const [simple, forecast] = [null, targets].map((one) => runBattery(readings, schedule, battery, 'grid', settings, one));
  const saved = (flows) => costOf(readings, readings, schedule) - costOf(flows, readings, schedule);
  return { bought: [simple, forecast].map(({ gridCharge }) => [gridCharge[5], gridCharge[29]]), stored: forecast.solarCharge[12], saved: [simple, forecast].map(saved) };
}

const close = (found, expected) => found.flat().forEach((value, i) => assertClose(assert, value, expected.flat()[i], `figure ${i + 1}`));

test('with sun to come it buys only what is used before it', () => {
  // The rule buys 4 for 0.80. At noon there is room for 1 of the 4 of solar, and the next morning it is full.
  // The forecast buys 1 for 0.20 and stores all 4. Each morning saves 0.8 x 0.50 = 0.40, and solar stored loses 0.05 a kWh:
  // the rule saves 0.80 - 0.80 - 0.05 - 0.05 = -0.10 and the forecast 0.80 - 0.20 - 0.20 - 0.05 = 0.35, as 1 is stored the second noon.
  const { bought, stored, saved } = twoDays(4);
  close(bought, [[4, 0], [1, 0]]);
  close([stored], [4]);
  close(saved, [-0.1, 0.35]);
});

test('without sun it buys what both mornings use, and no more', () => {
  // The rule buys 4, uses 1, and buys 1 to be full again: 5 for 1.00. The forecast buys 2 for 0.40. Both save 0.80 of peak power.
  const { bought, saved } = twoDays(0);
  assertClose(assert, total(bought[0]), 5);
  assertClose(assert, total(bought[1]), 2);
  close(saved, [-0.2, 0.4]);
});

test('it fills up if solar earns more than the lowest rate', () => {
  // Each kWh bought for 0.20 before the first noon leaves room for one less of solar, which is sent for 0.30.
  close([twoDays(4, { exportRate: 0.3 }).bought[1][0]], [4]);
});

test('it buys nothing at a lowest rate not worth buying at', () => {
  // A kWh for 0.45 gives back 0.8, worth 0.40.
  const { bought, saved } = twoDays(0, { low: 0.45 });
  close(bought[1], [0, 0]);
  assert.equal(saved[1], 0);
  assert.ok(saved[0] < 0);
});

test('own use and what is kept for blackouts count in the forecast', () => {
  // 100 W wants 0.1 kWh in each of the two dear hours as well: 0.1 + 0.9 = 1.0, or 1.25 of the 4 kWh for each day.
  const readings = readingsFrom(MIDNIGHT, 60, Array.from({ length: 24 }, (_, i) => (i === 7 ? 0.8 : 0)));
  const schedule = createSchedule(planOf(0.2, [period(0.5, 6, 8)]), 'UTC');
  const settings = { efficiency: 0.8, ownUse: 100, reserve: 0.2 };
  const battery = { capacity: 5, power: 4 };
  const flows = runBattery(readings, schedule, battery, 'grid', settings, forecastTargets(readings, schedule, battery, 'grid', settings));
  assertClose(assert, flows.gridCharge[5], 1.25);
  assertClose(assert, flows.finalStored, 0);
  // With 90% kept, only 0.5 can be bought.
  const kept = { ...settings, reserve: 0.9 };
  assertClose(assert, runBattery(readings, schedule, battery, 'grid', kept, forecastTargets(readings, schedule, battery, 'grid', kept)).gridCharge[5], 0.5);
});

function randomNumbers(seed) {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

test('no set of targets costs less, tried one by one', () => {
  const random = randomNumbers(11);
  let wins = 0;
  for (let run = 0; run < 60; run++) {
    const pick = (list) => list[Math.floor(random() * list.length)];
    const minutes = pick([30, 60]);
    const from = pick([6, 12, 16, 22]);
    const low = 0.05 + random() * 0.3;
    const schedule = createSchedule(planOf(low, [period(low + 0.02 + random() * 0.4, from, (from + pick([1, 3, 5])) % 24, { name: 'High' }), ...(run % 3 ? [] : [period(low + 0.01, 4, 5, { name: 'Middle' })])], { exportRate: random() * 0.35 }), 'UTC');
    const [use, sun] = [random() * 1.5, random() * 4];
    const count = (3 * 1440) / minutes;
    const days = [random(), random(), random()];
    const kwh = (most, isOn) => Array.from({ length: count }, (_, i) => (isOn(((i * minutes) / 60) % 24) ? (random() * most * days[Math.floor((i * minutes) / 1440)] * minutes) / 60 : 0));
    const readings = readingsFrom(MIDNIGHT, minutes, kwh(use, () => true), kwh(sun, (hour) => hour > 7 && hour < 17));
    const battery = { capacity: 1 + random() * 8, power: 0.5 + random() * 5 };
    const settings = { efficiency: 0.6 + random() * 0.4, ownUse: pick([0, 20, 200]), reserve: pick([0, 0.3]) };
    const cost = (targets) => costOf(runBattery(readings, schedule, battery, 'grid', settings, targets), readings, schedule);
    const found = cost(forecastTargets(readings, schedule, battery, 'grid', settings));
    // The highest-rate starts, which are at the same time every day, cut the three days into the windows.
    const windowOf = Array.from({ length: count }, (_, i) => Math.floor(((i * minutes) / 60 - from + 24) / 24));
    const PARTS = 12;
    const capacity = everydayCapacity(battery.capacity, settings.reserve);
    let least = Infinity;
    const windows = Math.max(...windowOf) + 1;
    for (let set = 0; set < (PARTS + 1) ** windows; set++) {
      const levels = Array.from({ length: windows }, (_, w) => ((Math.floor(set / (PARTS + 1) ** w) % (PARTS + 1)) * capacity) / PARTS);
      least = Math.min(least, cost(windowOf.map((w) => levels[w])));
    }
    assert.ok(found <= least + 0.0005 * capacity, `run ${run}: ${found}, but ${least} is possible`);
    if (found < least - 1e-6) wins++;
    assert.ok(found <= cost(null) + 0.0005 * capacity, `run ${run}: the rule`);
  }
  assert.ok(wins > 10, `${wins}`); // its own steps are finer
});

// Lowest from 00:00 to 06:00 and from 10:00 to 15:00, highest from 15:00 to 21:00, and a middle rate from 06:00 to 10:00.
const twoWindows = (low, middle, high) => planOf(low, [period(middle, 6, 10, { name: 'Middle' }), period(high, 15, 21, { name: 'High' })]);

test('for use at every dearer rate it buys nothing for a rate not worth the losses', () => {
  // It gives back 80%, so a kWh bought for 0.30 has to save more than 0.30 / 0.8 = 0.375: 0.50 does and 0.35 does not.
  const readings = readingsFrom(MIDNIGHT, 60, new Array(24).fill(0.8));
  const battery = { capacity: 4, power: 4 };
  const settings = { ...PLAIN, efficiency: 0.8 };
  const bought = (middle) => {
    const schedule = createSchedule(twoWindows(0.3, middle, 0.5), 'UTC');
    const [rule, forecast] = [null, forecastTargets(readings, schedule, battery, 'grid-above-lowest', settings)]
      .map((targets) => runBattery(readings, schedule, battery, 'grid-above-lowest', settings, targets).gridCharge);
    assert.deepEqual([rule[5], rule[14]], [4, 4]);
    return [forecast[5], forecast[14]];
  };
  close(bought(0.35), [0, 4]);
  close(bought(0.4), [4, 4]);
});

test('no set of targets costs less for use at every dearer rate, tried one by one', () => {
  const random = randomNumbers(23);
  let [wins, partly] = [0, 0];
  for (let run = 0; run < 40; run++) {
    const pick = (list) => list[Math.floor(random() * list.length)];
    const low = 0.05 + random() * 0.3;
    const middle = low + 0.01 + random() * 0.15;
    const schedule = createSchedule({ ...twoWindows(low, middle, middle + 0.02 + random() * 0.3), exportRate: random() * 0.35 }, 'UTC');
    const [use, sun] = [random() * 1.5, random() * 4];
    const kwh = (most, isOn) => Array.from({ length: 48 }, (_, i) => (isOn(i % 24) ? random() * most : 0));
    const readings = readingsFrom(MIDNIGHT, 60, kwh(use, () => true), kwh(sun, (hour) => hour > 7 && hour < 17));
    const battery = { capacity: 1 + random() * 8, power: 0.5 + random() * 5 };
    const settings = { efficiency: 0.6 + random() * 0.4, ownUse: pick([0, 20, 200]), reserve: pick([0, 0.3]) };
    const flowsWith = (targets) => runBattery(readings, schedule, battery, 'grid-above-lowest', settings, targets);
    const cost = (targets) => costOf(flowsWith(targets), readings, schedule);
    const targets = forecastTargets(readings, schedule, battery, 'grid-above-lowest', settings);
    const found = cost(targets);
    // The starts at 06:00 and 15:00 cut the two days into five windows.
    const windowOf = Array.from({ length: 48 }, (_, i) => Math.floor(i / 24) * 2 + (i % 24 >= 15 ? 2 : i % 24 >= 6 ? 1 : 0));
    const PARTS = 5;
    const capacity = everydayCapacity(battery.capacity, settings.reserve);
    let least = Infinity;
    for (let set = 0; set < (PARTS + 1) ** 5; set++) {
      const levels = Array.from({ length: 5 }, (_, w) => ((Math.floor(set / (PARTS + 1) ** w) % (PARTS + 1)) * capacity) / PARTS);
      least = Math.min(least, cost(windowOf.map((w) => levels[w])));
    }
    assert.ok(found <= least + 0.0005 * capacity, `run ${run}: ${found}, but ${least} is possible`);
    if (found < least - 1e-6) wins++;
    if (flowsWith(null).gridCharge[5] > 0 && total(flowsWith(targets).gridCharge.slice(0, 6)) < 1e-9 && total(flowsWith(targets).gridCharge) > 0) partly++;
    assert.ok(found <= cost(null) + 0.0005 * capacity, `run ${run}: the rule`);
  }
  assert.ok(wins > 10 && partly > 2, `${wins} ${partly}`);
});

test('the result keeps the rule beside the forecast, which is never worse', () => {
  const random = randomNumbers(5);
  const sun = Array.from({ length: 12 * 31 }, () => random() * 6);
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 7: 3 }), (date) => ({ 12: sun[date.getUTCMonth() * 31 + date.getUTCDate() - 1] }));
  const quote = { id: '1', name: 'Quote 1', price: 3000, capacity: 5, power: 5, warrantyYears: 10 };
  const run = (plan) => calculate({ readings, coverage: fullCoverage(readings), plan, zone: 'UTC', quotes: [quote], efficiency: 0.9, ...PLAIN, wear: 0 }).quotes[0].strategies;
  const { any, highest, grid } = run(planOf(0.2, [period(0.5, 6, 9)]));
  assert.ok(any.forecast === undefined && highest.forecast === undefined);
  assert.ok(grid.forecast.annualSavings > grid.annualSavings + 10);
  assertClose(assert, grid.forecast.payback, 3000 / grid.forecast.annualSavings);
  assert.equal(run(planOf(0.2)).grid, undefined);
  for (let i = 0; i < 30; i++) {
    const low = 0.05 + random() * 0.3;
    const { grid: { annualSavings, forecast } } = run(planOf(low, [period(low + 0.02 + random() * 0.3, 16, 21)], { exportRate: random() * 0.4 }));
    assert.ok(forecast === null || forecast.annualSavings > annualSavings);
  }
});
