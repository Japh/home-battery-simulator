import test from 'node:test';
import assert from 'node:assert/strict';
import { examineBattery } from '../site/js/detail.js';
import { createSchedule } from '../site/js/plan.js';
import { DAY, toLabel } from '../site/js/time.js';
import { barParts, compareWeeks, costWords, fileKey, lastLook, moneyMarks, monthsName, monthsOf, viewsOf, weeksOf, weekViews } from '../site/js/page/periods.js';
import { describeBars, monthMarks } from '../site/js/page/weeks-section.js';
import { MONTHS } from '../site/js/page/format.js';
import { describeChanges, gatherBlocks, namesOf } from '../site/js/page/year-changes.js';
import { daysOfPicture, gatherColumns } from '../site/js/page/year-picture.js';
import { highestIn, monthDay, monthRows } from '../site/js/page/year-section.js';
import { assertClose, fullCoverage, hourlyReadings, keep, period, PLAIN, planOf, readingsFrom, utc } from './helpers.js';

const plain = (text) => text.replaceAll('\u00A0', ' ');
const total = (list) => list.reduce((sum, value) => sum + value, 0);
const PEAK = planOf(0.27, [period(0.44, 15, 21, { name: 'Peak' })]);

function look(readings, { plan = PEAK, zone = 'UTC', battery = { capacity: 5, power: 5 }, strategy = 'any', efficiency = 1 } = {}) {
  const coverage = fullCoverage(readings);
  let last = coverage.start;
  readings.start.forEach((start, i) => {
    if (start > last) coverage.gaps.push({ start: last, end: start });
    last = start + readings.minutes[i];
  });
  return examineBattery({ readings, coverage, plan, zone, battery, strategy, efficiency, ...PLAIN });
}
const isSummer = (date) => [10, 11, 0, 1, 2].includes(date.getUTCMonth());
const home = (from, to) => hourlyReadings(from, to, (date) => ({ 7: 1, 18: isSummer(date) ? 2 : 4, 19: isSummer(date) ? 1 : 4 }), (date) => ({ 11: isSummer(date) ? 3 : 1, 12: 2 }));

// ---- Months and views

// The views of a file, latest first, as their names and how many months they have.
function viewsIn(from, to) {
  const months = monthsOf(look(home(from, to)));
  return viewsOf(months.length).map((view) => {
    const inside = months.slice(view.from, view.from + view.length);
    return [monthsName(inside), inside.length];
  });
}

test('a file is shown 12 calendar months at a time, the latest first', () => {
  assert.deepEqual(viewsIn('2025-01-01', '2026-01-01'), [['Jan to Dec 2025', 12]]);
  assert.deepEqual(viewsIn('2025-01-01', '2025-07-01'), [['Jan to Jun 2025', 6]]);
  assert.deepEqual(viewsIn('2025-03-01', '2025-04-01'), [['Mar 2025', 1]]);
  assert.deepEqual(viewsIn('2022-01-01', '2026-01-01'), [['Jan to Dec 2025', 12], ['Jan to Dec 2024', 12], ['Jan to Dec 2023', 12], ['Jan to Dec 2022', 12]]);
  assert.deepEqual(viewsIn('2024-03-01', '2025-09-01'), [['Sep 2024 to Aug 2025', 12], ['Mar to Aug 2024', 6]]);
});

test('a year from the middle of a month is one view, and longer files leave no month on its own', () => {
  assert.deepEqual(viewsIn('2024-07-18', '2025-07-18'), [['Jul 2024 to Jul 2025', 13]]);
  assert.deepEqual(viewsIn('2021-07-18', '2025-07-18'), [['Aug 2024 to Jul 2025', 12], ['Aug 2023 to Jul 2024', 12], ['Aug 2022 to Jul 2023', 12], ['Jul 2021 to Jul 2022', 13]]);
  for (let count = 1; count <= 250; count++) {
    const views = viewsOf(count);
    assert.equal(total(views.map(({ length }) => length)), count);
    assert.ok(count === 1 || views.every(({ length }) => length > 1 && length <= 13), String(count));
    views.forEach(({ from }, i) => assert.equal(from, i + 1 < views.length ? views[i + 1].from + views[i + 1].length : 0));
  }
});

test('the months say if something of them is missing or not in the file', () => {
  const readings = keep(hourlyReadings('2025-01-10', '2025-04-01', () => ({ 18: 1 })), (date) => date.getUTCMonth() !== 1 || date.getUTCDate() !== 9);
  const names = (some) => monthRows(monthsOf(look(some))).map(([name]) => name);
  assert.deepEqual(names(readings), ['January 2025 (part)', 'February 2025 (part missing)', 'March 2025']);
  assert.deepEqual(names(readingsFrom(toLabel(2025, 3, 1), 60, new Array(30 * 24 + 1).fill(1))), ['March 2025 (part)']); // it ends an hour into the last day
  assert.deepEqual(names(keep(home('2025-01-01', '2025-04-01'), (date) => date.getUTCMonth() !== 1)), ['January 2025', 'March 2025']);
});

test('part of a picture has the same days, and keeps the colours of the whole', () => {
  const { picture } = look(home('2024-01-01', '2026-01-01'));
  const part = daysOfPicture(picture, 366, 365);
  assert.deepEqual([part.first, part.count, part.strong], [picture.first + 366, 365, picture.strong]);
  assert.deepEqual([...gatherColumns(part, 'with', 365).bought], [...gatherColumns(picture, 'with', 731).bought.slice(366 * picture.slots)]);
});

// ---- Weeks

test('weeks are counted back from the last whole day', () => {
  const details = look(home('2025-01-01', '2025-03-04')); // 62 days
  const { weeks, before, after } = weeksOf(details);
  assert.deepEqual([weeks.length, before, after, weeks[0].start, weeks.at(-1).start + 7], [8, 6, false, 6, 62]);
  const cut = weeksOf(look(readingsFrom(utc('2025-01-01T00:00Z'), 60, new Array(20 * 24 + 5).fill(1)))); // 5 hours of a day at the end
  assert.deepEqual([cut.weeks.length, cut.before, cut.after, cut.weeks.at(-1).start + 7], [2, 6, true, 20]);
  const few = weeksOf(look(home('2025-01-01', '2025-01-05')));
  assert.deepEqual([few.weeks.length, few.weeks[0].length, few.before, few.after], [1, 4, 0, false]);
});

test('every week is in one view of the months, with its last day', () => {
  for (const [from, to] of [['2022-05-18', '2025-09-10'], ['2024-07-18', '2025-07-18'], ['2025-01-01', '2026-01-01'], ['2025-01-01', '2025-07-01']]) {
    const details = look(home(from, to));
    const [months, { weeks }] = [monthsOf(details), weeksOf(details)];
    const views = viewsOf(months.length);
    const found = weekViews(weeks, months, views);
    let next = weeks.length;
    found.forEach(({ from: first, length }, i) => {
      assert.equal(first + length, next);
      next = first;
      const inside = months.slice(views[i].from, views[i].from + views[i].length);
      for (const week of weeks.slice(first, first + length)) {
        const last = week.start + week.length - 1;
        assert.ok(last >= inside[0].start && last < inside.at(-1).start + inside.at(-1).length);
      }
    });
    assert.equal(next, 0);
  }
});

test('the weeks and months add up to the cost of the readings, without the battery and with it', () => {
  const readings = home('2024-02-10', '2025-03-01');
  const details = look(readings);
  const rate = (start) => { const hour = (start % DAY) / 60; return hour >= 15 && hour < 21 ? 0.44 : 0.27; };
  const without = total([...readings.start].map((start, i) => readings.import[i] * rate(start) - readings.export[i] * 0.05));
  const months = monthsOf(details);
  assertClose(assert, total(months.map((month) => month.without.cost)), without);
  assertClose(assert, total(months.map((month) => month.with.cost)), without - total(months.map(({ saved }) => saved)));
  const { weeks, before } = weeksOf(details);
  assert.equal(before, 0);
  assertClose(assert, total(weeks.map(({ saved }) => saved)), total(months.map(({ saved }) => saved)));
  // By hand: from November to March the 5 kWh of solar gives 3 kWh in the evening at 44c and 1 kWh the next morning at 27c.
  const [january] = months.filter(({ year, month }) => year === 2025 && month === 1);
  assertClose(assert, january.without.cost, 31 * (0.27 + 3 * 0.44 - 5 * 0.05));
  assertClose(assert, january.saved, 31 * (3 * 0.44 + 0.27 - 4 * 0.05));
});

test('the best and the worst week are whole weeks with every reading', () => {
  const week = (saved, rest) => ({ saved, missing: 0, length: 7, ...rest });
  assert.deepEqual(compareWeeks([week(3), week(9, { missing: 60 }), week(5), week(5), week(-1), week(-4, { missing: 5 })]), { most: 2, least: 4 });
  assert.deepEqual(compareWeeks([week(3, { missing: 1 }), week(3, { length: 5 })]), { most: null, least: null });
});

// ---- Costs

test('a bar is right for costs, credits and a battery that costs more', () => {
  const parts = (before, after) => barParts(before, after).map(({ from, to, look: name }) => [name, from, to]);
  assert.deepEqual(parts(50, 38), [['paid', 0, 38], ['saved', 50, 38]]);
  assert.deepEqual(parts(20, -5), [['saved', 20, -5]]);
  assert.deepEqual(parts(-5, -12), [['credit', 0, -5], ['saved', -5, -12]]);
  assert.deepEqual(parts(10, 13), [['paid', 0, 10], ['added', 10, 13]]);
  assert.deepEqual(parts(-12, -5), [['credit', 0, -5], ['added', -12, -5]]);
  assert.deepEqual(parts(-2, 3), [['added', -2, 3]]);
  assert.deepEqual(parts(0, 0), []);
  assert.deepEqual(parts(8, 0), [['saved', 8, 0]]);
});

test('the words for a cost say credit below zero, and the amounts shown add up', () => {
  const say = (before, after, isWhole) => {
    const { saved, isMore, now, was } = costWords({ without: { cost: before }, with: { cost: after } }, '$', isWhole);
    return [saved, isMore, now, was].map((one) => (typeof one === 'string' ? plain(one) : one));
  };
  assert.deepEqual(say(104.2, 95.1), ['$9.10', false, '$95.10', '$104.20']);
  assert.deepEqual(say(20, -5.5), ['$25.50', false, '$5.50 credit', '$20.00']);
  assert.deepEqual(say(-5, -12), ['$7.00', false, '$12.00 credit', '$5.00 credit']);
  assert.deepEqual(say(10, 13), ['$3.00', true, '$13.00', '$10.00']);
  assert.deepEqual(say(-0.004, 0.004), ['$0.00', false, '$0.00', '$0.00']);
  assert.deepEqual(say(10.6, 5.4, true), ['$6', false, '$5', '$11']);
  assert.deepEqual(say(3077.2, 2442.4, true), ['$635', false, '$2,442', '$3,077']);
});

test('amounts across a chart are round and have zero among them', () => {
  assert.deepEqual(moneyMarks(0, 104), [0, 50, 100]);
  assert.deepEqual(moneyMarks(-5, 38), [0, 10, 20, 30]);
  assert.deepEqual(moneyMarks(-30, 0), [-30, -20, -10, 0]);
  assert.deepEqual(moneyMarks(0, 0), [0]);
  for (const [low, high] of [[0, 0.03], [-0.7, 2.2], [-900, 12000], [0, 7]]) {
    const marks = moneyMarks(low, high);
    assert.ok(marks.length >= 2 && marks.length <= 6 && marks.some((mark) => Math.abs(mark) < 1e-9) && marks.every((mark) => mark >= low - 1e-9 && mark <= high + 1e-9), `${low} to ${high}: ${marks}`);
  }
});

test('how to read the bars names only the colours in them', () => {
  const bar = (before, after) => ({ isKnown: true, without: { cost: before }, with: { cost: after } });
  const say = (...bars) => describeBars(bars, 'week').text;
  assert.equal(say(bar(10, 6)), 'The full bar is what your power cost in a week, less any solar credit. Green is the part the battery saves you.');
  assert.equal(say(bar(10, 6), bar(4, 5)), 'A full bar with green in it is what your power cost in a week, less any solar credit. Green is the part the battery saves you. A full bar with orange in it is what it would cost with the battery. Orange is the part the battery adds.');
  assert.equal(say(bar(4, 5)), 'The full bar is what it would cost with the battery, in a week, less any solar credit. Orange is the part the battery adds.');
  assert.match(say(bar(10, -6)), /^Above the line, the full bar.* Below the line is credit, where your solar earned more than your power cost\.$/);
  assert.doesNotMatch(say(bar(10, 10.001)), /Orange|Green/);
  assert.doesNotMatch(say({ ...bar(4, 5), isKnown: false }), /Orange/);
});

test('month names start at the bars of their months, however short the first one is', () => {
  const bars = Array.from({ length: 24 }, (_, i) => ({ month: ((6 + i) % 12) + 1, year: 2023 + Math.floor((6 + i) / 12), length: i === 0 ? 2 : 30 }));
  const marks = monthMarks(bars, 1200); // 50 px each
  assert.deepEqual([marks[0], marks.find(({ name }) => name === '2024'), marks.at(-1)], [{ at: 0, name: 'Jul 2023', strong: true }, { at: 300, name: '2024', strong: true }, { at: 1150, name: 'Jun', strong: false }]);
  for (const { at, name } of monthMarks(bars, 600).slice(1)) assert.ok(name === String(bars[at / 25].year) || name.startsWith(MONTHS[bars[at / 25].month - 1].slice(0, 3)), name);
});

test('what was last looked at belongs to its file and to the choices about it', () => {
  const key = fileKey({ id: 1 }, { key: 'a' });
  assert.notEqual(key, fileKey({ id: 2 }, { key: 'a' })); // two files with the same choices
  assert.notEqual(key, fileKey({ id: 1 }, { key: 'b' }));
  assert.deepEqual(lastLook({ key, back: 2 }, key, { back: 0 }), { key, back: 2 });
  assert.deepEqual([lastLook({ key: 'other', back: 2 }, key, { back: 0 }), lastLook(null, key, { back: 0 })], [{ key, back: 0 }, { key, back: 0 }]);
});

// ---- What the battery changes

function changesOf(readings, options) {
  const { months } = look(readings, options);
  return viewsOf(months.list.length).map((view) => describeChanges(months, gatherBlocks(months), view).map(({ id, title, text, where }) => [id, title, plain(text), plain(where)]));
}

test('what the battery changes, worked by hand', () => {
  // On 151 days of summer 4 of the 5 kWh of solar replace the 4 kWh wanted. On the other 214 days there are 3 kWh, all for the
  // hour from 6 pm, which leaves 5 of the 8 kWh of the evening. The first of them starts with 1 kWh left from March.
  const [found] = changesOf(home('2025-01-01', '2026-01-01'));
  assert.deepEqual(found, [
    ['solar', 'Spare solar', `The yellow fades. ${Math.round(4 * 151 + 2 + 3 * 214).toLocaleString('en-AU')} kWh of spare solar is stored, not sent.`, '11 am to 1 pm, in every month shown'],
    ['supply', 'When power costs most', 'The purple fades. The battery supplies 51% of what you bought at the highest rate.', '3 pm to 9 pm, in every month shown'],
    ['empty', 'When it runs out', 'Some purple stays. The battery is empty while 1,069 kWh is still bought at the highest rate, mostly between 7 pm and 8 pm, Apr to Oct.', '7 pm to 8 pm, Apr to Oct']
  ]);
});

test('without solar or a highest rate nothing is said about them', () => {
  const noSolar = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 7: 1, 18: 4 }));
  assert.deepEqual(changesOf(noSolar), [[]]); // nothing goes into the battery
  const night = changesOf(noSolar, { strategy: 'grid', plan: planOf(0.4, [period(0.1, 0, 5, { name: 'Night' })]) });
  assert.deepEqual(night[0].map(([id, , text, where]) => [id, text, where]), [
    ['fill', 'New purple appears. The battery takes 1,825 kWh from the grid at the lowest rate, for when power costs more.', '4 am to 5 am, in every month shown'],
    ['supply', 'The purple fades. The battery supplies 100% of what you bought at the highest rate.', '5 am to 12 am, in every month shown']
  ]);
  const flat = changesOf(home('2025-01-01', '2026-01-01'), { plan: planOf(0.3) });
  assert.deepEqual(flat[0].map(([id, title]) => [id, title]), [['solar', 'Spare solar'], ['supply', 'Power from the battery'], ['empty', 'When it runs out']]);
  assert.match(flat[0][1][2], /The battery supplies \d+% of what you bought between 6 pm and 8 pm\.$/);
});

test('hours of grid charging and of an empty battery are outlined apart if there is nothing between them', () => {
  const plan = planOf(0.1, [period(0.3, 6, 10), period(0.45, 15, 21)]);
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [hour, 1])));
  const [found] = changesOf(readings, { strategy: 'grid-above-lowest', plan, battery: { capacity: 4, power: 4 } });
  const [fill] = found.filter(([id]) => id === 'fill');
  assert.deepEqual(fill.slice(2), ['The purple gets stronger. The battery takes 2,920 kWh from the grid at the lowest rate, for when power costs more.', '5 am to 6 am and 2 pm to 3 pm, in every month shown']);
  // Two peaks a day, with 2 kWh for each and nothing stored in the last hours of them.
  const peaks = planOf(0.1, [period(0.45, 6, 9), period(0.45, 17, 20)]);
  const [short] = changesOf(readings, { strategy: 'grid', plan: peaks, battery: { capacity: 2, power: 2 } });
  assert.deepEqual(short.filter(([id]) => id === 'empty').map(([, , text, where]) => [text, where]), [[
    'Some purple stays. The battery is empty while 730 kWh is still bought at the highest rate, mostly between 8 am and 9 am, and between 7 pm and 8 pm.', '8 am to 9 am and 7 pm to 8 pm, in every month shown'
  ]]);
});

test('each view has its own changes, for its months', () => {
  const readings = hourlyReadings('2024-01-01', '2026-01-01', () => ({ 18: 4 }), (date) => ({ 12: date.getUTCFullYear() === 2025 ? 2 : 0 }));
  const [latest, earlier] = changesOf(readings);
  assert.match(latest[0][2], /730 kWh of spare solar is stored/);
  assert.deepEqual(earlier, []);
});

test('chosen months are named in runs', () => {
  const months = [10, 11, 12, 1, 2, 3].map((month) => ({ month, year: month > 9 ? 2024 : 2025 }));
  assert.equal(namesOf(months, [0, 1, 2, 3, 4, 5]), null);
  assert.equal(namesOf(months, [1, 2, 3]), 'Nov to Jan');
  assert.equal(namesOf(months, [0, 2, 3, 5]), 'Oct, Dec to Jan and Mar');
  assert.equal(namesOf([...months, { month: 10, year: 2025 }], [0]), 'Oct 2024');
});

// ---- One month

test('the average day of a month, and the hours of its highest rate', () => {
  const { months } = look(home('2025-01-01', '2025-03-01'));
  const day = monthDay(months, 1);
  assert.deepEqual([day.supplied[18], day.home[18], day.stored[11], day.sent[12], day.home[7] + day.supplied[7]], [2, 0, 3, 1, 1]);
  const schedule = createSchedule(planOf(0.2, [period(0.4, 15, 21, { days: [1, 2, 3, 4, 5], name: 'Peak' })]), 'UTC');
  const first = toLabel(2025, 2, 1) / DAY;
  assert.deepEqual(highestIn(schedule, 'UTC', first, 28), { bands: [[900, 1260]], name: 'Peak hours on some days' });
  assert.deepEqual(highestIn(createSchedule(PEAK, 'UTC'), 'UTC', first, 28), { bands: [[900, 1260]], name: 'Peak hours' });
  assert.deepEqual(highestIn(createSchedule(planOf(0.3), 'UTC'), 'UTC', first, 28).bands, []);
});
