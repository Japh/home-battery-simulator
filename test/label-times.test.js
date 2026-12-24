import test from 'node:test';
import assert from 'node:assert/strict';
import { convertAurora } from '../site/js/aurora.js';
import { convert } from '../site/js/convert.js';
import { compareTimes, findTimes, readTimes, timesSuitZone, writeTimes } from '../site/js/label-times.js';
import { parseNem12 } from '../site/js/nem12.js';
import { JOBS } from '../site/js/page/jobs.js';
import { readTable } from '../site/js/table.js';
import { DAY, labelParts, timeZone } from '../site/js/time.js';
import { dateText, HOBART, long, readingsOf, table, timeText, usage } from './converter-data.js';
import { planOf } from './helpers.js';

const BRISBANE = 'Australia/Brisbane';
const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const PEAK_TIMES = [{ days: WEEKDAYS, from: 420, to: 600 }, { days: WEEKDAYS, from: 960, to: 1260 }];
const peakOnly = (clock, zone = HOBART) => ({ zone, clock, rates: [{ name: 'Peak', times: PEAK_TIMES }], rest: 'Off-peak' });

const within = (label, times) => {
  const { weekday, minuteOfDay } = labelParts(label);
  return times.some(({ days, from, to }) => days.includes(weekday) && minuteOfDay >= from && minuteOfDay < to);
};
const peakOrNot = (label) => (within(label, PEAK_TIMES) ? 'Peak' : 'Off-peak');

const year = (minutes, zone = HOBART) => usage('2025-01-01', '2026-01-01', minutes, zone);
const quoted = (text) => `"${text.replaceAll('"', '""')}"`;

// Rows of a file on local time. labelAt gets the time on `clock`, and the instant.
function rowsOf(readings, labelAt, { clock = 'standard', zone = HOBART } = {}) {
  const { toLocal, toStandard } = timeZone(zone);
  const toClock = clock === 'local' ? toLocal : toStandard;
  return readings.map(({ start, import: bought }) => {
    const label = toLocal(start);
    return `${dateText(label)},${timeText(label)},${quoted(labelAt(toClock(start), start))},${bought}`;
  });
}

function typed(source, { zone = HOBART, ...rest } = {}) {
  const roles = new Map(source.rows.slice(1).map((row) => [row[2], 'import']));
  return long({ clock: { type: 'local', zone, offsetMinutes: 600 }, energy: { kind: 'typed', valueColumn: 3, typeColumn: 2, roles }, ...rest });
}

function convertRows(rows, options) {
  const source = table('Date,Time,Type,kWh', ...rows);
  return convert(source, typed(source, options));
}
const timesIn = (rows, options) => convertRows(rows, options).suggestedTimes;

// Always the same numbers from 0 up to 1.
function randomNumbers(seed) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function auroraTable(readings, { clock = 'standard', shifted = false } = {}) {
  const zone = timeZone(HOBART);
  const rows = readings.flatMap(({ start, minutes, import: bought, export: sold }) => {
    const label = zone.toLocal(start);
    const when = `${dateText(shifted ? start : label)},${timeText(label)},${timeText(zone.toLocal(start + minutes))}`;
    const tariff = peakOrNot(clock === 'local' ? label : zone.toStandard(start)) === 'Peak' ? 'T93PEAK' : 'T93OFFPEAK';
    return [`${when},${tariff},${bought}`, `${when},T140,${sold}`];
  });
  return readTable(['Date,Time Start,Time End,Tariff,kWh', ...rows].join('\n'));
}

test('a year of labels gives the days, hours and clock, half hourly and hourly', () => {
  for (const minutes of [30, 60]) {
    for (const clock of ['standard', 'local']) {
      const readings = year(minutes);
      const expected = peakOnly(clock);
      assert.deepEqual(timesIn(rowsOf(readings, peakOrNot, { clock })), expected, `${minutes} ${clock}`);
      const aurora = convertAurora(auroraTable(readings, { clock }), undefined, { dates: 'written' });
      assert.deepEqual(aurora.suggestedTimes, expected, `Aurora ${minutes} ${clock}`);
    }
  }
});

test('Aurora files with UTC dates give the same times once the dates are moved', () => {
  for (const minutes of [30, 60]) {
    const { suggestedTimes, datesMoved } = convertAurora(auroraTable(year(minutes), { shifted: true }));
    assert.equal(datesMoved, true);
    assert.deepEqual(suggestedTimes, peakOnly('standard'));
  }
});

// Readings with a label for the time on a clock, as findTimes takes them.
function typesFrom(readings, labelAt, { clock = 'standard', zone = HOBART } = {}) {
  const { toLocal, toStandard } = timeZone(zone);
  const types = new Map();
  for (const { start, minutes } of readings) {
    const name = labelAt((clock === 'local' ? toLocal : toStandard)(start), start);
    if (!types.has(name)) types.set(name, { name, starts: new Map() });
    types.get(name).starts.set(start, { length: minutes, value: 1 });
  }
  return [...types.values()];
}

const HOLIDAYS = ['01/01/2025', '27/01/2025', '10/03/2025', '18/04/2025', '21/04/2025', '25/04/2025', '09/06/2025', '25/12/2025', '26/12/2025'];
const withHolidays = (label) => (HOLIDAYS.includes(dateText(label)) ? 'Off-peak' : peakOrNot(label));

test('public holidays and 2% wrong labels make no difference', () => {
  for (const [minutes, clock] of [[30, 'standard'], [30, 'local'], [60, 'standard'], [60, 'local']]) {
    const random = randomNumbers(7);
    const swap = (label) => ((withHolidays(label) === 'Peak') !== random() < 0.02 ? 'Peak' : 'Off-peak');
    assert.deepEqual(findTimes(typesFrom(year(minutes), swap, { clock }), HOBART), peakOnly(clock));
    if (minutes === 60) assert.deepEqual(timesIn(rowsOf(year(60), swap, { clock })), peakOnly(clock));
  }
});

test('public holidays labelled off-peak make no difference', () => {
  assert.deepEqual(timesIn(rowsOf(year(30), withHolidays)), peakOnly('standard'));
});

test('at least 80% of a cell must have the same label', () => {
  // On one Monday in five, or in four, peak starts late. 40 weeks.
  const late = (every) => (label) => {
    const { weekday, minuteOfDay } = labelParts(label);
    const isLate = weekday === 1 && minuteOfDay === 960 && Math.floor(label / DAY / 7) % every === 0;
    return isLate ? 'Off-peak' : peakOrNot(label);
  };
  const find = (every) => findTimes(typesFrom(usage('2025-01-01', '2025-10-08', 30, BRISBANE), late(every), { zone: BRISBANE }), BRISBANE);
  assert.deepEqual(find(5), peakOnly('local', BRISBANE));
  assert.equal(find(4), null);
});

test('every cell needs four readings', () => {
  const find = (to) => findTimes(typesFrom(usage('2025-01-01', to, 30, BRISBANE), peakOrNot, { zone: BRISBANE }), BRISBANE);
  assert.deepEqual(find('2025-01-29'), peakOnly('local', BRISBANE)); // 28 days
  assert.equal(find('2025-01-28'), null);
});

test('hours that changed for four weeks or more suggest nothing', () => {
  const hours = (days, from, to) => (label) => (within(label, [{ days, from, to }]) ? 'Peak' : 'Off-peak');
  const [FIRST, LAST] = [Date.UTC(2025, 0, 1) / 60000, Date.UTC(2026, 0, 1) / 60000];
  const changes = {
    'weekends are no longer peak': [hours(EVERY_DAY, 900, 1260), hours(WEEKDAYS, 900, 1260)],
    'weekday peak moves': [hours(WEEKDAYS, 900, 1200), hours(WEEKDAYS, 960, 1320)],
    'peak starts half an hour later': [hours(WEEKDAYS, 900, 1200), hours(WEEKDAYS, 930, 1200)],
    'one weekday changes': [hours(WEEKDAYS, 900, 1200), hours([1, 2, 4, 5], 900, 1200)],
    'one weekday is added': [hours(WEEKDAYS, 900, 1200), hours([1, 2, 3, 4, 5, 6], 900, 1200)]
  };
  for (const [name, [before, after]] of Object.entries(changes)) {
    for (const length of [28, 40, 60]) {
      for (const from of [FIRST, FIRST + 170 * DAY, LAST - length * DAY]) {
        const labelAt = (label) => (label >= from && label < from + length * DAY ? after : before)(label);
        assert.equal(findTimes(typesFrom(year(30), labelAt), HOBART), null, `${name}, ${length} days`);
      }
    }
  }
  // Also with days missing between the last readings, and a holiday among weekends that became peak.
  const [before, after] = changes['weekday peak moves'];
  const recent = (label) => (label >= LAST - 60 * DAY ? after : before)(label);
  const holes = year(30).filter(({ start }) => start < LAST - 60 * DAY || Math.floor(start / DAY) % 3 === 0);
  assert.equal(findTimes(typesFrom(holes, recent), HOBART), null);
  const added = (label) => (label >= LAST - 28 * DAY && dateText(label) !== '20/12/2025' ? hours(EVERY_DAY, 900, 1200) : before)(label);
  assert.equal(findTimes(typesFrom(year(30), added), HOBART), null);
  // One weekday alone needs five weeks if a holiday falls on it.
  const saturdays = (label) => (label >= LAST - 35 * DAY && dateText(label) !== '20/12/2025' ? hours([1, 2, 3, 4, 5, 6], 900, 1200) : before)(label);
  assert.equal(findTimes(typesFrom(year(30), saturdays), HOBART), null);
  // Seven weekdays are enough if all of them change.
  const latest = (days) => findTimes(typesFrom(year(30), (label) => (label >= LAST - days * DAY ? after : before)(label)), HOBART);
  assert.equal(latest(9), null);
  assert.notEqual(latest(8), null);
  // A shorter change can be missed, as docs/METHOD.md says.
  const short = (label) => (label >= LAST - 21 * DAY ? changes['weekends are no longer peak'][1] : changes['weekends are no longer peak'][0])(label);
  assert.notEqual(findTimes(typesFrom(year(30), short), HOBART), null);
});

test('labels that do not show the times or the clock suggest nothing', () => {
  const later = (label) => peakOrNot(label - 120);
  const monthOf = (label) => labelParts(label).month;
  const random = randomNumbers(3);
  const cases = {
    'only daylight saving time': rowsOf(usage('2025-10-10', '2026-04-01', 30), peakOrNot),
    'only standard time': rowsOf(usage('2025-04-10', '2025-10-01', 30), peakOrNot),
    'too little of one of them': rowsOf(usage('2025-04-10', '2025-10-20', 30), peakOrNot),
    'too little of one of them, local': rowsOf(usage('2025-04-10', '2025-10-20', 30), peakOrNot, { clock: 'local' }),
    'other hours for half the year': rowsOf(year(30), (label) => (monthOf(label) > 3 && monthOf(label) < 10 ? later : peakOrNot)(label)),
    'other hours for two months': rowsOf(year(30), (label) => ([6, 7].includes(monthOf(label)) ? later : peakOrNot)(label)),
    'peak for one month only': rowsOf(year(30), (label) => (monthOf(label) === 7 ? peakOrNot(label) : 'Off-peak')),
    'random labels': rowsOf(year(30), () => (random() < 0.5 ? 'Peak' : 'Off-peak')),
    'one label': rowsOf(year(30), () => 'Peak'),
    'no label for the rest': rowsOf(year(30), (label) => (peakOrNot(label) === 'Peak' ? 'Peak' : '')),
    'five labels': rowsOf(year(30), (label) => `Rate ${Math.floor(labelParts(label).minuteOfDay / 300)}`),
    'three weeks': rowsOf(usage('2025-03-20', '2025-04-10', 30), peakOrNot),
    'more than three times in a day': rowsOf(year(30), (label) => (labelParts(label).minuteOfDay % 360 < 60 ? 'Peak' : 'Off-peak'))
  };
  for (const [name, rows] of Object.entries(cases)) assert.equal(timesIn(rows), null, name);
});

test('a few wrong labels never point to the wrong clock', () => {
  // Two weeks of standard time in three months, so the wrong clock has few readings against it.
  const { toLocal, toStandard } = timeZone(HOBART);
  const readings = usage('2025-01-10', '2025-04-13', 60);
  const found = { local: 0, standard: 0 };
  for (let seed = 1; seed <= 300; seed++) {
    const random = randomNumbers(seed);
    const clock = seed % 2 ? 'local' : 'standard';
    const types = ['Off-peak', 'Peak'].map((name) => ({ name, starts: new Map() }));
    for (const { start } of readings) {
      const isPeak = peakOrNot((clock === 'local' ? toLocal : toStandard)(start)) === 'Peak';
      types[Number(isPeak !== random() < 0.03)].starts.set(start, { length: 60, value: 1 });
    }
    const times = findTimes(types, HOBART);
    if (!times) continue;
    assert.equal(times.clock, clock, `seed ${seed}`);
    found[clock]++;
  }
  assert.ok(found.local > 0 && found.standard > 0);
});

test('columns side by side, a signed column and a file without types suggest nothing', () => {
  const lines = year(60).map(({ start, import: bought }) => {
    const label = timeZone(HOBART).toLocal(start);
    const isPeak = peakOrNot(start + 600) === 'Peak';
    return `${dateText(label)},${timeText(label)},${isPeak ? bought : ''},${isPeak ? '' : bought}`;
  });
  const source = table('Date,Time,Peak,Off-peak', ...lines);
  assert.equal(convert(source, long({ energy: { kind: 'columns', import: [2, 3], export: null } })).suggestedTimes, null);
  const single = table('Date,Time,Type,kWh', ...rowsOf(year(60), peakOrNot));
  assert.equal(convert(single, long({ energy: { kind: 'signed', column: 3, positive: 'import' } })).suggestedTimes, null);
  assert.equal(convert(single, long({ energy: { kind: 'typed', valueColumn: 3, typeColumn: null, roles: new Map([['', 'import']]) } })).suggestedTimes, null);
});

test('without daylight saving the clock is local', () => {
  for (const clock of ['standard', 'local']) {
    const rows = rowsOf(year(30, BRISBANE), peakOrNot, { clock, zone: BRISBANE });
    assert.deepEqual(timesIn(rows, { zone: BRISBANE }), peakOnly('local', BRISBANE));
  }
  // Five weeks are enough there.
  const short = rowsOf(usage('2025-01-01', '2025-02-05', 30, BRISBANE), peakOrNot, { zone: BRISBANE });
  assert.deepEqual(timesIn(short, { zone: BRISBANE }), peakOnly('local', BRISBANE));
});

test('three labels with other hours at the weekend', () => {
  const peak = [{ days: WEEKDAYS, from: 900, to: 1200 }];
  const shoulder = [{ days: WEEKDAYS, from: 420, to: 900 }, { days: WEEKDAYS, from: 1200, to: 1320 }, { days: [0, 6], from: 480, to: 1320 }];
  const labelAt = (label) => (within(label, peak) ? 'Peak usage' : within(label, shoulder) ? 'SHOULDER' : 'off peak');
  assert.deepEqual(timesIn(rowsOf(year(30), labelAt)),
    { zone: HOBART, clock: 'standard', rates: [{ name: 'Peak', times: peak }, { name: 'Shoulder', times: shoulder }], rest: 'Off-peak' });
});

test('a time that goes on after midnight is one time', () => {
  const during = (days) => (label) => {
    const { weekday, minuteOfDay } = labelParts(label);
    return minuteOfDay >= 1320 ? days.includes(weekday) : minuteOfDay < 360 && days.includes((weekday + 6) % 7);
  };
  const cases = [
    [during(EVERY_DAY), [{ days: EVERY_DAY, from: 1320, to: 360 }]],
    [during(WEEKDAYS), [{ days: WEEKDAYS, from: 1320, to: 360 }]],
    [during([6]), [{ days: [6], from: 1320, to: 360 }]],
    // The whole weekend. No time can be a day or longer without starting and ending at midnight.
    [(label) => [0, 6].includes(labelParts(label).weekday), [{ days: [0, 6], from: 0, to: DAY }]],
    // From Friday at 10 pm to Sunday at 6 am.
    [(label) => during([5, 6])(label) || labelParts(label).weekday === 6,
      [{ days: [5], from: 1320, to: DAY }, { days: [6], from: 0, to: DAY }, { days: [0], from: 0, to: 360 }]],
    // Ends at midnight.
    [(label) => labelParts(label).minuteOfDay >= 1200, [{ days: EVERY_DAY, from: 1200, to: DAY }]]
  ];
  for (const [isNight, times] of cases) {
    const { suggestedTimes, nem12 } = convertRows(rowsOf(year(60), (label) => (isNight(label) ? 'Night' : 'Day')));
    assert.deepEqual(suggestedTimes, { zone: HOBART, clock: 'standard', rates: [{ name: 'Night', times }], rest: 'Day' });
    assert.deepEqual(parseNem12(nem12).suggestedTimes, suggestedTimes);
  }
});

test('names', () => {
  const long31 = `${'x'.repeat(29)}yz`;
  const cases = [
    // label of the peak hours, label of the rest, name of each
    ['T93PEAK', 'T93OFFPEAK', 'Peak', 'Off-peak'],
    ['peak rate', 'Off Peak rate', 'Peak', 'Off-peak'],
    ['PEAK', 'OFF_PEAK', 'Peak', 'Off-peak'],
    ['Peak', 'Non-peak', 'Peak', 'Off-peak'],
    ['Peak shoulder', 'Off-peak', 'Shoulder', 'Off-peak'],
    ['Peak 2', 'Peak 1', 'Peak 2', 'Peak 1'], // both would be Peak
    ['peak', 'Peak', 'peak 2', 'Peak'], // the same name to the page
    ['Rate B', 'Rate A', 'Rate B', 'Rate A'],
    [`${long31}1`, `${long31}2`, `${'x'.repeat(29)}y`, `${'x'.repeat(28)} 2`],
    [`${'x'.repeat(29)}😀`, 'Day', 'x'.repeat(29), 'Day'],
    ['a;b|c,"d"\n\te\u007F\u202Ef', '<img src=x onerror=alert(1)>', 'a b c d e f', '<img src=x onerror=alert(1)>'],
    ['__proto__', 'constructor', '__proto__', 'constructor'],
    ['HBSIM times 1;', ';;Off-peak;;', 'HBSIM times 1', 'Off-peak']
  ];
  for (const [peak, other, peakName, otherName] of cases) {
    const { suggestedTimes, nem12 } = convertRows(rowsOf(year(60), (label) => (peakOrNot(label) === 'Peak' ? peak : other)));
    assert.deepEqual(suggestedTimes, { zone: HOBART, clock: 'standard', rates: [{ name: peakName, times: PEAK_TIMES }], rest: otherName });
    assert.deepEqual(parseNem12(nem12).suggestedTimes, suggestedTimes, peak);
  }
  // Nothing is left of the name.
  assert.equal(timesIn(rowsOf(year(60), (label) => (peakOrNot(label) === 'Peak' ? '|;|' : 'Day'))), null);
});

test('off-peak is the rest even if it covers less time', () => {
  const { rates, rest } = timesIn(rowsOf(year(60), (label) => (labelParts(label).minuteOfDay < 360 ? 'Off-peak' : 'Day')));
  assert.deepEqual([rates, rest], [[{ name: 'Day', times: [{ days: EVERY_DAY, from: 360, to: DAY }] }], 'Off-peak']);
});

test('two off-peak labels keep their names, and the longer one is the rest', () => {
  const labelAt = (label) => {
    const { minuteOfDay } = labelParts(label);
    return minuteOfDay < 300 ? 'Super off-peak' : minuteOfDay < 960 ? 'Off-peak' : 'Peak';
  };
  const { rates, rest } = timesIn(rowsOf(year(60), labelAt));
  assert.deepEqual([rates.map(({ name }) => name), rest], [['Peak', 'Super off-peak'], 'Off-peak']);
});

test('where an interval has rows for several labels, the one above zero counts', () => {
  const rows = rowsOf(year(60), peakOrNot).flatMap((row) => {
    const other = row.includes('"Peak"') ? row.replace('"Peak"', '"Off-peak"') : row.replace('"Off-peak"', '"Peak"');
    return [row, other.replace(/[^,]*$/, '0')];
  });
  assert.deepEqual(timesIn(rows), peakOnly('standard'));
  // With both above zero there is nothing to go by.
  assert.equal(timesIn(rows.map((row) => row.replace(/,0$/, ',0.1'))), null);
});

test('an interval that is partly peak and partly off-peak agrees with neither', () => {
  // Hourly, with peak from 4:30 pm to 8:30 pm. On some days nothing is used from 4 pm to 4:30 pm.
  const half = [{ days: WEEKDAYS, from: 990, to: 1230 }];
  for (const share of [0.05, 0.2, 0.3]) {
    const random = randomNumbers(5);
    const types = ['Off-peak', 'Peak'].map((name) => ({ name, starts: new Map() }));
    for (const { start } of year(60)) {
      const used = [0, 0];
      for (const minute of [0, 30]) {
        const label = start + 600 + minute;
        if (labelParts(label).minuteOfDay !== 960 || random() >= share) used[Number(within(label, half))] += 0.3;
      }
      types.forEach(({ starts }, i) => starts.set(start, { length: 60, value: used[i] }));
    }
    assert.equal(findTimes(types, HOBART), null, `${share}`);
  }
});

test('clocks that move only for a few weeks are noticed', () => {
  // Clocks in Morocco go back around Ramadan, from 23 February to 6 April 2025, and are the same on 1 January and 1 July.
  const zone = 'Africa/Casablanca';
  const find = (clock, from, to) => findTimes(typesFrom(usage(from, to, 30, zone), peakOrNot, { clock, zone }), zone);
  assert.deepEqual(find('local', '2025-02-01', '2025-03-27'), peakOnly('local', zone));
  assert.equal(find('standard', '2025-02-01', '2025-03-27'), null);
  assert.equal(find('standard', '2025-02-17', '2025-03-27'), null);
  assert.equal(find('standard', '2025-01-01', '2026-01-01'), null);
  assert.deepEqual(find('local', '2025-05-01', '2025-09-01'), peakOnly('local', zone)); // they do not move then
});

test('only rows for power bought count', () => {
  const rows = rowsOf(year(60), peakOrNot);
  const source = table('Date,Time,Type,kWh', ...rows, ...rowsOf(year(60), () => 'Solar'), ...rowsOf(year(60), () => 'Hot water'));
  const mapping = typed(source);
  mapping.energy.roles.set('Solar', 'export').set('Hot water', 'separate');
  assert.deepEqual(convert(source, mapping).suggestedTimes, peakOnly('standard'));
});

test('a change of interval length, any order of rows, and gaps', () => {
  const [before, after] = [usage('2025-01-01', '2025-06-10', 30), usage('2025-06-10', '2026-01-01', 5)];
  const expected = peakOnly('standard');
  const mixed = rowsOf([...before, ...after], peakOrNot);
  assert.deepEqual(timesIn(mixed), expected);
  assert.deepEqual(timesIn([...mixed].reverse()), expected);
  assert.deepEqual(timesIn(rowsOf([...usage('2025-01-01', '2025-06-10', 60), ...usage('2025-06-10', '2026-01-01', 30)], peakOrNot)), expected);
  const random = randomNumbers(11);
  const holes = rowsOf(year(30), peakOrNot).filter((_, i) => random() > 0.1 && (i < 5000 || i > 6500));
  assert.deepEqual(timesIn(holes), expected);
  assert.deepEqual(timesIn(holes.reverse()), expected);
});

test('days when clocks change are placed by their true time, and unclear times are ignored', () => {
  // Only the first and last hours of peak could tell, if the changes themselves were misplaced.
  const nights = [{ days: [0], from: 120, to: 180 }];
  const labelAt = (label) => (within(label, nights) ? 'Peak' : 'Off-peak');
  const rows = rowsOf(year(30), labelAt);
  assert.deepEqual(timesIn(rows), { zone: HOBART, clock: 'standard', rates: [{ name: 'Peak', times: nights }], rest: 'Off-peak' });
  // One row for each time of the repeated hour: the value is unknown, and so is its label.
  const once = [...new Map(rows.map((row) => [row.split(',').slice(0, 2).join(), row])).values()];
  assert.equal(once.length, rows.length - 2);
  assert.deepEqual(timesIn(once), timesIn(rows));
});

test('a wide file with a column of types works', () => {
  const heads = Array.from({ length: 24 }, (_, h) => `${h}:00`);
  const zone = BRISBANE;
  const days = Array.from({ length: 60 }, (_, d) => Date.UTC(2025, 2, 1 + d) / 60000);
  const lines = days.flatMap((day) => ['Peak', 'Off-peak'].map((type) =>
    [dateText(day), type, ...heads.map((_, h) => (peakOrNot(day + h * 60) === type ? 1 : ''))].join()));
  const source = table(['Date', 'Type', ...heads].join(), ...lines);
  const mapping = typed(source, { zone, layout: 'wide', timeColumn: null, wide: { firstColumn: 2, lastColumn: 25 } });
  mapping.energy = { kind: 'typed', valueColumn: null, typeColumn: 1, roles: new Map([['Peak', 'import'], ['Off-peak', 'import']]) };
  assert.deepEqual(convert(source, mapping).suggestedTimes, peakOnly('local', zone));
});

test('a file on a fixed clock is placed in the zone, if there is one', () => {
  const readings = year(60);
  const rows = readings.map(({ start, import: bought }) => `${dateText(start + 600)},${timeText(start + 600)},${peakOrNot(start + 600)},${bought}`);
  const fixed = (zone) => timesIn(rows, { clock: { type: 'fixed', zone, offsetMinutes: 600 } });
  assert.deepEqual(fixed(HOBART), peakOnly('standard'));
  assert.equal(fixed(undefined), null);
});

test('a downloaded file gives the same times, readings and issues', () => {
  const rows = rowsOf(year(60), peakOrNot);
  const { nem12, suggestedTimes, issues } = convertRows(rows);
  const text = 'HBSIM times 1;Australia/Hobart;standard;Off-peak;Peak|12345 0700-1000|12345 1600-2100';
  assert.equal(writeTimes(suggestedTimes), text);
  // The file starts at 11 pm on 31 December, UTC+10, so 1 January is the first whole day.
  assert.match(nem12.split('\r\n')[5], /^300,20250101,/);
  assert.ok(nem12.split('\r\n')[5].endsWith(`,,0,${text},,`));
  assert.equal(nem12.split('HBSIM times').length, 2);
  assert.deepEqual(parseNem12(nem12).suggestedTimes, suggestedTimes);

  // The same readings without their types: no other byte differs.
  const source = table('Date,Time,Type,kWh', ...rows);
  const plain = convert(source, long({ energy: { kind: 'columns', import: 3, export: null } }));
  assert.equal(plain.suggestedTimes, null);
  assert.equal(nem12.replace(`,,0,${text},,`, ',,,,,'), plain.nem12);
  assert.deepEqual(issues, plain.issues);
  assert.deepEqual(readingsOf(nem12), readingsOf(plain.nem12));
  assert.deepEqual({ ...parseNem12(nem12), suggestedTimes: null }, parseNem12(plain.nem12));
});

test('the times go with the first day that is all actual or all of unknown quality, or are left out', () => {
  const rows = rowsOf(year(60), peakOrNot);
  const withQuality = (qualityOf) => {
    const source = table('Date,Time,Type,kWh,Quality', ...rows.map((row, i) => `${row},${qualityOf(i)}`));
    return convert(source, typed(source, { qualityColumn: 4 }));
  };
  const some = withQuality((i) => (i < 20 ? 'E' : 'A'));
  const [line] = some.nem12.split('\r\n').filter((one) => one.includes('HBSIM times'));
  assert.equal(line.slice(0, 13), '300,20250102,');
  assert.deepEqual(parseNem12(some.nem12).suggestedTimes, peakOnly('standard'));
  // A day with some of each says more than its record can hold with the times.
  const mixed = withQuality((i) => (i < 20 ? '' : 'A'));
  assert.equal(mixed.nem12.split('\r\n').find((one) => one.includes('HBSIM times')).slice(0, 13), '300,20250102,');
  const none = withQuality(() => 'E');
  assert.deepEqual(none.suggestedTimes, peakOnly('standard'));
  assert.equal(none.nem12.includes('HBSIM times'), false);
  assert.equal(parseNem12(none.nem12).suggestedTimes, null);
});

test('times that do not fit in 240 characters are left out', () => {
  const times = [0, 1, 2].map((i) => ({ days: WEEKDAYS, from: i * 120, to: i * 120 + 60 }));
  const rates = ['a', 'b', 'c'].map((letter, i) => ({ name: letter.repeat(30), times: times.map((time) => ({ ...time, from: time.from + i * 420, to: time.to + i * 420 })) }));
  assert.equal(writeTimes({ zone: HOBART, clock: 'local', rates, rest: 'd'.repeat(30) }), null);
  assert.ok(writeTimes({ zone: HOBART, clock: 'local', rates: rates.slice(0, 2), rest: 'd'.repeat(30) }).length <= 240);
});

test('stored text that the converter would not have written is ignored', () => {
  const good = 'HBSIM times 1;Australia/Hobart;standard;Off-peak;Peak|12345 0700-1000|12345 1600-2100';
  assert.deepEqual(readTimes(good), peakOnly('standard'));
  for (let length = 0; length < good.length; length++) {
    const cut = readTimes(good.slice(0, length));
    if (length !== good.indexOf('|', good.indexOf('|') + 1)) assert.equal(cut, null, good.slice(0, length));
  }
  const bad = [
    good.toLowerCase(), good.replace('times 1', 'times 2'), `${good};`, `${good}|`, ` ${good}`, `${good} `,
    good.replace('Australia/Hobart', 'Nowhere/Else'), good.replace('Australia/Hobart', ''), good.replace('Australia/Hobart', '+10:00'),
    good.replace('standard', 'fixed'), good.replace('standard', '__proto__'),
    good.replace('Off-peak', ''), good.replace('Off-peak', 'PEAK'), good.replace('Off-peak', 'x'.repeat(31)), good.replace('Off-peak', 'a  b'),
    good.replace('Off-peak', 'a\u202Eb'), good.replace(';Peak', ';'), good.replace('12345', '54321'), good.replace('12345', '11'), good.replace('12345', '7'),
    good.replace('12345', ''), good.replace('0700', '0660'), good.replace('0700', '2400'), good.replace('0700', '1000'), good.replace('1000', '0000'),
    good.replace('2100', '2430'), good.replace('2100', '9999'), good.replace('0700', '700'), good.replace('0700', '-700'),
    `${good}|0 0000-0100|6 0000-0100`, `${good};Shoulder|1 0900-1100`, `${good};A|0 0000-0100;B|0 0100-0200;C|0 0200-0300`,
    good.replace(/\|.*/, ''), `${good};${'x'.repeat(200)}`, 'HBSIM times 1', `HBSIM times 1${';'.repeat(200)}`, ''
  ];
  for (const text of bad) assert.equal(readTimes(text), null, text);
  assert.equal(readTimes('HBSIM times 1;'.repeat(1e6)), null);
});

test('in a file, bad or unmarked text gives no times and no error', () => {
  const { nem12, suggestedTimes } = convertRows(rowsOf(year(60), peakOrNot));
  const { suggestedTimes: _, ...expected } = parseNem12(nem12);
  const times = /HBSIM times[^,]*/;
  const change = (text) => {
    const { suggestedTimes: found, ...rest } = parseNem12(text);
    assert.deepEqual(rest, expected);
    return found;
  };
  for (const text of ['', 'HBSIM times 1', 'HBSIM times 1;;;;', `HBSIM ${'x'.repeat(1e5)}`, 'Meter fault', '=1+1', '"HBSIM times 1']) {
    assert.equal(change(nem12.replace(times, text)), null, text.slice(0, 40));
  }
  assert.deepEqual(change(nem12.replace(times, (text) => `"${text}"`)), suggestedTimes); // as a spreadsheet may save it
  assert.equal(change(nem12.replace(',,0,HBSIM', ',,79,HBSIM')), null);
  assert.equal(parseNem12(nem12.replace(',,0,HBSIM', ',A52,0,HBSIM')).suggestedTimes, null);
  // Two versions, as in files that were joined.
  const [, stored] = /(,0,HBSIM times[^,]*,,)/.exec(nem12);
  assert.deepEqual(change(nem12.replace(/,,,,(?=\r\n300,20250601)/, stored)), suggestedTimes);
  assert.equal(change(nem12.replace(/,,,,(?=\r\n300,20250601)/, stored.replace('0700', '0800'))), null);

  const unmarked = parseNem12(nem12.replace(/^100.*/, '100,NEM12,202601010000,MADEUP,MADEUP'));
  assert.deepEqual([unmarked.converted, unmarked.suggestedTimes], [false, null]);
  assert.equal(parseNem12(nem12.replace(/^100.*\r\n/, '')).suggestedTimes, null);
});

test('the jobs of the page give the times with the data, for a table and for its download', async () => {
  const lines = ['Date,Time,Type,kWh', ...rowsOf(year(60), peakOrNot)];
  const read = JOBS.get('read');
  const { table: source } = await read({ id: 'a', file: new File([lines.join('\n')], 'a.csv'), zone: HOBART });
  const result = JOBS.get('convert')({ id: 'a', mapping: typed(source), aurora: false });
  assert.deepEqual(result.data.suggestedTimes, peakOnly('standard'));
  const again = await read({ id: 'b', file: new File([result.nem12], 'b.csv'), zone: HOBART });
  assert.deepEqual(again.data, result.data);
  assert.deepEqual(structuredClone(result.data.suggestedTimes), result.suggestedTimes);
});

test('the times hold in a place with the same clocks', () => {
  const suits = (zone) => timesSuitZone(peakOnly('standard'), zone, 2025);
  assert.deepEqual(['Australia/Hobart', 'Australia/Melbourne', 'Australia/Sydney'].map(suits), [true, true, true]);
  assert.deepEqual(['Australia/Brisbane', 'Australia/Adelaide', 'Australia/Perth', 'Europe/London'].map(suits), [false, false, false, false]);
  assert.equal(timesSuitZone(peakOnly('local', BRISBANE), 'Australia/Sydney', 2025), false);
});

test('a plan is compared with the times of the file', () => {
  const file = peakOnly('standard');
  const period = (name, times, months = null, rate = 0.4) => times.map((time) => ({ name, rate, months, ...time }));
  const compare = (periods, { clock = 'standard', times = file } = {}) => compareTimes(planOf(0.2, periods, { clock }), times, 2025);
  const rest = [{ days: WEEKDAYS, from: 1260, to: 420 }, { days: WEEKDAYS, from: 600, to: 960 }, { days: [0, 6], from: 420, to: DAY }, { days: [0, 1], from: 0, to: 420 }];

  assert.equal(compare(period('Peak', PEAK_TIMES)), 'same');
  assert.equal(compare(period('Dear', PEAK_TIMES, null, 0)), 'same'); // names and prices do not matter
  assert.equal(compare(period('Off-peak', rest)), 'same'); // the other way round
  assert.equal(compare([...period('Morning', PEAK_TIMES.slice(0, 1)), ...period('Evening', PEAK_TIMES.slice(1))]), 'same');
  assert.equal(compare([...period('Winter', PEAK_TIMES, [6, 7, 8]), ...period('Summer', PEAK_TIMES, [1, 2, 3, 4, 5, 9, 10, 11, 12])]), 'same');

  assert.equal(compare(period('Peak', PEAK_TIMES, [6, 7, 8])), 'different'); // leaves some of it out
  assert.equal(compare(period('Peak', PEAK_TIMES.slice(0, 1))), 'different');
  assert.equal(compare(period('Peak', PEAK_TIMES.map((time) => ({ ...time, from: time.from + 60, to: time.to + 60 })))), 'different');
  assert.equal(compare(period('Peak', PEAK_TIMES.map((time) => ({ ...time, days: EVERY_DAY })))), 'different');
  assert.equal(compare(period('Peak', PEAK_TIMES.map((time) => ({ ...time, to: time.to + 1 })))), 'different');
  assert.equal(compare(period('Peak', PEAK_TIMES.slice(0, 1)), { clock: 'local' }), 'different'); // not only the clock

  assert.equal(compare(period('Peak', PEAK_TIMES), { clock: 'local' }), 'clock');
  assert.equal(compare(period('Peak', PEAK_TIMES), { times: peakOnly('local') }), 'clock');
  assert.equal(compare(period('Peak', PEAK_TIMES), { times: peakOnly('local', BRISBANE) }), 'same'); // one clock there

  assert.equal(compare([]), null); // one rate
  assert.equal(compare(period('Peak', PEAK_TIMES), { times: null }), null);
  assert.equal(compareTimes(null, file, 2025), null); // not finished
});

test('comparing three labels and times past midnight', () => {
  const night = { days: EVERY_DAY, from: 1320, to: 360 };
  const evening = { days: WEEKDAYS, from: 1020, to: 1200 };
  const file = { zone: HOBART, clock: 'local', rates: [{ name: 'Peak', times: [evening] }, { name: 'Night', times: [night] }], rest: 'Day' };
  const compare = (...periods) => compareTimes(planOf(0.2, periods.map((time, i) => ({ name: time.name ?? `Rate ${i}`, rate: i, months: null, ...time }))), file, 2025);
  assert.equal(compare(evening, night), 'same');
  assert.equal(compare(evening, { ...night, to: DAY }, { days: EVERY_DAY, from: 0, to: 360 }), 'same');
  assert.equal(compare(evening), 'different'); // all other times cover both night and day
  assert.equal(compare({ ...evening, name: 'Both' }, { ...night, name: 'Both' }), 'different'); // one rate for two labels
  assert.equal(compare(evening, { ...night, days: WEEKDAYS }), 'different');
});

test('20 years of half hourly labels are not slow', () => {
  const types = ['Off-peak', 'Peak'].map((name) => ({ name, starts: new Map() }));
  for (const { start } of usage('2005-01-01', '2024-12-30', 30)) {
    types[Number(peakOrNot(start + 600) === 'Peak')].starts.set(start, { length: 30, value: 1 });
  }
  const started = performance.now();
  assert.deepEqual(findTimes(types, HOBART), peakOnly('standard'));
  assert.ok(performance.now() - started < 3000); // far above the expected time, to suit slow machines
});
