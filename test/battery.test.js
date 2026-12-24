import test from 'node:test';
import assert from 'node:assert/strict';
import { everydayCapacity, runBattery } from '../site/js/battery.js';
import { InputError } from '../site/js/errors.js';
import { createSchedule } from '../site/js/plan.js';
import { assertClose, period, PLAIN, planOf, readingsFrom, utc } from './helpers.js';

const MIDNIGHT = utc('2025-03-07T00:00Z');
const flat = createSchedule(planOf(0.3), 'UTC');
const threeRates = createSchedule(planOf(0.3, [period(0.1, 0, 6), period(0.5, 17, 21)]), 'UTC');

function assertFlow(actual, expected, message) {
  assert.equal(actual.length, expected.length);
  expected.forEach((value, i) => assertClose(assert, actual[i], value, `${message} ${i}`));
}

test('a worked half-hourly example on a flat rate', () => {
  // 2 kWh at 2 kW moves 1 kWh per half hour, and gives back 80%.
  //   export 1.5  store 1            level 1     export 0.5
  //   export 1.5  store 1            level 2     export 0.5
  //   export 1    full               level 2     export 1
  //   import 1.5  give 1 (limit)     level 0.75  import 0.5
  //   import 1    give 0.75 x 0.8    level 0     import 0.4
  const flows = runBattery(readingsFrom(MIDNIGHT, 30, [0, 0, 0, 1.5, 1], [1.5, 1.5, 1, 0, 0]), flat, { capacity: 2, power: 2 }, 'any', { ...PLAIN, efficiency: 0.8 });
  assertFlow(flows.solarCharge, [1, 1, 0, 0, 0], 'solarCharge');
  assertFlow(flows.gridCharge, [0, 0, 0, 0, 0], 'gridCharge');
  assertFlow(flows.delivered, [0, 0, 0, 1, 0.6], 'delivered');
  assertFlow(flows.import, [0, 0, 0, 0.5, 0.4], 'import');
  assertFlow(flows.export, [0.5, 0.5, 1, 0, 0], 'export');
  assertClose(assert, flows.finalStored, 0);
  assertClose(assert, flows.losses, 0.4); // 2 in, 1.6 out
});

test('the power limit follows the interval length', () => {
  // 3 kW moves 3 x minutes / 60 kWh.
  for (const [minutes, limit] of [[5, 0.25], [15, 0.75], [30, 1.5], [60, 3]]) {
    const flows = runBattery(readingsFrom(MIDNIGHT, minutes, [0, 10], [10, 0]), flat, { capacity: 100, power: 3 }, 'any', { ...PLAIN, efficiency: 1 });
    assertFlow(flows.solarCharge, [limit, 0], `${minutes} minutes`);
    assertFlow(flows.delivered, [0, limit], `${minutes} minutes`);
  }
});

test('the interval length may change part way', () => {
  const readings = readingsFrom(MIDNIGHT, 30, [0, 0], [10, 10]);
  readings.minutes[1] = 5;
  assertFlow(runBattery(readings, flat, { capacity: 100, power: 3 }, 'any', { ...PLAIN, efficiency: 1 }).solarCharge, [1.5, 0.25], 'solarCharge');
});

test('import and export in one interval share the power limit and are never netted', () => {
  const readings = readingsFrom(MIDNIGHT, 30, [2], [1]);
  // 2 kW: 1 kWh of charging uses the whole limit, so nothing is delivered.
  const slow = runBattery(readings, flat, { capacity: 5, power: 2 }, 'any', { ...PLAIN, efficiency: 1 });
  assertFlow([slow.import[0], slow.export[0], slow.finalStored], [2, 0, 1], 'slow');
  // 3 kW: 0.5 kWh of the limit is left for discharging.
  const fast = runBattery(readings, flat, { capacity: 5, power: 3 }, 'any', { ...PLAIN, efficiency: 1 });
  assertFlow([fast.import[0], fast.export[0], fast.finalStored], [1.5, 0, 0.5], 'fast');
});

test('each strategy discharges at its own rates', () => {
  // Hourly from midnight. 9 kWh of solar is stored at 00:00, then 1 kWh is imported in each of
  // 05:00 (lowest), 12:00 (between) and 18:00 (highest).
  const imports = new Array(24).fill(0);
  imports[5] = imports[12] = imports[18] = 1;
  const exports = new Array(24).fill(0);
  exports[0] = 9;
  const readings = readingsFrom(MIDNIGHT, 60, imports, exports);
  for (const [strategy, expected] of [['any', [1, 1, 1]], ['above-lowest', [0, 1, 1]], ['highest', [0, 0, 1]], ['grid', [0, 0, 1]]]) {
    const { delivered } = runBattery(readings, threeRates, { capacity: 9, power: 9 }, strategy, { ...PLAIN, efficiency: 1 });
    assert.deepEqual([delivered[5], delivered[12], delivered[18]], expected, strategy);
  }
});

test('every strategy discharges at any time in a flat month', () => {
  // The dear period is in July only, so March is flat.
  const schedule = createSchedule(planOf(0.3, [period(0.1, 0, 6, { months: [7] }), period(0.5, 17, 21, { months: [7] })]), 'UTC');
  for (const strategy of schedule.strategies) {
    const flows = runBattery(readingsFrom(MIDNIGHT, 60, [0, 1], [1, 0]), schedule, { capacity: 1, power: 1 }, strategy, { ...PLAIN, efficiency: 1 });
    assert.deepEqual([...flows.delivered], [0, 1], strategy);
    assert.deepEqual([...flows.gridCharge], [0, 0], strategy);
  }
});

test('grid charging fills the battery before the highest rate, after any solar', () => {
  // 4.2 kWh at 1.4 kW charges in the last three lowest-rate hours: 03:00, 04:00 and 05:00.
  // Solar of 1 kWh at 03:00 leaves 0.4 of the limit for the grid. The level is then 1.4, 2.8 and
  // 4.2. The home's own 0.5 kWh an hour is not supplied by the battery while it charges.
  const exports = new Array(24).fill(0);
  exports[3] = 1;
  const flows = runBattery(readingsFrom(MIDNIGHT, 60, new Array(24).fill(0.5), exports), threeRates, { capacity: 4.2, power: 1.4 }, 'grid', { ...PLAIN, efficiency: 0.8 });
  assertFlow(flows.gridCharge.subarray(0, 8), [0, 0, 0, 0.4, 1.4, 1.4, 0, 0], 'gridCharge');
  assertFlow(flows.import.subarray(0, 8), [0.5, 0.5, 0.5, 0.9, 1.9, 1.9, 0.5, 0.5], 'import');
  // 17:00 to 21:00 takes 0.5 kWh an hour, 2 in all, using 2 / 0.8 = 2.5 of the 4.2 stored.
  assertFlow(flows.delivered.subarray(16, 22), [0, 0.5, 0.5, 0.5, 0.5, 0], 'delivered');
  assertClose(assert, flows.finalStored, 1.7);
});

test('5 kWh at 3 kW charges in exactly 20 intervals of 5 minutes', () => {
  const schedule = createSchedule(planOf(0.2, [period(0.5, 17, 21)]), 'UTC');
  const { gridCharge } = runBattery(readingsFrom(MIDNIGHT, 5, new Array(288).fill(0)), schedule, { capacity: 5, power: 3 }, 'grid', { ...PLAIN, efficiency: 0.9 });
  const charging = [...gridCharge.keys()].filter((i) => gridCharge[i] > 0);
  assert.equal(charging.length, 20);
  assert.equal(charging[0], 184); // 15:20
  assertFlow(charging.map((i) => gridCharge[i]), new Array(20).fill(0.25), 'gridCharge');
});

test('a cheap night carried into a flat month is not used up by saving strategies', () => {
  // Cheap from 22:00 to 06:00 in August only. At 02:00 on 1 September the rate is August's lowest,
  // so only 'any' discharges; from 06:00 September is flat and all of them do.
  const schedule = createSchedule(planOf(0.3, [period(0.1, 22, 6, { months: [8] })]), 'UTC');
  const imports = new Array(8).fill(0);
  imports[2] = imports[6] = 1;
  const readings = readingsFrom(utc('2025-09-01T00:00Z'), 60, imports, [1, 0, 0, 0, 0, 0, 0, 0]);
  const deliveredBy = (strategy) => {
    const { delivered } = runBattery(readings, schedule, { capacity: 1, power: 1 }, strategy, { ...PLAIN, efficiency: 1 });
    return [delivered[2], delivered[6]];
  };
  assert.deepEqual(deliveredBy('any'), [1, 0]);
  assert.deepEqual(deliveredBy('highest'), [0, 1]);
  assert.deepEqual(deliveredBy('grid'), [0, 1]);
});

test('discharging starts with a flat month, though the rate does not change', () => {
  // January has a dear evening, February is flat at January's lowest rate. With 1 kWh stored,
  // 'highest' saves it at 23:00 on 31 January and gives it back at 00:00 on 1 February.
  const schedule = createSchedule(planOf(0.2, [period(0.5, 17, 21, { months: [1] })]), 'UTC');
  const readings = readingsFrom(utc('2025-01-31T22:00Z'), 60, [0, 1, 1], [1, 0, 0]);
  assert.deepEqual([...runBattery(readings, schedule, { capacity: 1, power: 1 }, 'highest', { ...PLAIN, efficiency: 1 }).delivered], [0, 0, 1]);
});

test('no grid charging before a highest rate that is not dearer', () => {
  // January: 0.50 from 17:00, otherwise 0.30. February: 0.30, with 0.10 from 11:00 to 15:00.
  // From 21:00 on 31 January, February's highest rate at midnight is what the battery would pay.
  const schedule = createSchedule(planOf(0.3, [period(0.5, 17, 21, { months: [1] }), period(0.1, 11, 15, { months: [2] })]), 'UTC');
  const { gridCharge } = runBattery(readingsFrom(utc('2025-01-31T21:00Z'), 60, new Array(20).fill(0)), schedule, { capacity: 2, power: 1 }, 'grid', { ...PLAIN, efficiency: 0.9 });
  // Hour 0 is 21:00, so 13:00 and 14:00 on 1 February are hours 16 and 17.
  assert.deepEqual([...gridCharge.keys()].filter((i) => gridCharge[i] > 0), [16, 17]);
});

test('the charging window follows a change of interval length', () => {
  // 1.25 kWh at 1 kW takes 75 minutes: 3 intervals of 30 minutes or 15 of 5. Half hours on the first
  // day, 5 minutes on the second. The evening uses all that is stored.
  const schedule = createSchedule(planOf(0.2, [period(0.5, 17, 21)]), 'UTC');
  const first = readingsFrom(MIDNIGHT, 30, Array.from({ length: 48 }, (_, i) => (i >= 34 && i < 42 ? 5 : 0)));
  const second = readingsFrom(MIDNIGHT + 1440, 5, new Array(288).fill(0));
  const readings = Object.fromEntries(Object.keys(first).map((name) => [name, [...first[name], ...second[name]]]));
  const { gridCharge } = runBattery(readings, schedule, { capacity: 1.25, power: 1 }, 'grid', { ...PLAIN, efficiency: 1 });
  const charging = [...gridCharge.keys()].filter((i) => gridCharge[i] > 1e-9);
  assert.deepEqual(charging.slice(0, 3), [31, 32, 33]); // 15:30 to 17:00
  assert.equal(charging.length, 3 + 15);
  assert.equal(readings.start[charging[3]], MIDNIGHT + 1440 + 945); // 15:45
});

test('the level carries across a gap in the readings', () => {
  const readings = readingsFrom(MIDNIGHT, 60, [0, 1], [1, 0]);
  readings.start[1] += 30 * 1440;
  assert.equal(runBattery(readings, flat, { capacity: 1, power: 1 }, 'any', { ...PLAIN, efficiency: 1 }).delivered[1], 1);
});

test('with grid charging for every dearer rate it fills up before each of them', () => {
  // Lowest until 06:00 and from 10:00 to 15:00, middle from 06:00 to 10:00, highest from 15:00 to 21:00, and 1 kWh used every hour.
  const schedule = createSchedule(planOf(0.1, [period(0.3, 6, 10), period(0.5, 15, 21)]), 'UTC');
  const readings = readingsFrom(MIDNIGHT, 60, new Array(24).fill(1));
  const run = (strategy) => runBattery(readings, schedule, { capacity: 3, power: 3 }, strategy, { ...PLAIN, efficiency: 1 });
  const hours = (list) => [...list].flatMap((value, hour) => (value > 0 ? [[hour, value]] : []));
  const both = run('grid-above-lowest');
  assert.deepEqual(hours(both.gridCharge), [[5, 3], [14, 3]]);
  assert.deepEqual(hours(both.delivered), [6, 7, 8, 15, 16, 17].map((hour) => [hour, 1]));
  assert.deepEqual(hours(run('grid').gridCharge), [[14, 3]]);
  assert.deepEqual(hours(run('grid').delivered), [15, 16, 17].map((hour) => [hour, 1]));
});

test('without solar only grid charging does anything', () => {
  const readings = readingsFrom(MIDNIGHT, 60, new Array(24).fill(1));
  const total = (strategy) => runBattery(readings, threeRates, { capacity: 2, power: 1 }, strategy, { ...PLAIN, efficiency: 0.8 }).delivered.reduce((a, b) => a + b);
  assert.equal(total('any'), 0);
  assert.equal(total('highest'), 0);
  assert.equal(total('above-lowest'), 0);
  assertClose(assert, total('grid'), 1.6); // 2 kWh stored gives back 80%
  assertClose(assert, total('grid-above-lowest'), 1.6);
});

// Small repeatable random numbers, 0 to 1 (a linear congruential generator).
function randomNumbers(seed) {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

test('without capacity or power nothing changes', () => {
  const random = randomNumbers(7);
  const kwh = () => Array.from({ length: 96 }, () => random() * 3);
  const readings = readingsFrom(MIDNIGHT, 15, kwh(), kwh());
  for (const battery of [{ capacity: 0, power: 5 }, { capacity: 5, power: 0 }]) {
    for (const strategy of threeRates.strategies) {
      const flows = runBattery(readings, threeRates, battery, strategy, { ...PLAIN, efficiency: 0.9 });
      assert.deepEqual(flows.import, readings.import);
      assert.deepEqual(flows.export, readings.export);
      assert.equal(flows.finalStored, 0);
      assert.equal(flows.losses, 0);
    }
  }
});

test('energy balances and limits hold for random homes, batteries and strategies', () => {
  const random = randomNumbers(20250307);
  for (let run = 0; run < 200; run++) {
    const minutes = [5, 15, 30, 60][run % 4];
    const strategy = threeRates.strategies[Math.floor(run / 4) % threeRates.strategies.length];
    const kwh = () => Array.from({ length: 500 }, () => (random() < 0.4 ? 0 : (random() * 6 * minutes) / 60));
    const readings = readingsFrom(MIDNIGHT, minutes, kwh(), kwh());
    const battery = { capacity: random() * 15, power: random() * 8 };
    const efficiency = 0.5 + random() * 0.5;
    const [ownUse, reserve] = [run % 3 === 0 ? 0 : random() * 1000, run % 2 === 0 ? 0 : random()];
    const capacity = everydayCapacity(battery.capacity, reserve);
    const flows = runBattery(readings, threeRates, battery, strategy, { efficiency, ownUse, reserve });
    const total = (flow) => flow.reduce((a, b) => a + b, 0);
    const input = total(flows.solarCharge) + total(flows.gridCharge);
    assertClose(assert, input, total(flows.delivered) + total(flows.ownStored) + flows.losses + flows.finalStored, `run ${run} balance`);
    assert.ok(flows.losses >= 0);
    const limit = (battery.power * minutes) / 60 + 1e-9;
    let level = 0;
    for (let i = 0; i < 500; i++) {
      level += flows.solarCharge[i] + flows.gridCharge[i] - (flows.delivered[i] + flows.ownStored[i]) / efficiency;
      assert.ok(level > -1e-9 && level < capacity + 1e-9, `run ${run} level ${level}`);
      assert.ok(flows.solarCharge[i] + flows.gridCharge[i] + flows.delivered[i] + flows.ownStored[i] <= limit);
      assert.ok(flows.gridCharge[i] === 0 || flows.delivered[i] === 0);
      assert.ok(flows.import[i] >= 0 && flows.export[i] >= 0);
      assertClose(assert, flows.import[i], readings.import[i] + flows.gridCharge[i] + flows.ownBought[i] - flows.delivered[i]);
      assertClose(assert, flows.export[i], readings.export[i] - flows.solarCharge[i] - flows.ownSolar[i]);
      assertClose(assert, flows.ownSolar[i] + flows.ownBought[i] + flows.ownStored[i], (ownUse * minutes) / 60000);
      assert.ok(flows.delivered[i] <= readings.import[i]);
    }
  }
});

test('numbers out of range are refused', () => {
  const readings = readingsFrom(MIDNIGHT, 60, [1]);
  const run = (capacity, power, efficiency) => () => runBattery(readings, flat, { capacity, power }, 'any', { ...PLAIN, efficiency });
  const refuses = (field) => (error) => error instanceof InputError && error.code === 'number-invalid' && error.details.field === field;
  for (const value of [-1, NaN, Infinity, undefined]) {
    assert.throws(run(value, 1, 1), refuses('capacity'));
    assert.throws(run(1, value, 1), refuses('power'));
  }
  for (const value of [0, -0.1, 1.01, NaN]) assert.throws(run(1, 1, value), refuses('efficiency'));
  const set = (rest) => () => runBattery(readings, flat, { capacity: 1, power: 1 }, 'any', { ...PLAIN, efficiency: 1, ...rest });
  for (const value of [-1, NaN, undefined]) assert.throws(set({ ownUse: value }), refuses('ownUse'));
  for (const value of [-0.1, 1.01, undefined]) assert.throws(set({ reserve: value }), refuses('reserve'));
  assert.throws(() => runBattery(readings, flat, { capacity: 1, power: 1 }, 'other', { ...PLAIN, efficiency: 1 }), RangeError);
});

test('power the battery uses itself comes from solar, from the battery and then from the grid', () => {
  // 500 W is 0.5 kWh an hour. 2 kWh at 2 kW gives back 80%.
  //   export 1    0.5 runs it, 0.5 is stored           level 0.5   export 0
  //   import 0.2  0.7 wanted, 0.5 x 0.8 = 0.4 given,   level 0     import 0.3
  //               all of it to run itself, which buys 0.1 more
  //   export 3    0.5 runs it, 2 stored (limit)        level 2     export 0.5
  //   import 0.3  0.8 wanted and given, 0.5 to itself  level 1     import 0
  const flows = runBattery(readingsFrom(MIDNIGHT, 60, [0, 0.2, 0, 0.3], [1, 0, 3, 0]), flat, { capacity: 2, power: 2 }, 'any', { efficiency: 0.8, ownUse: 500, reserve: 0 });
  assertFlow(flows.ownSolar, [0.5, 0, 0.5, 0], 'ownSolar');
  assertFlow(flows.ownBought, [0, 0.1, 0, 0], 'ownBought');
  assertFlow(flows.ownStored, [0, 0.4, 0, 0.5], 'ownStored');
  assertFlow(flows.solarCharge, [0.5, 0, 2, 0], 'solarCharge');
  assertFlow(flows.delivered, [0, 0, 0, 0.3], 'delivered');
  assertFlow(flows.import, [0, 0.3, 0, 0], 'import');
  assertFlow(flows.export, [0, 0, 0.5, 0], 'export');
  assertClose(assert, flows.finalStored, 1);
  assertClose(assert, flows.losses, 0.3); // 0.1 and 0.2
});

test('what is kept for blackouts is never used, and the charging window is for the rest', () => {
  // 5 kWh with 20% kept leaves 4. Of 6 kWh of solar 4 is stored, which gives back 3.2.
  const half = runBattery(readingsFrom(MIDNIGHT, 60, [0, 5], [6, 0]), flat, { capacity: 5, power: 10 }, 'any', { efficiency: 0.8, ownUse: 0, reserve: 0.2 });
  assertFlow([half.solarCharge[0], half.export[0], half.delivered[1], half.import[1], half.losses], [4, 2, 3.2, 1.8, 0.8], 'flow');
  // 5.25 kWh with 20% kept is 4.2, so it charges in the same three hours as 4.2 kWh with nothing kept.
  const readings = readingsFrom(MIDNIGHT, 60, new Array(24).fill(0.5));
  const run = (capacity, reserve) => runBattery(readings, threeRates, { capacity, power: 1.4 }, 'grid', { efficiency: 0.8, ownUse: 0, reserve });
  assertFlow(run(5.25, 0.2).gridCharge.subarray(0, 8), [0, 0, 0, 1.4, 1.4, 1.4, 0, 0], 'gridCharge');
  assertFlow(run(5.25, 0.2).import, [...run(4.2, 0).import], 'import');
  const none = run(5, 1);
  assert.deepEqual([none.import, none.finalStored], [readings.import, 0]);
});
