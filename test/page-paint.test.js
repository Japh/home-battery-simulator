import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate } from '../site/js/results.js';
import { createSchedule } from '../site/js/plan.js';
import { clockChange, shortHours } from '../site/js/page/clock-strips.js';
import { describeCell, describeHours, describePlan, hasOverlap, isExact, isSeasonal, marksOf, OTHER, paint, partsOfDay, rowsOf } from '../site/js/page/paint.js';
import { addGroup, checkPlanEntry, newPlan, newTime } from '../site/js/page/plan-entry.js';
import { fullCoverage, hourlyReadings, PLAIN, utc } from './helpers.js';

const [WEEK, WEEKEND, BOTH] = [[0], [1], [0, 1]];
const plain = (text) => text.replaceAll('\u00A0', ' ');
const timesOf = ({ times }) => times.map(({ days, chosen, from, to }) => `${days === 'choose' ? chosen.join('') : days} ${from}-${to}`);

function newOne() {
  return { ...newPlan(), other: '27', feedIn: '5', supply: '110', clock: 'local' };
}
function withTimes(...times) {
  const plan = newOne();
  plan.groups[0].rate = '44';
  plan.groups[0].times = times.map(([days, from, to], i) => ({ id: 100 + i, days: Array.isArray(days) ? 'choose' : days, chosen: Array.isArray(days) ? days : [], from, to }));
  return plan;
}
// Paints in place, as the page does.
function brush(plan, rows, first, last = first, id = plan.groups[0].id, month = 1) {
  const { blocked, refused, ...changed } = paint(plan, { rows, hours: [first, last], id, month });
  Object.assign(plan, changed);
  return blocked;
}
const idsOf = (plan, month = 1) => rowsOf(plan, month).map((row) => row.map(({ id }) => id));
const words = (plan) => describePlan(plan).map(plain);

// The rate at every quarter hour of a year, by the plan engine: what a plan really charges.
function ratesOf(plan) {
  const entry = structuredClone(plan);
  entry.groups.forEach((group, i) => { group.rate = String(40 + i); });
  const { plan: made, problems } = checkPlanEntry({ ...entry, type: 'times' });
  assert.deepEqual(problems, []);
  const schedule = createSchedule(made, 'UTC');
  const start = utc('2025-01-01T00:00Z');
  return Array.from({ length: 365 * 96 }, (_, i) => schedule.rateAt(start + i * 15));
}
// Which quarter hours of the year two plans charge differently, as { months, weekdays, hours }.
function differences(before, after) {
  const found = { months: new Set(), weekdays: new Set(), hours: new Set() };
  before.forEach((rate, i) => {
    if (rate === after[i]) return;
    const date = new Date((utc('2025-01-01T00:00Z') + i * 15) * 60000);
    found.months.add(date.getUTCMonth() + 1);
    found.weekdays.add(date.getUTCDay());
    found.hours.add(date.getUTCHours());
  });
  return Object.fromEntries(Object.entries(found).map(([name, set]) => [name, [...set].sort((a, b) => a - b)]));
}

test('painting makes the same times that someone would type', () => {
  const plan = newOne();
  assert.deepEqual(words(plan), ['No hours are painted yet.']);
  brush(plan, WEEK, 15, 20);
  assert.equal(plan.type, 'times');
  assert.deepEqual(timesOf(plan.groups[0]), ['weekdays 15:00-21:00']);
  assert.deepEqual(words(plan), ['Peak is 3 pm to 9 pm, Monday to Friday.']);
  brush(plan, WEEKEND, 15, 20);
  assert.deepEqual(timesOf(plan.groups[0]), ['every 15:00-21:00']);
  assert.deepEqual(words(plan), ['Peak is 3 pm to 9 pm, every day.']);
  // Hour by hour, in any order, it is the same.
  const slowly = newOne();
  for (const hour of [18, 16, 20, 15, 19, 17]) brush(slowly, BOTH, hour);
  assert.deepEqual(timesOf(slowly.groups[0]), ['every 15:00-21:00']);
  assert.deepEqual(idsOf(slowly), idsOf(withTimes(['every', '15:00', '21:00'])).map((row) => row.map((id) => id)));
});

test('clearing takes hours off, splits a time, and leaves nothing behind', () => {
  const plan = withTimes(['every', '15:00', '21:00']);
  brush(plan, WEEK, 17, 18, OTHER);
  assert.deepEqual(timesOf(plan.groups[0]), ['weekdays 15:00-17:00', 'weekend 15:00-21:00', 'weekdays 19:00-21:00']);
  assert.deepEqual(words(plan), ['Peak is 3 pm to 5 pm and 7 pm to 9 pm, Monday to Friday; 3 pm to 9 pm, Saturday and Sunday.']);
  brush(plan, BOTH, 0, 23, OTHER);
  assert.equal(plan.type, null);
  assert.deepEqual(timesOf(plan.groups[0]), ['every -']);
  assert.equal(plan.groups[0].rate, '44');
});

test('hours on both sides of midnight are one time where the days allow it', () => {
  const plan = newOne();
  brush(plan, BOTH, 22, 23);
  brush(plan, BOTH, 0, 5);
  assert.deepEqual(timesOf(plan.groups[0]), ['every 22:00-06:00']);
  assert.deepEqual(words(plan), ['Peak is 10 pm to 6 am, every day.']);
  brush(plan, WEEK, 0, 5, OTHER);
  assert.deepEqual(timesOf(plan.groups[0]), ['weekend 00:00-06:00', 'every 22:00-00:00']);
  brush(plan, BOTH, 0, 23);
  assert.deepEqual(timesOf(plan.groups[0]), ['every 00:00-00:00']);
  assert.deepEqual(words(plan), ['Peak is all day, every day.']);
});

test('a typed time past midnight shows on the days it reaches, and painting elsewhere leaves it', () => {
  const plan = withTimes(['weekdays', '22:00', '02:00']);
  const rows = rowsOf(plan, 1);
  assert.deepEqual([rows[0][22].id, rows[0][0].id, rows[1][0].id], [1, null, null]); // not on Monday, and only on Saturday
  assert.equal(isExact(rows), false);
  const nameOf = (id) => (id === OTHER ? 'All other times' : 'Peak');
  assert.equal(describeCell(rows[0][0], nameOf), 'not the same on each day: All other times and Peak');
  const before = ratesOf(plan);
  brush(plan, WEEK, 7, 8);
  assert.deepEqual(timesOf(plan.groups[0]), ['weekdays 07:00-09:00', 'weekdays 22:00-02:00']);
  assert.deepEqual(differences(before, ratesOf(plan)), { months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], weekdays: [1, 2, 3, 4, 5], hours: [7, 8] });
});

test('half hours and single days are shown as they are, and stay when other hours are painted', () => {
  const plan = withTimes([[1, 3], '15:30', '18:15'], ['weekend', '07:30', '10:00']);
  const [week, weekend] = rowsOf(plan, 1);
  assert.deepEqual([week[15].id, week[16].id, week[14].id, weekend[7].id, weekend[8].id], [null, null, OTHER, null, 1]);
  assert.deepEqual(week[15].days[0].map(({ from, to, id }) => [from, to, id]), [[900, 930, OTHER], [930, 960, 1]]);
  assert.equal(plain(describeCell(weekend[7], (id) => (id === OTHER ? 'Other' : 'Peak'))), 'Other 7 am to 7:30 am, Peak 7:30 am to 8 am');
  const before = ratesOf(plan);
  brush(plan, WEEK, 20);
  assert.deepEqual(timesOf(plan.groups[0]), ['weekend 07:30-10:00', '13 15:30-18:15', 'weekdays 20:00-21:00']);
  const change = differences(before, ratesOf(plan));
  assert.deepEqual([change.weekdays, change.hours], [[1, 2, 3, 4, 5], [20]]);
  // The untouched times keep their fields.
  assert.deepEqual(plan.groups[0].times.map(({ id }) => id).slice(0, 2), [101, 100]);
  // Painting over a part hour sets the whole hour on every day of the row.
  const half = withTimes(['weekdays', '15:30', '18:30']);
  brush(half, WEEK, 18);
  assert.deepEqual(timesOf(half.groups[0]), ['weekdays 15:30-19:00']);
  brush(plan, WEEK, 15);
  assert.equal(rowsOf(plan, 1)[0][15].id, 1);
  assert.deepEqual(timesOf(plan.groups[0]), ['weekend 07:30-10:00', '13 15:00-18:15', '245 15:00-16:00', 'weekdays 20:00-21:00']);
});

test('one rate takes the place of another where it is painted, so they never overlap', () => {
  const plan = withTimes(['every', '15:00', '21:00']);
  const shoulder = addGroup(plan);
  brush(plan, WEEK, 7, 16, shoulder.id);
  assert.deepEqual(plan.groups.map(timesOf), [['weekend 15:00-21:00', 'weekdays 17:00-21:00'], ['weekdays 07:00-17:00']]);
  assert.deepEqual(words(plan), ['Peak is 3 pm to 9 pm, Saturday and Sunday; 5 pm to 9 pm, Monday to Friday.', 'Shoulder is 7 am to 5 pm, Monday to Friday.']);
  assert.deepEqual(checkPlanEntry({ ...plan, groups: plan.groups.map((group) => ({ ...group, rate: '40' })) }).problems, []);
  // Clearing takes off whichever rate is there.
  brush(plan, WEEK, 16, 17, OTHER);
  assert.deepEqual(idsOf(plan)[0].slice(15, 19), [shoulder.id, OTHER, OTHER, 1]);
  assert.deepEqual(marksOf(plan), ['P', 'S']);
  plan.groups[1].name = 'Pool';
  assert.deepEqual(marksOf(plan), ['1', '2']);
});

test('times that were typed to overlap are pointed out, and painting over them settles it', () => {
  const plan = withTimes(['every', '15:00', '21:00']);
  const shoulder = addGroup(plan);
  shoulder.times[0] = { ...shoulder.times[0], from: '20:00', to: '22:00' };
  plan.type = 'times';
  const rows = rowsOf(plan, 1);
  assert.equal(hasOverlap(rows), true);
  assert.equal(rows[0][20].id, null);
  brush(plan, BOTH, 20, 20, shoulder.id);
  assert.equal(hasOverlap(rowsOf(plan, 1)), false);
  assert.deepEqual(plan.groups.map(timesOf), [['every 15:00-20:00'], ['every 20:00-22:00']]);
});

function seasonal() {
  const plan = withTimes(['weekdays', '15:00', '21:00']);
  Object.assign(plan.groups[0], { name: 'Summer peak', months: 'some', chosenMonths: [12, 1, 2] });
  const winter = addGroup(plan);
  Object.assign(winter, { name: 'Winter peak', months: 'some', chosenMonths: [6, 7, 8] });
  winter.times = [{ ...newTime(200), days: 'weekdays', from: '07:00', to: '10:00' }];
  plan.type = 'times';
  return { plan, winter };
}

test('with seasons the rows show one month, and painting changes a rate in its own months only', () => {
  const { plan, winter } = seasonal();
  assert.equal(isSeasonal(plan), true);
  assert.deepEqual([1, 4, 7].map((month) => idsOf(plan, month)[0].filter((id) => id !== OTHER).length), [6, 0, 3]);
  const before = ratesOf(plan);
  assert.deepEqual(brush(plan, WEEK, 15, 16, winter.id, 7), []);
  assert.deepEqual(differences(before, ratesOf(plan)), { months: [6, 7, 8], weekdays: [1, 2, 3, 4, 5], hours: [15, 16] });
  assert.deepEqual(timesOf(plan.groups[0]), ['weekdays 15:00-21:00']);
  assert.deepEqual(words(plan)[1], 'Winter peak is 7 am to 10 am and 3 pm to 5 pm, Monday to Friday, June to August.');
  // Clearing in July leaves the summer alone.
  const now = ratesOf(plan);
  brush(plan, WEEK, 15, 16, OTHER, 7);
  assert.deepEqual(differences(now, ratesOf(plan)).months, [6, 7, 8]);
});

test('a rate that also applies in other months is never changed there by the way', () => {
  const { plan, winter } = seasonal();
  const soak = addGroup(plan);
  brush(plan, BOTH, 10, 13, soak.id, 1); // all year
  const before = ratesOf(plan);
  assert.deepEqual(brush(plan, WEEK, 9, 11, winter.id, 7), [plan.groups[2]]);
  assert.deepEqual(ratesOf(plan), before); // 9 am was winter peak already, and the rest is in the way
  // The other way round the all-year rate covers every month of the one it replaces.
  assert.deepEqual(brush(plan, WEEK, 9, 9, soak.id, 7), []);
  assert.deepEqual(timesOf(plan.groups[1]), ['weekdays 07:00-09:00']);
});

test('a seasonal time past midnight keeps its months when other hours are painted', () => {
  const { plan } = seasonal();
  plan.groups[0].times = [{ ...newTime(300), days: 'every', from: '22:00', to: '02:00' }];
  const before = ratesOf(plan);
  brush(plan, BOTH, 12, 12, plan.groups[0].id, 1);
  assert.deepEqual(timesOf(plan.groups[0]), ['every 12:00-13:00', 'every 22:00-02:00']);
  assert.deepEqual(differences(before, ratesOf(plan)).hours, [12]);
  // Hours after midnight cannot stay without the evening they belong to, so that is left alone.
  const { groups } = plan;
  const clear = (first, last) => paint(plan, { rows: BOTH, hours: [first, last], id: OTHER, month: 1 });
  assert.deepEqual([clear(23, 23).groups, clear(23, 23).refused], [groups, { why: 'night', groups: [groups[0]] }]);
  assert.deepEqual(clear(22, 23).groups, groups);
  assert.deepEqual([timesOf(clear(22, 22).groups[0]), timesOf(clear(0, 1).groups[0]), timesOf(clear(0, 23).groups[0])],
    [['every 12:00-13:00', 'every 23:00-02:00'], ['every 12:00-13:00', 'every 22:00-00:00'], ['every -']]);
});

test('from one rate all day painting starts afresh, and what is half typed is kept', () => {
  const plan = { ...withTimes(['every', '15:00', '21:00']), type: 'flat' };
  assert.ok(idsOf(plan).flat().every((id) => id === OTHER));
  assert.deepEqual(words(plan), ['One rate all day, every day.']);
  brush(plan, WEEK, 7);
  assert.deepEqual(timesOf(plan.groups[0]), ['weekdays 07:00-08:00']);
  plan.groups[0].times.push({ ...newTime(400), from: '17:00' }, newTime(401));
  brush(plan, WEEK, 8);
  assert.deepEqual(timesOf(plan.groups[0]), ['weekdays 07:00-09:00', 'every 17:00-']);
});

test('nothing changes without need', () => {
  const plan = withTimes(['weekdays', '18:00', '21:00'], ['weekdays', '15:00', '18:00']);
  const { groups } = plan;
  brush(plan, WEEK, 16);
  assert.equal(plan.groups[0], groups[0]); // it was painted already, so what was typed stays as it was typed
  brush(plan, WEEK, 3, 3, OTHER);
  assert.equal(plan.groups[0], groups[0]);
  assert.equal(plain(describeHours(groups[0])), '3 pm to 9 pm, Monday to Friday');
});

test('any plan painted by its rows is the same plan', () => {
  // Pseudo-random plans in whole hours, painted onto an empty plan from what the rows show.
  let seed = 7;
  const random = (below) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  for (let i = 0; i < 60; i++) {
    const typed = withTimes();
    addGroup(typed);
    typed.type = 'times';
    for (let k = 0; k < 6; k++) brush(typed, [WEEK, WEEKEND, BOTH][random(3)], random(12), 12 + random(12), [typed.groups[0].id, typed.groups[1].id, OTHER][random(3)]);
    const rows = rowsOf(typed, 1);
    assert.ok(isExact(rows));
    const painted = withTimes();
    addGroup(painted);
    rows.forEach((row, r) => row.forEach(({ id }, hour) => {
      if (id !== OTHER) brush(painted, [r], hour, hour, painted.groups[typed.groups.findIndex((group) => group.id === id)].id);
    }));
    if (typed.groups.some(({ times }) => !times[0]?.from)) continue; // a rate without hours is not finished
    assert.deepEqual(painted.groups.map(timesOf), typed.groups.map(timesOf));
    assert.deepEqual(ratesOf(painted), ratesOf(typed));
  }
});

test('a painted plan gives the same answer as the same plan typed', () => {
  const readings = hourlyReadings('2025-01-01', '2026-01-01', (date) => ({ 7: 0.8, 17: 1.4, 18: 2, 19: 1 + (date.getUTCDate() % 3) / 2, 23: 0.5 }), () => ({ 11: 3, 12: 2.5 }));
  const answer = (entry) => calculate({
    readings, coverage: fullCoverage(readings), zone: 'Australia/Hobart', plan: checkPlanEntry(entry, { clocksMove: true }).plan,
    quotes: [{ id: '1', name: 'Quote 1', price: 6100, capacity: 9.6, power: 4, warrantyYears: 10 }], efficiency: 0.88, ...PLAIN, wear: 0.025
  });
  const typed = withTimes(['weekdays', '07:00', '10:00'], ['every', '16:00', '21:00'], ['every', '23:00', '02:00']);
  const painted = withTimes();
  brush(painted, WEEK, 7, 9);
  brush(painted, BOTH, 16, 20);
  brush(painted, BOTH, 23, 23);
  brush(painted, BOTH, 0, 1);
  for (const clock of ['local', 'standard']) {
    assert.deepEqual(answer({ ...painted, clock }), answer({ ...typed, clock }));
  }
});

test('the daylight saving pictures show the hours of the plan, also past midnight', () => {
  const see = (parts) => parts.filter(({ id }) => id !== OTHER).map(({ from, to, id }) => [from / 60, to / 60, id]);
  const plan = withTimes(['weekdays', '15:00', '21:00']);
  const change = clockChange(plan, 'Australia/Hobart', 2025);
  assert.deepEqual([see(change.winter), see(change.same), see(change.later)], [[[15, 21, 1]], [[15, 21, 1]], [[16, 22, 1]]]);
  assert.deepEqual([change.shift, change.days], [60, [1, 2, 3, 4, 5]]);
  const late = clockChange(withTimes(['every', '20:00', '00:00']), 'Australia/Hobart', 2025);
  assert.deepEqual([see(late.later), late.days], [[[0, 1, 1], [21, 24, 1]], null]);
  assert.deepEqual(see(clockChange(withTimes(['every', '20:00', '00:00']), 'Australia/Lord_Howe', 2025).later), [[0, 0.5, 1], [20.5, 24, 1]]);
  // Each season has its own hours, and in the north summer is July.
  const { plan: seasons, winter } = seasonal();
  const south = clockChange(seasons, 'Australia/Sydney', 2025);
  assert.deepEqual([see(south.winter), see(south.later)], [[[7, 10, winter.id]], [[16, 22, 1]]]);
  assert.deepEqual(see(clockChange(seasons, 'Europe/London', 2025).winter), [[15, 21, 1]]);
  assert.equal(clockChange(newOne(), 'Australia/Hobart', 2025), null);
  assert.deepEqual(partsOfDay(plan, 1, 1).map(({ from, to }) => [from, to]), [[0, 900], [900, 1260], [1260, 1440]]);
  assert.deepEqual([shortHours(900, 1260), shortHours(660, 900), shortHours(1320, 360), shortHours(0, 1440)].map(plain), ['3 to 9 pm', '11 am to 3 pm', '10 pm to 6 am', 'all day']);
});
