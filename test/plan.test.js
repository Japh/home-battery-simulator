import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan, createSchedule, fillMinutes } from '../site/js/plan.js';
import { InputError } from '../site/js/errors.js';
import { period, planOf, readingsFrom, utc } from './helpers.js';

const WEEKDAYS = [1, 2, 3, 4, 5];
const codes = (plan) => checkPlan(plan).map(({ code }) => code);

test('a flat plan has one rate and one strategy', () => {
  const schedule = createSchedule(planOf(0.3), 'UTC');
  assert.equal(schedule.rateAt(utc('2025-03-01T12:00Z')), 0.3);
  assert.equal(schedule.statusAt(utc('2025-03-01T12:00Z')), 'flat');
  assert.deepEqual(schedule.strategies, ['any']);
});

test('periods apply on their days, from their start up to their end', () => {
  const schedule = createSchedule(planOf(0.2, [period(0.5, 17, 21, { days: WEEKDAYS })]), 'UTC');
  // 7 March 2025 is a Friday.
  assert.equal(schedule.rateAt(utc('2025-03-07T16:59Z')), 0.2);
  assert.equal(schedule.rateAt(utc('2025-03-07T17:00Z')), 0.5);
  assert.equal(schedule.rateAt(utc('2025-03-07T20:59Z')), 0.5);
  assert.equal(schedule.rateAt(utc('2025-03-07T21:00Z')), 0.2);
  assert.equal(schedule.rateAt(utc('2025-03-08T18:00Z')), 0.2);
  assert.deepEqual(schedule.strategies, ['any', 'highest', 'grid']);
});

test('three rates with a cheap middle of the day', () => {
  const schedule = createSchedule(planOf(0.3, [period(0.1, 10, 15), period(0.5, 17, 21)]), 'UTC');
  assert.deepEqual(['09', '12', '18'].map((hour) => schedule.statusAt(utc(`2025-03-07T${hour}:00Z`))), ['between', 'lowest', 'highest']);
  assert.deepEqual(schedule.strategies, ['any', 'highest', 'above-lowest', 'grid', 'grid-above-lowest']);
});

test('all five strategies need one month with three rates, not three rates over the year', () => {
  const seasons = [period(0.5, 17, 21, { months: [1] }), period(0.4, 17, 21, { months: [7] })];
  assert.deepEqual(createSchedule(planOf(0.2, seasons), 'UTC').strategies, ['any', 'highest', 'grid']);
});

test('the base rate counts only if the periods leave time uncovered', () => {
  // Weekdays and weekends between them cover the week, so the 0.99 base rate never applies.
  const covered = [period(0.4, 0, 24, { days: WEEKDAYS }), period(0.2, 0, 24, { days: [0, 6] })];
  const schedule = createSchedule(planOf(0.99, covered), 'UTC');
  assert.equal(schedule.statusAt(utc('2025-03-07T12:00Z')), 'highest');
  assert.equal(schedule.statusAt(utc('2025-03-08T12:00Z')), 'lowest');
  // Leaving out Sunday brings it back.
  const gap = createSchedule(planOf(0.99, [covered[0], period(0.2, 0, 24, { days: [6] })]), 'UTC');
  assert.equal(gap.statusAt(utc('2025-03-07T12:00Z')), 'between');
});

test('a period past midnight belongs to the day and month it starts in', () => {
  // Fridays in January. 31 January 2025 is a Friday.
  const january = createSchedule(planOf(0.3, [period(0.1, 22, 6, { days: [5], months: [1] })]), 'UTC');
  assert.equal(january.rateAt(utc('2025-01-31T05:00Z')), 0.3); // started on Thursday
  assert.equal(january.rateAt(utc('2025-01-31T22:00Z')), 0.1);
  assert.equal(january.rateAt(utc('2025-02-01T05:59Z')), 0.1);
  assert.equal(january.rateAt(utc('2025-02-01T06:00Z')), 0.3);
  assert.equal(january.rateAt(utc('2025-02-07T23:00Z')), 0.3); // a Friday, but in February
  // Over the end of a year. 31 December 2025 is a Wednesday.
  const december = createSchedule(planOf(0.3, [period(0.1, 22, 6, { days: [3], months: [12] })]), 'UTC');
  assert.equal(december.rateAt(utc('2026-01-01T05:00Z')), 0.1);
  assert.equal(december.rateAt(utc('2025-01-01T05:00Z')), 0.3); // started on a Tuesday
});

test('cheap nights carried into a flat month do not stop it being flat', () => {
  // Cheap from 22:00 to 06:00 in August only, so September is flat at 0.30.
  const schedule = createSchedule(planOf(0.3, [period(0.1, 22, 6, { months: [8] })]), 'UTC');
  // 02:00 on 1 September is still August's cheap night, and is judged as August's lowest rate.
  assert.equal(schedule.rateAt(utc('2025-09-01T02:00Z')), 0.1);
  assert.equal(schedule.statusAt(utc('2025-09-01T02:00Z')), 'lowest');
  assert.equal(schedule.statusAt(utc('2025-09-01T06:00Z')), 'flat');
  assert.equal(schedule.statusAt(utc('2025-09-02T02:00Z')), 'flat');
  // 1 August has no cheap morning, but August's highest and lowest are the same all month.
  assert.equal(schedule.statusAt(utc('2025-08-01T02:00Z')), 'highest');
});

test('a dear evening carried into the next month does not become its highest rate', () => {
  // August: 0.50 from 18:00 to 02:00. September: 0.15 from 11:00 to 15:00. Otherwise 0.30.
  const schedule = createSchedule(planOf(0.3, [period(0.5, 18, 2, { months: [8] }), period(0.15, 11, 15, { months: [9] })]), 'UTC');
  assert.equal(schedule.rateAt(utc('2025-09-01T01:00Z')), 0.5);
  assert.equal(schedule.statusAt(utc('2025-09-01T01:00Z')), 'highest');
  // September's own highest rate is 0.30. Counting the 0.50 would make it 'between' all month.
  assert.equal(schedule.statusAt(utc('2025-09-01T03:00Z')), 'highest');
  assert.equal(schedule.statusAt(utc('2025-09-20T18:00Z')), 'highest');
});

// Sydney clocks go forward at 2025-10-04T16:00Z (02:00 to 03:00) and back at 2025-04-05T16:00Z
// (03:00 to 02:00). The period is 02:00 to 04:00.
const hoursAtRate = (schedule, from, hours) => Array.from({ length: hours }, (_, i) => i)
  .filter((i) => schedule.rateAt(utc(from) + i * 60) === 0.5);

test('a local clock follows daylight saving', () => {
  const schedule = createSchedule(planOf(0.2, [period(0.5, 2, 4)]), 'Australia/Sydney');
  // Forward: only 03:00 happens, at 16:00Z. Hours are counted from 13:00Z.
  assert.deepEqual(hoursAtRate(schedule, '2025-10-04T13:00Z', 8), [3]);
  // Back: 02:00 at 15:00Z, 02:00 again at 16:00Z and 03:00 at 17:00Z.
  assert.deepEqual(hoursAtRate(schedule, '2025-04-05T13:00Z', 8), [2, 3, 4]);
});

test('a standard clock ignores daylight saving', () => {
  const schedule = createSchedule(planOf(0.2, [period(0.5, 2, 4)], { clock: 'standard' }), 'Australia/Sydney');
  // 02:00 to 04:00 at UTC+10 is always 16:00Z to 18:00Z.
  assert.deepEqual(hoursAtRate(schedule, '2025-10-04T13:00Z', 8), [3, 4]);
  assert.deepEqual(hoursAtRate(schedule, '2025-04-05T13:00Z', 8), [3, 4]);
  assert.deepEqual(hoursAtRate(schedule, '2025-01-05T13:00Z', 8), [3, 4]);
});

// Lowest-rate minutes from an instant to the next highest-rate start.
function minutesLeft(schedule, instant, minutes = 30) {
  return schedule.forReadings({ start: [instant], minutes: [minutes] }).lowestUntilHighest[0];
}

test('highest-rate starts across both clock changes', () => {
  // 02:00 to 02:30, which happens twice on 6 April (15:00Z and 16:00Z) and not on 5 October.
  const short = createSchedule(planOf(0.2, [period(0.5, 2, 2.5)]), 'Australia/Sydney');
  assert.equal(minutesLeft(short, utc('2025-04-05T14:00Z')), 60);
  assert.equal(minutesLeft(short, utc('2025-04-05T15:30Z')), 30);
  // From 01:00 on 5 October the next is 02:00 on the 6th, 15:00Z: 24 real hours away.
  assert.equal(minutesLeft(short, utc('2025-10-04T15:00Z')), 1440);
  // From 02:00 to 04:00 the start on 5 October is where the clocks land, 03:00 or 16:00Z.
  const longer = createSchedule(planOf(0.2, [period(0.5, 2, 4)]), 'Australia/Sydney');
  assert.equal(minutesLeft(longer, utc('2025-10-04T15:00Z')), 60);
});

test('a half-hour clock change, on Lord Howe Island', () => {
  // 01:30 to 03:00. Clocks go back from 02:00 to 01:30 at 2025-04-05T15:00Z, so it lasts from
  // 14:30Z to 16:30Z. They go forward from 02:00 to 02:30 at 2025-10-04T15:30Z: 15:00Z to 16:00Z.
  const schedule = createSchedule(planOf(0.2, [period(0.5, 1.5, 3)]), 'Australia/Lord_Howe');
  const halfHours = (from) => Array.from({ length: 8 }, (_, i) => i).filter((i) => schedule.rateAt(utc(from) + i * 30) === 0.5);
  assert.deepEqual(halfHours('2025-04-05T13:30Z'), [2, 3, 4, 5]);
  assert.deepEqual(halfHours('2025-10-04T14:00Z'), [2, 3]);
  // The same through forReadings, which walks the plan instead of looking up each instant.
  const rates = (from) => [...schedule.forReadings(readingsFrom(utc(from), 30, new Array(8).fill(0))).rate];
  assert.deepEqual(rates('2025-04-05T13:30Z'), [0.2, 0.2, 0.5, 0.5, 0.5, 0.5, 0.2, 0.2]);
  assert.deepEqual(rates('2025-10-04T14:00Z'), [0.2, 0.2, 0.5, 0.5, 0.2, 0.2, 0.2, 0.2]);
  // A period from 01:30 to 02:30 is cut to its first half hour by the change at 15:30Z.
  const cut = createSchedule(planOf(0.2, [period(0.5, 1.5, 2.5)]), 'Australia/Lord_Howe');
  assert.deepEqual([...cut.forReadings(readingsFrom(utc('2025-10-04T14:30Z'), 30, [0, 0, 0, 0])).rate], [0.2, 0.5, 0.2, 0.2]);
});

test('clocks that change at midnight, in Santiago', () => {
  // Saturdays from 23:00 to 01:00. At 2025-04-06T03:00Z midnight becomes 23:00 again, so the hours
  // are 02:00Z, 03:00Z (still Saturday) and 04:00Z. At 2025-09-07T04:00Z midnight becomes 01:00,
  // which leaves only 03:00Z.
  const schedule = createSchedule(planOf(0.2, [period(0.5, 23, 1, { days: [6] })]), 'America/Santiago');
  assert.deepEqual(hoursAtRate(schedule, '2025-04-06T00:00Z', 8), [2, 3, 4]);
  assert.deepEqual(hoursAtRate(schedule, '2025-09-07T00:00Z', 8), [3]);
  const rates = (from) => [...schedule.forReadings(readingsFrom(utc(from), 60, new Array(6).fill(0))).rate];
  assert.deepEqual(rates('2025-04-06T00:00Z'), [0.2, 0.2, 0.5, 0.5, 0.5, 0.2]);
  assert.deepEqual(rates('2025-09-07T00:00Z'), [0.2, 0.2, 0.2, 0.5, 0.2, 0.2]);
});

test('intervals containing a rate change are counted once each', () => {
  // 0.50 from 16:15 to 16:45. Hourly, only 16:00 is split, though by two changes. In half hours
  // 16:00 and 16:30 are. In quarter hours none is.
  const schedule = createSchedule(planOf(0.2, [period(0.5, 16.25, 16.75)]), 'UTC');
  for (const [minutes, expected] of [[60, 1], [30, 2], [15, 0], [5, 0]]) {
    const readings = readingsFrom(utc('2025-03-07T00:00Z'), minutes, new Array(1440 / minutes).fill(0));
    assert.equal(schedule.forReadings(readings).splitIntervals, expected, `${minutes} minutes`);
  }
  // Midnight and the ends of periods at the same rate are not changes.
  const same = createSchedule(planOf(0.2, [period(0.2, 16.25, 16.75)]), 'UTC');
  assert.equal(same.forReadings(readingsFrom(utc('2025-03-06T23:30Z'), 60, new Array(24).fill(0))).splitIntervals, 0);
  // Nor is a new month: at 00:00 on 1 February the 0.20 stops being January's lowest rate, and the
  // interval from 23:30 has it throughout.
  const january = createSchedule(planOf(0.2, [period(0.5, 17, 21, { months: [1] })]), 'UTC');
  assert.equal(january.forReadings(readingsFrom(utc('2025-01-31T23:30Z'), 60, [0])).splitIntervals, 0);
});

// The starts of the intervals in a battery's grid charging window.
function chargingTimes(schedule, from, to, minutes, battery, wait = 'lowestUntilHighest') {
  const readings = readingsFrom(utc(from), minutes, new Array((utc(to) - utc(from)) / minutes).fill(0));
  const { [wait]: left } = schedule.forReadings(readings);
  return [...readings.start].filter((_, i) => left[i] <= fillMinutes(battery, minutes));
}

test('5 kWh at 3 kW takes exactly 20 intervals of 5 minutes', () => {
  assert.equal(fillMinutes({ capacity: 5, power: 3 }, 5), 100);
  // 8.3 kWh at 8.3 kW takes an hour, but (8.3 x 60) / (8.3 x 5) is 12.000000000000002 in floating point.
  assert.equal(fillMinutes({ capacity: 8.3, power: 8.3 }, 5), 60);
  // An excess in the 12th digit counts, and one in the 13th does not.
  assert.equal(fillMinutes({ capacity: 1.00000000001, power: 1 }, 60), 120);
  assert.equal(fillMinutes({ capacity: 1.000000000001, power: 1 }, 60), 60);
  const schedule = createSchedule(planOf(0.2, [period(0.5, 17, 21)]), 'UTC');
  const times = chargingTimes(schedule, '2025-03-07T00:00Z', '2025-03-08T00:00Z', 5, { capacity: 5, power: 3 });
  // 100 minutes before 17:00 is 15:20.
  assert.equal(times.length, 20);
  assert.equal(times[0], utc('2025-03-07T15:20Z'));
  assert.equal(times[19], utc('2025-03-07T16:55Z'));
});

test('4.2 kWh at 1.4 kW takes 3 hourly intervals, before the middle rate starts', () => {
  // Lowest until 06:00, middle until 17:00: the last three lowest-rate hours are 03:00 to 06:00.
  const schedule = createSchedule(planOf(0.3, [period(0.1, 0, 6), period(0.5, 17, 21)]), 'UTC');
  assert.deepEqual(chargingTimes(schedule, '2025-03-07T00:00Z', '2025-03-08T00:00Z', 60, { capacity: 4.2, power: 1.4 }),
    ['03', '04', '05'].map((hour) => utc(`2025-03-07T${hour}:00Z`)));
  // 4.3 kWh needs a fourth.
  assert.equal(chargingTimes(schedule, '2025-03-07T00:00Z', '2025-03-08T00:00Z', 60, { capacity: 4.3, power: 1.4 }).length, 4);
});

test('the charging window waits for the next highest-rate start, over a weekend', () => {
  const schedule = createSchedule(planOf(0.2, [period(0.5, 17, 21, { days: WEEKDAYS })]), 'UTC');
  // From Friday 7 March 21:00 to Monday 10 March 21:00: only Monday 15:00 and 16:00.
  assert.deepEqual(chargingTimes(schedule, '2025-03-07T21:00Z', '2025-03-10T21:00Z', 60, { capacity: 4, power: 2 }),
    [utc('2025-03-10T15:00Z'), utc('2025-03-10T16:00Z')]);
});

test('the charging window counts real time when clocks go back', () => {
  // Highest from 04:00 local, 18:00Z on the day clocks go back. The three hours before it are
  // 02:00, 02:00 again and 03:00.
  const schedule = createSchedule(planOf(0.2, [period(0.5, 4, 8)]), 'Australia/Sydney');
  assert.deepEqual(chargingTimes(schedule, '2025-04-05T10:00Z', '2025-04-05T20:00Z', 60, { capacity: 3, power: 1 }),
    ['15', '16', '17'].map((hour) => utc(`2025-04-05T${hour}:00Z`)));
});

test('there is no window without capacity or power, in a flat month, or before one', () => {
  const schedule = createSchedule(planOf(0.2, [period(0.5, 17, 21, { months: [1, 3] })]), 'UTC');
  const window = (battery, day) => chargingTimes(schedule, `2025-${day}T00:00Z`, `2025-${day}T24:00Z`, 60, battery).length;
  assert.equal(window({ capacity: 2, power: 1 }, '01-10'), 2);
  assert.equal(window({ capacity: 0, power: 1 }, '01-10'), 0);
  assert.equal(window({ capacity: 2, power: 0 }, '01-10'), 0);
  assert.equal(window({ capacity: 2, power: 1 }, '02-10'), 0);
  // After 21:00 on 31 January the next start is in March, with all of flat February between.
  // 24 hours of charging would reach it only if February were not counted (3 + 17 = 20 hours).
  assert.equal(chargingTimes(schedule, '2025-01-31T21:00Z', '2025-02-01T00:00Z', 60, { capacity: 24, power: 1 }).length, 0);
});

test('there is no window before a highest rate that is not dearer', () => {
  // January: 0.50 from 17:00, otherwise 0.30. February: 0.10 from 11:00 to 15:00, otherwise 0.30.
  const plan = planOf(0.3, [period(0.5, 17, 21, { months: [1] }), period(0.1, 11, 15, { months: [2] })]);
  const schedule = createSchedule(plan, 'UTC');
  const times = (day) => chargingTimes(schedule, `${day}T00:00Z`, `${day}T24:00Z`, 60, { capacity: 2, power: 1 });
  // On 31 January, 22:00 and 23:00 come just before February's highest rate, which is also 0.30.
  assert.deepEqual(times('2025-01-31'), [utc('2025-01-31T15:00Z'), utc('2025-01-31T16:00Z')]);
  assert.deepEqual(times('2025-02-01'), [utc('2025-02-01T13:00Z'), utc('2025-02-01T14:00Z')]);
});

test('the wait for a highest-rate start can be most of a year', () => {
  // Only February has a dear hour. From 18:00 on Friday 28 February 2025 the next start is 17:00
  // on 1 February 2026, but eleven flat months lie between, all of them at their lowest rate.
  const schedule = createSchedule(planOf(0.2, [period(0.5, 17, 18, { months: [2] })]), 'UTC');
  assert.equal(minutesLeft(schedule, utc('2025-02-28T18:00Z')), utc('2026-02-01T17:00Z') - utc('2025-02-28T18:00Z'));
});

test('the window before any dearer rate', () => {
  const battery = { capacity: 2, power: 1 };
  const times = (plan, from, to, wait = 'lowestUntilDearer') => chargingTimes(createSchedule(plan, 'UTC'), `${from}T00:00Z`, `${to}T00:00Z`, 60, battery, wait)
    .map((start) => new Date(start * 60000).toISOString().slice(8, 13).replace('T', ' '));
  // Lowest until 06:00 and from 10:00 to 15:00: two hours before each end of it, and the highest rate alone has only the second.
  const twoWindows = planOf(0.1, [period(0.3, 6, 10), period(0.5, 15, 21)]);
  assert.deepEqual(times(twoWindows, '2025-03-07', '2025-03-08'), ['07 04', '07 05', '07 13', '07 14']);
  assert.deepEqual(times(twoWindows, '2025-03-07', '2025-03-08', 'lowestUntilHighest'), ['07 13', '07 14']);
  // The step from the middle to the highest rate is no new start.
  assert.deepEqual(times(planOf(0.3, [period(0.1, 0, 6), period(0.5, 17, 21)]), '2025-03-07', '2025-03-08'), ['07 04', '07 05']);
  // A lowest rate past midnight, from Friday to Saturday.
  assert.deepEqual(times(planOf(0.3, [period(0.1, 22, 1), period(0.5, 17, 21)]), '2025-03-07', '2025-03-09'), ['07 00', '07 23', '08 00', '08 23']);
  // With two rates it is the same window.
  const peak = planOf(0.2, [period(0.5, 17, 21)]);
  assert.deepEqual(times(peak, '2025-03-07', '2025-03-08'), times(peak, '2025-03-07', '2025-03-08', 'lowestUntilHighest'));
  // January ends at its lowest rate of 0.20 from 21:00. February starts in between, at 0.15 or at 0.25.
  const january = [period(0.5, 17, 21, { months: [1] }), period(0.3, 12, 17, { months: [1] })];
  const february = (middle) => planOf(0.2, [...january, period(middle, 0, 6, { months: [2] }), period(0.1, 6, 12, { months: [2] }), period(0.6, 12, 24, { months: [2] })]);
  assert.deepEqual(times(february(0.15), '2025-01-31', '2025-02-01'), ['31 10', '31 11']);
  assert.deepEqual(times(february(0.25), '2025-01-31', '2025-02-01'), ['31 10', '31 11', '31 22', '31 23']);
  // A flat February counts as its lowest rate, so the next start is far away.
  assert.deepEqual(times(planOf(0.2, january), '2025-01-31', '2025-02-02'), ['31 10', '31 11']);
});

test('a valid plan has no problems', () => {
  assert.deepEqual(checkPlan(planOf(0, [period(0.1, 0, 24, { days: [0] }), period(0.5, 22, 0, { days: [1] })])), []);
});

test('each kind of invalid value is reported with its field and period', () => {
  const good = period(0.1, 1, 2);
  const cases = [
    [planOf(-0.1), { code: 'rate-invalid', field: 'baseRate' }],
    [planOf(NaN), { code: 'rate-invalid', field: 'baseRate' }],
    [planOf(0.1, [], { exportRate: -1 }), { code: 'rate-invalid', field: 'exportRate' }],
    [planOf(0.1, [], { supplyPerDay: Infinity }), { code: 'rate-invalid', field: 'supplyPerDay' }],
    [planOf(0.1, [], { clock: 'utc' }), { code: 'clock-invalid', field: 'clock' }],
    [planOf(0.1, [{ ...good, rate: -1 }]), { code: 'rate-invalid', field: 'rate', periodIndex: 0 }],
    [planOf(0.1, [{ ...good, days: [] }]), { code: 'days-invalid', field: 'days', periodIndex: 0 }],
    [planOf(0.1, [{ ...good, days: [7] }]), { code: 'days-invalid', field: 'days', periodIndex: 0 }],
    [planOf(0.1, [{ ...good, months: [] }]), { code: 'months-invalid', field: 'months', periodIndex: 0 }],
    [planOf(0.1, [{ ...good, months: [0] }]), { code: 'months-invalid', field: 'months', periodIndex: 0 }],
    [planOf(0.1, [{ ...good, from: 1440 }]), { code: 'time-invalid', field: 'from', periodIndex: 0 }],
    [planOf(0.1, [{ ...good, to: 1441 }]), { code: 'time-invalid', field: 'to', periodIndex: 0 }],
    [planOf(0.1, [{ ...good, to: good.from }]), { code: 'period-empty', field: 'to', periodIndex: 0 }]
  ];
  for (const [plan, problem] of cases) {
    assert.deepEqual(checkPlan(plan), [problem]);
    assert.throws(() => createSchedule(plan, 'UTC'), (error) => error instanceof InputError
      && error.code === 'plan-invalid' && error.details.problems[0].code === problem.code);
  }
});

test('things that are not plans or zones are refused, not crashed on', () => {
  for (const plan of [undefined, null, 'text', 7]) assert.deepEqual(codes(plan), ['plan-malformed']);
  assert.deepEqual(checkPlan({ ...planOf(0.3), periods: undefined }), [{ code: 'periods-invalid', field: 'periods' }]);
  assert.deepEqual(checkPlan(planOf(0.3, [period(0.1, 1, 2), null])), [{ code: 'period-malformed', field: 'periods', periodIndex: 1 }]);
  assert.throws(() => createSchedule(undefined, 'UTC'), InputError);
  for (const zone of [undefined, null, '', 'Mars/Base']) {
    assert.throws(() => createSchedule(planOf(0.3), zone), (error) => error instanceof InputError && error.code === 'zone-invalid');
  }
});

test('periods overlap only if they cover the same time at different rates', () => {
  const pair = (a, b) => codes(planOf(0.3, [a, b]));
  const clash = ['periods-overlap'];
  assert.deepEqual(pair(period(0.1, 1, 5), period(0.2, 4, 6)), clash);
  assert.deepEqual(pair(period(0.1, 1, 5), period(0.1, 4, 6)), []);
  assert.deepEqual(pair(period(0.1, 1, 5), period(0.2, 5, 6)), []);
  assert.deepEqual(pair(period(0.1, 1, 5, { days: [1] }), period(0.2, 4, 6, { days: [2] })), []);
  assert.deepEqual(pair(period(0.1, 1, 5, { months: [1] }), period(0.2, 4, 6, { months: [2] })), []);
  // Monday night runs into Tuesday morning, not Monday morning.
  assert.deepEqual(pair(period(0.1, 22, 6, { days: [1] }), period(0.2, 5, 7, { days: [2] })), clash);
  assert.deepEqual(pair(period(0.1, 22, 6, { days: [1] }), period(0.2, 5, 7, { days: [1] })), []);
  assert.deepEqual(pair(period(0.1, 22, 6, { days: [6] }), period(0.2, 5, 7, { days: [0] })), clash);
  // The last night of December runs into January, in either order; January's does not reach December.
  assert.deepEqual(pair(period(0.1, 22, 6, { months: [12] }), period(0.2, 5, 7, { months: [1] })), clash);
  assert.deepEqual(pair(period(0.2, 5, 7, { months: [1] }), period(0.1, 22, 6, { months: [12] })), clash);
  assert.deepEqual(pair(period(0.1, 22, 6, { months: [1] }), period(0.2, 5, 7, { months: [12] })), []);
  assert.deepEqual(pair(period(0.1, 22, 6, { months: [12] }), period(0.2, 21, 23, { months: [1] })), []);
  assert.deepEqual(checkPlan(planOf(0.3, [period(0.1, 1, 5), period(0.2, 4, 6)])), [{ code: 'periods-overlap', field: 'from', periodIndex: 1, otherIndex: 0 }]);
});
