import test from 'node:test';
import assert from 'node:assert/strict';
import { examineBattery } from '../site/js/detail.js';
import { buildReadings, suggestRoles } from '../site/js/readings.js';
import { compareRecent, lastMonths } from '../site/js/recent.js';
import { calculate } from '../site/js/results.js';
import { timeZone } from '../site/js/time.js';
import { assertClose, fullCoverage, hourlyReadings, keep, period, PLAIN, planOf, readingsFrom, utc } from './helpers.js';
import { channelLine, dates, dayLine, parse } from './nem12-data.js';
import { randomFrom } from './homes.js';

const ZONE = 'Australia/Sydney';
const day = (instant, zone) => new Date(timeZone(zone).toLocal(instant) * 60000).toISOString().slice(0, 16);

// The dates of the last so many months of hourly readings, on local clocks, or null.
function lastOf(from, to, months, zone = 'UTC') {
  const readings = hourlyReadings('2000-01-01', '2000-01-02', () => ({}));
  const [start, end] = [from, to].map((text) => utc(`${text}Z`));
  const count = (end - start) / 60;
  Object.assign(readings, readingsFrom(start, 60, new Array(count).fill(1)));
  const found = lastMonths({ readings, coverage: fullCoverage(readings) }, zone, months);
  return found && [day(found.start, zone), day(found.end, zone)];
}

test('the last months end with the last whole day and start on the same date of an earlier year', () => {
  assert.deepEqual(lastOf('2022-01-01T00:00', '2025-06-16T00:00', 12), ['2024-06-16T00:00', '2025-06-16T00:00']);
  assert.deepEqual(lastOf('2022-01-01T00:00', '2025-06-16T23:00', 24), ['2023-06-16T00:00', '2025-06-16T00:00']); // the 16th is not whole
  // A year up to 28 February has no 29 February of the year before in it, and one up to the 29th starts on 1 March.
  assert.deepEqual(lastOf('2022-01-01T00:00', '2025-03-01T00:00', 12), ['2024-03-01T00:00', '2025-03-01T00:00']);
  assert.deepEqual(lastOf('2022-01-01T00:00', '2024-03-01T00:00', 12), ['2023-03-01T00:00', '2024-03-01T00:00']);
  assert.deepEqual(lastOf('2022-01-01T00:00', '2024-02-29T00:00', 12), ['2023-03-01T00:00', '2024-02-29T00:00']);
});

test('only what the file is longer than is offered', () => {
  const offered = (from, to, zone) => [24, 12].filter((months) => lastOf(from, to, months, zone) !== null);
  assert.deepEqual(offered('2025-01-01T00:00', '2025-09-01T00:00'), []);
  assert.deepEqual(offered('2025-01-01T00:00', '2026-01-01T00:00'), []);
  assert.deepEqual(offered('2024-12-31T00:00', '2026-01-01T00:00'), [12]);
  assert.deepEqual(offered('2024-01-01T00:00', '2026-01-01T00:00'), [12]);
  assert.deepEqual(offered('2023-12-31T00:00', '2026-01-01T00:00'), [24, 12]);
  // A year on the clock of the file, UTC+10, is a year whatever the clocks at home do.
  for (const zone of [ZONE, 'Australia/Adelaide', 'Australia/Perth', 'Australia/Brisbane']) {
    for (const start of ['01-01', '04-07', '07-01', '10-06']) {
      const from = (year) => new Date(Date.parse(`${year}-${start}T00:00Z`) - 600 * 60000).toISOString().slice(0, 16);
      assert.deepEqual(offered(from(2024), from(2025), zone), [], `${zone}, ${start}`);
    }
  }
});

test('the months follow local clocks through daylight saving', () => {
  // 1 July 2023 to 15 January 2026 on UTC+10. The last whole day in Sydney is the 14th, as its days begin an hour earlier.
  assert.deepEqual(lastOf('2023-06-30T14:00', '2026-01-14T14:00', 12, ZONE), ['2025-01-15T00:00', '2026-01-15T00:00']);
  // The first night of April is an hour longer in 2025 than any in 2024: the clocks go back on the 6th, not the 7th.
  assert.deepEqual(lastOf('2022-01-01T00:00', '2025-04-06T14:00', 12, ZONE), ['2024-04-07T00:00', '2025-04-07T00:00']);
});

test('a reading that runs past either end is left out', () => {
  // Hourly readings on UTC+10 start at half past in Adelaide.
  const readings = readingsFrom(utc('2023-01-01T00:00Z'), 60, new Array(900 * 24).fill(1));
  const { start, end } = lastMonths({ readings, coverage: fullCoverage(readings) }, 'Australia/Adelaide', 12);
  assert.ok(readings.start.includes(start) && readings.start.includes(end));
  assert.ok(day(start, 'Australia/Adelaide').endsWith('T00:30') && day(end, 'Australia/Adelaide').endsWith('T23:30'));
});

test('there is no period without any readings in it', () => {
  const all = readingsFrom(utc('2022-01-01T00:00Z'), 60, new Array(1200 * 24 + 12).fill(1)); // to noon on 15 April 2025
  const readings = keep(all, (date) => date < new Date('2023-01-01') || date >= new Date('2025-04-15'));
  const coverage = fullCoverage(readings);
  assert.equal(lastMonths({ readings, coverage }, 'UTC', 12), null);
});

test('a cut file gives what a file with only those days gives, with gaps and clock changes', () => {
  const days = dates('20221120', 1000);
  // More in winter, a gap of three weeks and another of one day, and a day with a blank half hour.
  const isGap = (one) => (one >= '20240905' && one < '20240926') || one === '20250302';
  const line = (seed) => (one, i) => dayLine(one, Array.from({ length: 48 }, (_, slot) => (one === '20250401' && slot === 9 ? '' : ((i * 7 + slot * 13 + seed) % 11) / 10)));
  const fileOf = (from) => {
    const some = days.map((one, i) => [one, i]).filter(([one]) => one >= from && !isGap(one));
    const lines = (seed) => some.map(([one, i]) => line(seed)(one, i));
    return parse(channelLine('E1'), ...lines(1), channelLine('B1'), ...lines(5));
  };
  const zone = 'Australia/Brisbane'; // where the days of the file are those of the home
  const build = (data, choices) => buildReadings(data, { nmi: null, roles: suggestRoles(data.channels), ...choices });
  const plan = planOf(0.2, [period(0.45, 15, 21)]);
  const battery = { capacity: 8, power: 4 };
  const settings = { efficiency: 0.9, ownUse: 20, reserve: 0.1 };
  const file = fileOf('20221120');
  const whole = build(file);
  for (const [months, from] of [[12, '20240816'], [24, '20230816']]) {
    const cutAt = lastMonths(whole, zone, months);
    const cut = build(file, { startDate: cutAt.start, endDate: cutAt.end });
    const only = build(fileOf(from));
    const { leftOut, ...coverage } = cut.coverage;
    const { leftOut: none, ...expected } = only.coverage;
    assert.deepEqual(coverage, expected);
    assert.deepEqual([leftOut.after, none], [0, { before: 0, after: 0 }]);
    assert.deepEqual([cut.readings, cut.issues], [only.readings, only.issues]);
    const answers = [cut, only].map(({ readings, coverage: over }) => calculate({ readings, coverage: over, plan, zone, quotes: [{ id: '1', name: 'Quote 1', price: 5000, warrantyYears: 10, ...battery }], ...settings, wear: 0.02 }));
    assert.deepEqual(answers[0], answers[1]);
    const strategy = answers[0].quotes[0].best;
    const details = [cut, only].map(({ readings, coverage: over }) => examineBattery({ readings, coverage: over, plan, zone, battery, strategy, ...settings }));
    assert.deepEqual(details[0], details[1]);
  }
});

test('what is reported about meters is only what is so in the period', () => {
  const days = dates('20230101', 900);
  const file = parse(channelLine('E1', { serial: 'M1' }), ...days.map((one) => dayLine(one, [], { fill: 0.4 })),
    channelLine('E1', { serial: 'M2' }), ...days.slice(0, 5).map((one) => dayLine(one, [], { fill: 0.1 })));
  const choices = { nmi: null, roles: suggestRoles(file.channels), noExport: 'none' };
  const whole = buildReadings(file, choices);
  const { start, end } = lastMonths(whole, 'Australia/Brisbane', 12);
  assert.equal(whole.issues[0].count, 5);
  assert.deepEqual(buildReadings(file, { ...choices, startDate: start, endDate: end }).issues, []);
});

// ---- How the last 12 months differ

const compare = (from, to, usage, solar) => {
  const readings = hourlyReadings(from, to, usage, solar);
  return compareRecent(readings, lastMonths({ readings, coverage: fullCoverage(readings) }, 'UTC', 12), 'UTC');
};
const since = (first, before, after) => (date) => ({ 18: date < new Date(first) ? before : after });

test('a step up in use is found, and a steady file has none', () => {
  const step = compare('2022-01-01', '2026-01-01', since('2025-01-01', 10, 14));
  assert.equal(step.months.length, 12);
  assert.deepEqual(Object.keys(step.flows), ['import']);
  assertClose(assert, step.flows.import.recent, 14);
  assertClose(assert, step.flows.import.earlier, 10);
  const winter = (date) => ({ 18: 10 + 8 * Math.cos(((date.getUTCMonth() - 6) / 6) * Math.PI) });
  assert.equal(compare('2022-01-01', '2026-01-01', winter), null);
  // Half a year more of winter than of summer before the last 12 months is no difference either.
  assert.equal(compare('2023-05-01', '2025-11-01', winter), null);
});

test('a difference counts from 15% and 1 kWh a day, both ways and for solar', () => {
  const found = (before, after) => compare('2023-01-01', '2026-01-01', since('2025-01-01', before, after)) !== null;
  assert.deepEqual([[20, 23], [20, 17], [20, 22.9], [20, 17.1], [4, 5], [4, 4.9], [0, 1], [0, 0.9]].map((pair) => found(...pair)), [true, true, false, false, true, false, true, false]);
  const { flows } = compare('2023-01-01', '2026-01-01', () => ({ 18: 5 }), since('2025-01-01', 6, 3));
  assert.deepEqual(Object.keys(flows), ['export']);
});

test('only the months of the year that both have are compared, each counting the same, and at least six', () => {
  const months = (from) => compare(from, '2026-01-01', since('2025-01-01', 5, 10))?.months ?? null;
  assert.equal(months('2024-08-01'), null); // five
  assert.equal(months('2024-07-26'), null); // six days of July
  assert.deepEqual(months('2024-07-25'), [7, 8, 9, 10, 11, 12]);
  // December has three years before the last 12 months and July one, and both count once.
  const usage = (date) => ({ 18: date >= new Date('2025-01-01') ? 20 : date.getUTCMonth() === 11 ? 12 : 0 });
  assertClose(assert, compare('2022-07-01', '2026-01-01', usage).flows.import.earlier, 1);
});

// ---- A typical year

test('a few more winter months do not change the typical year of a steady file', () => {
  // 25 kWh a day bought in the middle of winter and 5 in the middle of summer, with the solar the other way round.
  // Every day differs by up to a fifth from what is usual.
  const random = randomFrom(3);
  const days = Array.from({ length: 1500 }, () => random.between(0.8, 1.2));
  const dayOf = (date) => days[Math.floor((date - new Date('2021-05-01')) / 864e5)];
  const wave = (date, middle, swing) => dayOf(date) * (middle + swing * Math.cos(((date.getUTCMonth() - 6) / 6) * Math.PI));
  const usage = (date) => ({ 18: wave(date, 15, 10) });
  const solar = (date) => ({ 12: wave(date, 12, -8) });
  const run = (from, to) => {
    const readings = hourlyReadings(from, to, usage, solar);
    const quotes = [{ id: '1', name: 'Quote 1', price: 5000, capacity: 10, power: 5, warrantyYears: 10 }];
    const { baseline, quotes: [{ best, strategies }] } = calculate({ readings, coverage: fullCoverage(readings), plan: planOf(0.3), zone: 'UTC', quotes, efficiency: 0.9, ...PLAIN, wear: 0.02 });
    return { ...baseline.energy, bill: baseline.annualBill, saved: strategies[best].annualSavings, warranty: strategies[best].warrantySavings, perDay: readings.import.reduce((sum, value) => sum + value, 0) / (readings.start.length / 24) };
  };
  const [years, extra] = [run('2022-01-01', '2025-01-01'), run('2021-05-01', '2025-01-01')]; // with May to August once more
  assert.ok(extra.perDay > years.perDay * 1.03); // a plain average would go up
  for (const name of ['import', 'export', 'bill', 'saved', 'warranty']) {
    assert.ok(Math.abs(extra[name] / years[name] - 1) < 0.01, `${name}: ${extra[name]}, not ${years[name]}`);
  }
});
