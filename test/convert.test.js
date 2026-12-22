import test from 'node:test';
import assert from 'node:assert/strict';
import { convert } from '../site/js/convert.js';
import { parseNem12, writeNem12 } from '../site/js/nem12.js';
import { DAY, timeZone } from '../site/js/time.js';
import { at } from './nem12-data.js';
import {
  dateText, dayValues, direct, HOBART, long, noted, pad, readingsOf, refused, table, timeText, usage
} from './converter-data.js';

const CHANGES = [['2025-04-04', '2025-04-09'], ['2025-10-03', '2025-10-08']]; // back on 6 April, forward on 5 October
const hours = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
// Hourly rows of one winter day: the value at hour h is h + 1.
const july = (day, list = hours(0, 24)) => list.map((h) => `${pad(day)}/07/2025,${pad(h)}:00,${h + 1}`);
const values = (result, suffix) => Object.values(dayValues(result.nem12, suffix));

// Long rows for readings. `ends` is how the end is written: 'clock' is the real local end time, and
// 'added' the start as shown plus the length. `lastDate` keeps the old date at midnight.
function longRows(readings, { ends = null, lastDate = false, zone = HOBART } = {}) {
  const { toLocal } = timeZone(zone);
  return readings.map(({ start, minutes, import: bought, export: sold }) => {
    let label = toLocal(start);
    if (ends) label = ends === 'clock' ? toLocal(start + minutes) : label + minutes;
    const date = dateText(lastDate && label % DAY === 0 ? label - DAY : label);
    return `${date},${timeText(label)},${bought},${sold}`;
  });
}
const both = { kind: 'columns', import: 2, export: 3 };

test('long files give the same readings as NEM12, across both clock changes', () => {
  for (const [from, to] of CHANGES) {
    for (const minutes of [5, 15, 30, 60]) {
      const readings = usage(from, to, minutes);
      const expected = readingsOf(direct(readings));
      assert.equal(expected.coverage.missingMinutes, 0);
      for (const newestFirst of [false, true]) {
        for (const options of [{}, { ends: 'clock' }, { ends: 'added' }, { ends: 'clock', lastDate: true }, { ends: 'added', lastDate: true }]) {
          const rows = longRows(readings, options);
          if (newestFirst) rows.reverse();
          const result = convert(table('d,t,i,e', ...rows), long({ timeMarks: options.ends ? 'end' : 'start', energy: both }));
          const name = JSON.stringify([from, minutes, newestFirst, options]);
          assert.deepEqual(readingsOf(result.nem12), expected, name);
          assert.deepEqual(result.issues, [], name);
          assert.equal(result.summary.newestFirst, newestFirst, name);
          if (options.ends) assert.equal(result.summary.midnight, options.lastDate ? 'ending' : 'starting', name);
        }
      }
    }
  }
});

test('wide files give the same readings, except the hour that happens twice', () => {
  const zone = timeZone(HOBART);
  for (const [from, to] of CHANGES) {
    for (const minutes of [5, 15, 30, 60]) {
      const readings = usage(from, to, minutes);
      const twice = ({ start }) => zone.fromLocal(zone.toLocal(start)).length === 2;
      const expected = readingsOf(direct(readings, { unknown: twice }));
      for (const timeMarks of ['start', 'end']) {
        const days = new Map();
        for (const reading of readings) {
          const label = zone.toLocal(reading.start);
          const day = Math.floor(label / DAY);
          if (!days.has(day)) days.set(day, { import: [], export: [] });
          for (const flow of ['import', 'export']) days.get(day)[flow][(label % DAY) / minutes] = reading[flow];
        }
        const slots = Array.from({ length: DAY / minutes }, (_, i) => i);
        const heading = slots.map((i) => timeText((i + (timeMarks === 'end' ? 1 : 0)) * minutes)).join();
        const rows = [...days].flatMap(([day, flows]) => ['import', 'export'].map((flow) =>
          `${dateText(day * DAY)},${flow},${slots.map((i) => flows[flow][i] ?? '').join()}`));
        const roles = new Map([['import', 'import'], ['export', 'export']]);
        const mapping = long({
          layout: 'wide', timeColumn: null, timeMarks, wide: { firstColumn: 2, lastColumn: 1 + DAY / minutes },
          energy: { kind: 'typed', valueColumn: null, typeColumn: 1, roles }
        });
        for (const list of [rows, [...rows].reverse()]) {
          const result = convert(table(`d,type,${heading}`, ...list), mapping);
          assert.deepEqual(readingsOf(result.nem12), expected, `${from} ${minutes} ${timeMarks}`);
          assert.equal(noted(result, 'repeated-hour')?.count, from === CHANGES[0][0] ? 2 : undefined);
        }
      }
    }
  }
});

test('by hand: clocks go back, hourly starts', () => {
  // 02:00 happens at 15:00Z and 16:00Z, which are 01:00 and 02:00 at UTC+10.
  const rows = ['00:00,1', '01:00,2', '02:00,3', '02:00,4', '03:00,5', '04:00,6'].map((row) => `06/04/2025,${row}`);
  const result = convert(table('d,t,kwh', ...rows), long());
  assert.deepEqual(dayValues(result.nem12)['2025-04-05'].slice(22), ['?', 1]);
  assert.deepEqual(dayValues(result.nem12)['2025-04-06'].slice(0, 6), [2, 3, 4, 5, 6, '?']);
  const reversed = convert(table('d,t,kwh', ...rows.toReversed()), long());
  assert.equal(reversed.nem12, result.nem12);
  const one = convert(table('d,t,kwh', ...rows.filter((row) => !row.endsWith(',4'))), long());
  assert.deepEqual(dayValues(one.nem12)['2025-04-06'].slice(0, 5), [2, '?', '?', 5, 6]);
  assert.deepEqual(noted(one, 'repeated-hour'), { code: 'repeated-hour', line: 4, count: 1 });
});

test('by hand: clocks go forward, half hourly ends', () => {
  // Clocks go from 02:00 to 03:00 at 16:00Z, which is 02:00 at UTC+10. The interval before ends then.
  const day = (rows) => dayValues(convert(table('d,t,kwh', ...rows.map((row) => `05/10/2025,${row}`)),
    long({ timeMarks: 'end' })).nem12)['2025-10-05'].slice(2, 6);
  assert.deepEqual(day(['01:30,1', '03:00,2', '03:30,3', '04:00,4']), [1, 2, 3, 4]);
  assert.deepEqual(day(['01:30,1', '02:00,2', '03:00,9', '03:30,3', '04:00,4']), [1, 2, 3, 4]); // 02:00 supplies it
  assert.deepEqual(day(['01:30,1', '02:00,', '02:30,8', '03:00,2', '03:30,3', '04:00,4']), [1, 2, 3, 4]); // 02:00 is blank
});

test('readings for the hour that clocks skip are ignored and reported', () => {
  const rows = ['01:00,1', '02:00,7', '03:00,2', '04:00,3'].map((row) => `05/10/2025,${row}`);
  const result = convert(table('d,t,kwh', ...rows), long());
  assert.deepEqual(dayValues(result.nem12)['2025-10-05'].slice(0, 5), ['?', 1, 2, 3, '?']);
  assert.deepEqual(noted(result, 'skipped-hour'), { code: 'skipped-hour', line: 3, count: 1 });
  assert.equal(result.summary.rows.leftOut.skippedHour, 1);
  assert.equal(result.summary.rows.used, 3);
});

test('the repeated hour is matched for each type on its own', () => {
  const roles = new Map([['E1', 'import'], ['B1', 'export']]);
  const mapping = long({ energy: { kind: 'typed', valueColumn: 3, typeColumn: 2, roles } });
  const row = (time, type, value) => `06/04/2025,${time},${type},${value}`;
  const mixed = [row('01:00', 'E1', 1), row('01:00', 'B1', 11), row('02:00', 'E1', 2), row('02:00', 'B1', 12),
    row('02:00', 'E1', 3), row('02:00', 'B1', 13), row('03:00', 'E1', 4), row('03:00', 'B1', 14)];
  const blocks = [...mixed.filter((line) => line.includes('E1')), ...mixed.filter((line) => line.includes('B1'))];
  for (const rows of [mixed, blocks]) {
    const { nem12 } = convert(table('d,t,type,kwh', ...rows), mapping);
    assert.deepEqual(dayValues(nem12)['2025-04-06'].slice(0, 4), [1, 2, 3, 4]);
    assert.deepEqual(dayValues(nem12, 'B1')['2025-04-06'].slice(0, 4), [11, 12, 13, 14]);
  }
  const { nem12 } = convert(table('d,t,type,kwh', ...mixed.filter((line) => !line.endsWith(',13'))), mapping);
  assert.deepEqual(dayValues(nem12)['2025-04-06'].slice(0, 4), [1, 2, 3, 4]);
  assert.deepEqual(dayValues(nem12, 'B1')['2025-04-06'].slice(0, 4), [11, '?', '?', 14]);
});

test('standard time, fixed offsets and times with their own offset', () => {
  const rows = ['05/10/2025,01:00,1', '05/10/2025,02:00,2', '05/10/2025,03:00,3'];
  const read = (clock, list = rows, more = {}) => convert(table('d,t,kwh', ...list), long({ clock, ...more })).preview.map(({ start }) => start);
  const from = (iso) => [0, 60, 120].map((minutes) => at(iso) + minutes);
  assert.deepEqual(read({ type: 'standard', zone: HOBART }), from('2025-10-04T15:00Z'));
  assert.deepEqual(read({ type: 'fixed', zone: null, offsetMinutes: 0 }), from('2025-10-05T01:00Z'));
  assert.deepEqual(read({ type: 'fixed', zone: null, offsetMinutes: -300 }), from('2025-10-05T06:00Z'));
  const own = ['2025-10-05T01:00:00+10:00,1', '2025-10-05T03:00:00+11:00,2', '2025-10-05T04:00:00+1100,3'];
  const utc = ['2025-10-04T15:00Z,1', '2025-10-04 16:00Z,2', '2025-10-04 17:00:00 utc,3'];
  const joined = { dateOrder: 'ymd', timeColumn: null, energy: { kind: 'columns', import: 1, export: null } };
  assert.deepEqual(read({ type: 'local', zone: HOBART }, own, joined), from('2025-10-04T15:00Z'));
  assert.deepEqual(read({ type: 'local', zone: HOBART }, utc, joined), from('2025-10-04T15:00Z'));
  assert.deepEqual(read({ type: 'local', zone: HOBART }, own, { ...joined, timeMarks: 'end' }), from('2025-10-04T14:00Z'));
  assert.equal(refused(() => read({ type: 'local', zone: HOBART }, ['05/10/2025,00:00-02:30,1']), 'bad-row').reason, 'time');
  assert.deepEqual(refused(() => read({ type: 'fixed', zone: null, offsetMinutes: null }), 'mapping-incomplete'), { field: 'clock' });
});

test('hourly readings in Adelaide use the +0930 clock, half hourly ones UTC+10', () => {
  const zone = 'Australia/Adelaide';
  const clock = { type: 'local', zone, offsetMinutes: 0 };
  for (const [from, to] of CHANGES) {
    for (const [minutes, offset] of [[60, 570], [30, 600], [5, 600]]) {
      const readings = usage(from, to, minutes, zone);
      const { nem12, summary } = convert(table('d,t,i,e', ...longRows(readings, { zone })), long({ clock, energy: both }));
      assert.equal(summary.offsetMinutes, offset);
      assert.equal(parseNem12(nem12).offsetMinutes, offset);
      assert.match(nem12, offset === 570 ? /^100,NEM12,\d{12},HBSIM\+0930,/ : /^100,NEM12,\d{12},HBSIM\+1000,/);
      assert.deepEqual(readingsOf(nem12), readingsOf(direct(readings, { offset })));
    }
  }
});

test('readings that do not start on whole intervals are refused', () => {
  const details = refused(() => convert(table('d,t,kwh', ...july(1), '02/07/2025,00:07,1', '02/07/2025,01:07,1'), long()), 'misaligned');
  assert.deepEqual(details, { line: 26, count: 2, minutes: 60 });
});

test('ways to write the end of a day', () => {
  const rest = july(1, hours(1, 24)).map((row) => row.replace(/,(\d+)$/, (_, h) => `,${h - 1}`));
  const expected = hours(1, 25);
  for (const last of ['01/07/2025,23:59', '01/07/2025,24:00', '01/07/2025,23:59:59', '02/07/2025,00:00', '01/07/2025,00:00', '02/07/2025,12:00:00 AM']) {
    const { nem12 } = convert(table('d,t,kwh', ...rest, `${last},24`), long({ timeMarks: 'end' }));
    assert.deepEqual(dayValues(nem12), { '2025-07-01': expected }, last);
  }
  // What the user says is used, whatever the order of the rows suggests.
  const sorted = ['01/07/2025,00:00,24', ...rest];
  assert.deepEqual(dayValues(convert(table('d,t,kwh', ...sorted), long({ timeMarks: 'end', midnight: 'ending' })).nem12), { '2025-07-01': expected });
  assert.equal(convert(table('d,t,kwh', ...sorted), long({ timeMarks: 'end' })).summary.midnight, 'starting');
});

test('ends in :59 seconds are rounded up, other seconds are refused', () => {
  const rows = ['12:29:59 AM', '12:59:59 AM', '1:29:59 am', '12:29:59 PM'].map((time, i) => `1-Jul-25,${time},${i + 1}`);
  const { preview } = convert(table('d,t,kwh', ...rows), long({ timeMarks: 'end' }));
  assert.deepEqual(preview.map(({ start }) => (start - at('2025-06-30T14:00Z')) / 30), [0, 1, 2, 24]);
  refused(() => convert(table('d,t,kwh', '1/07/2025,00:29:58,1'), long()), 'bad-row');
});

test('gaps do not change the interval length', () => {
  const rows = (day, list) => list.map((slot) => `${pad(day)}/07/2025,${timeText(slot * 30)},${slot + 1}`);
  const all = hours(0, 48);
  // Day 2 has only whole hours, day 3 a single row, day 4 every third row.
  const result = convert(table('d,t,kwh', ...rows(1, all), ...rows(2, [0, 2, 4, 6]), ...rows(3, [7]),
    ...rows(4, all.filter((slot) => slot % 3 === 0)), ...rows(5, all)), long());
  const { nem12, summary } = result;
  assert.deepEqual(summary.lengths, [30]);
  const [, second, third, fourth] = Object.values(dayValues(nem12));
  assert.ok(second.every((value) => value === '?')); // they could be hourly readings
  assert.equal(noted(result, 'length-changed').count, 4);
  assert.equal(third.filter((value) => value !== '?').length, 1);
  assert.equal(third[7], 8);
  assert.equal(fourth.filter((value) => value !== '?').length, 16);
});

test('a change of interval length starts a new 200 record', () => {
  const before = usage('2025-07-01', '2025-07-04', 30);
  const after = usage('2025-07-04', '2025-07-07', 5);
  for (const zone of [HOBART, 'Australia/Perth']) {
    for (const options of [{}, { ends: 'clock' }]) {
      const result = convert(table('d,t,i,e', ...longRows([...before, ...after], options)),
        long({ energy: both, timeMarks: options.ends ? 'end' : 'start', clock: { type: 'local', zone } }));
      assert.deepEqual(result.summary.lengths, [5, 30]);
      assert.deepEqual(result.issues, []);
      const total = [...before, ...after].reduce((sum, reading) => sum + reading.import, 0);
      assert.ok(Math.abs(result.summary.import - total) < 1e-9);
      if (zone === HOBART) {
        assert.equal(result.nem12.match(/^200,/gm).length, 4);
        assert.deepEqual(readingsOf(result.nem12), readingsOf(direct([...before, ...after])));
      } else {
        // The change is at 02:00 on the output clock, so that day is added up to 30 minutes.
        assert.equal(readingsOf(result.nem12).coverage.missingMinutes, 0);
        assert.deepEqual([...parseNem12(result.nem12).channels[0].days.values()].map(({ minutes }) => minutes), [30, 30, 30, 30, 5, 5, 5]);
      }
    }
  }
});

test('an interval added up from shorter ones is unknown if one of them is', () => {
  const readings = [...usage('2025-07-01', '2025-07-04', 30), ...usage('2025-07-04', '2025-07-07', 5)];
  const rows = longRows(readings, { zone: HOBART }).filter((row) => !row.startsWith('04/07/2025,00:10'));
  // On this clock the output day starts two hours after the file's day.
  const clock = { type: 'fixed', zone: null, offsetMinutes: 480 };
  const { nem12 } = convert(table('d,t,i,e', ...rows), long({ energy: both, clock }));
  const mixed = dayValues(nem12)['2025-07-04'];
  assert.equal(mixed.length, 48);
  assert.deepEqual(mixed.flatMap((value, i) => (value === '?' ? [i] : [])), [4]);
});

test('when the length changes during a day, readings of the longer kind are unknown that day', () => {
  const before = usage('2025-07-01', '2025-07-03T12:00Z', 30);
  const after = usage('2025-07-03T12:00Z', '2025-07-06', 5);
  for (const options of [{}, { ends: 'clock' }]) {
    const result = convert(table('d,t,i,e', ...longRows([...before, ...after], options)),
      long({ energy: both, timeMarks: options.ends ? 'end' : 'start' }));
    assert.equal(noted(result, 'length-changed').count, 24);
    const day = Object.values(dayValues(result.nem12))[2];
    assert.equal(day.length, 288);
    assert.ok(day.slice(0, 144).every((value) => value === '?'));
    assert.ok(day.slice(144).every((value) => value !== '?'));
  }
});

test('interval lengths that are not allowed are refused', () => {
  const every = (minutes, count) => Array.from({ length: count }, (_, i) => `01/07/2025,${timeText(i * minutes)},1`);
  assert.deepEqual(refused(() => convert(table('d,t,kwh', ...every(10, 144)), long()), 'interval-length'), { line: 2, minutes: 10 });
  assert.equal(refused(() => convert(table('d,t,kwh', '01/07/2025,00:00,1', '02/07/2025,00:00,1'), long()), 'interval-length').minutes, null);
});

test('missing readings stay unknown, and days without rows are left out', () => {
  const rows = [...july(1), ...july(2).map((row) => row.replace(/\d+$/, '')), ...july(4, hours(2, 24))];
  const { nem12, summary } = convert(table('d,t,kwh', ...rows), long());
  const days = dayValues(nem12);
  assert.deepEqual(Object.keys(days), ['2025-07-01', '2025-07-02', '2025-07-04']);
  assert.ok(days['2025-07-02'].every((value) => value === '?'));
  assert.deepEqual(days['2025-07-04'].slice(0, 3), ['?', '?', 3]);
  assert.match(nem12, /^300,20250702,(0,){24}N,/m);
  assert.equal(summary.import, 300 + 297);
});

const typed = (roles) => long({ energy: { kind: 'typed', valueColumn: 3, typeColumn: 2, roles: new Map(Object.entries(roles)) } });

test('an interval without a row for one flow is unknown in that flow, not zero', () => {
  const rows = july(1).flatMap((row, h) => {
    const [date, time] = row.split(',');
    return [`${date},${time},in,1`, ...(h === 5 ? [] : [`${date},${time},out,2`])];
  });
  const result = convert(table('d,t,type,kwh', ...rows, '02/07/2025,00:00,in,1'), typed({ in: 'import', out: 'export' }));
  const sold = dayValues(result.nem12, 'B1');
  assert.deepEqual(sold['2025-07-01'].slice(4, 7), [2, '?', 2]);
  assert.ok(sold['2025-07-02'].every((value) => value === '?')); // the file has rows for the day
  assert.equal(values(result)[0].includes('?'), false);
  const preview = convert(table('d,t,type,kwh', ...rows.slice(10)), typed({ in: 'import', out: 'export' })).preview;
  assert.deepEqual(preview[0], { start: at('2025-06-30T19:00Z'), minutes: 60, import: 1, export: NaN });
});

test('types that take turns make a flow together; types side by side are all needed', () => {
  const rows = july(1).flatMap((row, h) => {
    const [date, time] = row.split(',');
    // Peak for three hours, one of them shared with off-peak as the tariff changes within it.
    return [...(h >= 7 && h < 10 ? [`${date},${time},peak,1`] : []), ...(h < 7 || h >= 9 ? [`${date},${time},off,2`] : []),
      ...(h === 4 ? [] : [`${date},${time},second,4`])];
  });
  const turns = convert(table('d,t,type,kwh', ...rows), typed({ peak: 'import', off: 'import', second: 'ignore' }));
  assert.deepEqual(values(turns)[0], hours(0, 24).map((h) => (h === 9 ? 3 : h === 7 || h === 8 ? 1 : 2)));
  assert.deepEqual(turns.issues, []);
  assert.equal(turns.summary.rows.leftOut.ignore, 23);
  const all = convert(table('d,t,type,kwh', ...rows), typed({ peak: 'import', off: 'import', second: 'import' }));
  assert.deepEqual(values(all)[0].slice(3, 10), [6, '?', 6, 6, 5, 5, 7]);
  assert.equal(noted(all, 'type-missing').count, 1);
});

test('a type that replaces another is not missing before or after', () => {
  const rows = [...july(1).map((row) => row.replace(/\d+$/, '2,old')), ...july(2).map((row) => row.replace(/\d+$/, '2,new'))];
  const mapping = long({ energy: { kind: 'typed', valueColumn: 2, typeColumn: 3, roles: new Map([['old', 'import'], ['new', 'import']]) } });
  const result = convert(table('d,t,kwh,type', ...rows), mapping);
  assert.equal(result.summary.import, 96);
  assert.deepEqual(result.issues, []);
});

test('types with different interval lengths cannot share a flow', () => {
  const rows = hours(0, 48).flatMap((i) => [`01/07/2025,${timeText(i * 30)},a,1`, ...(i % 2 ? [] : [`01/07/2025,${timeText(i * 30)},b,1`])]);
  const run = (roles) => convert(table('d,t,type,kwh', ...rows), typed(roles));
  assert.deepEqual(refused(() => run({ a: 'import', b: 'import' }), 'type-lengths'), { line: 3, type: 'b', minutes: 60, others: 30 });
  assert.equal(run({ a: 'import', b: 'separate' }).summary.rows.leftOut.separate, 24);
  assert.deepEqual(run({ a: 'import', b: 'export' }).summary.lengths, [30, 60]);
});

test('types without a role are all named, and odd names are safe', () => {
  const rows = ['__proto__', 'constructor', 'toString'].map((type, i) => `01/07/2025,0${i}:00,${type},1`);
  assert.deepEqual(refused(() => convert(table('d,t,type,kwh', ...rows), typed({})), 'types-unassigned'),
    { types: ['__proto__', 'constructor', 'toString'] });
  const roles = new Map([['__proto__', 'import'], ['constructor', 'import'], ['toString', null]]);
  const mapping = { ...typed({}), energy: { kind: 'typed', valueColumn: 3, typeColumn: 2, roles } };
  assert.deepEqual(refused(() => convert(table('d,t,type,kwh', ...rows), mapping), 'types-unassigned').types, ['toString']);
  roles.set('toString', 'ignore');
  assert.equal(convert(table('d,t,type,kwh', ...rows), mapping).summary.import, 2);
});

test('repeated rows are dropped if the same, and refused if not', () => {
  const same = convert(table('d,t,kwh', ...july(1), ...july(1, [3, 4])), long());
  assert.equal(same.summary.import, 300);
  assert.deepEqual(noted(same, 'duplicate'), { code: 'duplicate', line: 26, count: 2 });
  assert.deepEqual([same.summary.rows.used, same.summary.rows.leftOut.duplicate], [24, 2]);
  assert.deepEqual(refused(() => convert(table('d,t,kwh', ...july(1), '01/07/2025,03:00,9', '01/07/2025,04:00,9'), long()), 'duplicate-differs'),
    { line: 5, otherLine: 26, count: 2 });
});

test('in a wide file the hour that happens twice is unknown even if the day is there twice', () => {
  const row = `06/04/2025,${hours(1, 25).join()}`;
  const mapping = long({
    layout: 'wide', timeColumn: null, wide: { firstColumn: 1, lastColumn: 24 },
    energy: { kind: 'typed', valueColumn: null, typeColumn: null, roles: new Map([['', 'import']]) }
  });
  const result = convert(table(`date,${hours(0, 24).map((h) => `${h}:00`).join()}`, row, row), mapping);
  assert.deepEqual(dayValues(result.nem12)['2025-04-06'].slice(0, 5), [2, '?', '?', 4, 5]);
});

test('several columns for one flow are added, and a blank in one that is needed is unknown', () => {
  const run = (rows) => convert(table('d,t,a,b', ...rows.map((row, h) => `01/07/2025,${pad(h)}:00,${row}`)),
    long({ energy: { kind: 'columns', import: [2, 3], export: [] } }));
  const together = run(['1,2', '3,', '4,5', ',', '6,7', '8,', '1,1', '1,1']);
  assert.deepEqual(values(together)[0].slice(0, 8), [3, '?', 9, '?', 13, '?', 2, 2]);
  assert.deepEqual(noted(together, 'type-missing'), { code: 'type-missing', line: 3, count: 2 });
  assert.equal(together.summary.export, null);
  // Peak and off-peak, with both in the hour of the change.
  const turns = run(['1,', '2,', '3,4', ',5', ',', ',6', '7,']);
  assert.deepEqual(values(turns)[0].slice(0, 7), [1, 2, 7, 5, '?', 6, 7]);
  assert.deepEqual(turns.issues, []);
  assert.deepEqual(values(run(['1,', '2,', '3,']))[0].slice(0, 3), [1, 2, 3]); // a column that is never used
  // A day with every column blank is still written.
  const blank = convert(table('d,t,a,b', ...july(1).map((row) => `${row},1`), ...july(2).map((row) => row.replace(/\d+$/, ','))),
    long({ energy: { kind: 'columns', import: [2, 3], export: [] } }));
  assert.ok(dayValues(blank.nem12)['2025-07-02'].every((value) => value === '?'));
});

test('several columns across both clock changes', () => {
  for (const [from, to] of CHANGES) {
    const readings = usage(from, to, 30).map((reading, i) => ({ ...reading, import: i / 8 }));
    const rows = longRows(readings).map((row, i) => (i % 3 ? `${row},` : row.replace(/,([^,]*),([^,]*)$/, ',,$2,$1')));
    const result = convert(table('d,t,peak,e,off', ...rows), long({ energy: { kind: 'columns', import: [2, 4], export: [3] } }));
    assert.deepEqual(readingsOf(result.nem12), readingsOf(direct(readings)));
  }
});

test('yes and no answer a question about estimates, and only that', () => {
  const run = (heading, ...answers) => {
    const rows = answers.map((answer, h) => `01/07/2025,0${h}:00,1,${answer}`);
    const { nem12 } = convert(table(`d,t,kwh,${heading}`, ...rows), long({ qualityColumn: 3 }));
    return [...parseNem12(nem12).channels[0].days.values()][0].quality.slice(0, answers.length);
  };
  assert.equal(run('ESTIMATED?', 'Yes', 'NO', 'y', 'n', ''), 'EAEAA');
  assert.equal(run('Estimated or actual', 'E', 'A', 'N'), 'EAN');
  assert.equal(run('Quality', 'N', 'N'), 'NN');
});

test('a signed column is split into import and export', () => {
  const rows = ['01/07/2025,00:00,1.5', '01/07/2025,01:00,-2.25', '01/07/2025,02:00,', '01/07/2025,03:00,0'];
  const run = (positive) => convert(table('d,t,net', ...rows), long({ energy: { kind: 'signed', column: 2, positive } }));
  assert.deepEqual(values(run('import'))[0].slice(0, 4), [1.5, 0, '?', 0]);
  assert.deepEqual(values(run('import'), 'B1')[0].slice(0, 4), [0, 2.25, '?', 0]);
  assert.deepEqual(values(run('export'))[0].slice(0, 4), [0, 2.25, '?', 0]);
  assert.deepEqual(values(run('export'), 'B1')[0].slice(0, 4), [1.5, 0, '?', 0]);
});

test('a wide file can be signed', () => {
  const file = table(`date,${hours(0, 24).map((h) => `${h}:00`).join()}`, `01/07/2025,${hours(0, 24).map((h) => (h % 2 ? -h : h)).join()}`);
  const result = convert(file, long({
    layout: 'wide', timeColumn: null, wide: { firstColumn: 1, lastColumn: 24 }, energy: { kind: 'signed', column: null, positive: 'import' }
  }));
  assert.deepEqual(values(result)[0].slice(0, 5), [0, 0, 2, 0, 4]);
  assert.deepEqual(values(result, 'B1')[0].slice(0, 5), [0, 1, 0, 3, 0]);
});

test('Wh and kW are turned into kWh', () => {
  const rows = ['01/07/2025,00:00,1500', '01/07/2025,00:30,250'];
  const run = (unit) => values(convert(table('d,t,v', ...rows), long({ unit })))[0].slice(0, 2);
  assert.deepEqual(run('Wh'), [1.5, 0.25]);
  assert.deepEqual(run('kW'), [750, 125]);
  const hourly = convert(table('d,t,kW', ...july(1)), long({ unit: 'kW' }));
  assert.equal(hourly.summary.import, 300);
  const short = convert(table('d,t,kW', '01/07/2025,00:00,3', '01/07/2025,00:05,6'), long({ unit: 'kW' }));
  assert.deepEqual(values(short)[0].slice(0, 2), [0.25, 0.5]);
});

test('values are written in full', () => {
  const numbers = ['0.1234567890123', '1e-7', '.5', '+2.', '0.30000000000000004', '-0'];
  const { nem12 } = convert(table('d,t,kwh', ...numbers.map((value, h) => `01/07/2025,0${h}:00,${value}`)), long());
  assert.match(nem12, /^300,20250701,0\.1234567890123,0\.0000001,0\.5,2,0\.30000000000000004,0,/m);
  const comma = convert(table('d;t;kwh', '01/07/2025;00:00;0,125', '01/07/2025;01:00;3'), long({ decimal: ',' }));
  assert.deepEqual(values(comma)[0].slice(0, 2), [0.125, 3]);
});

test('thousands are separated by the mark that is not the decimal mark', () => {
  const read = (decimal, ...numbers) => values(convert(table('d;t;kwh', ...numbers.map((value, h) => `01/07/2025;0${h}:00;${value}`)), long({ decimal })))[0].slice(0, numbers.length);
  assert.deepEqual(read('.', '1,234', '1,234.5', '-0', '999', '1.234'), [1234, 1234.5, 0, 999, 1.234]);
  assert.deepEqual(read('.', '3,456.', '+1,000'), [3456, 1000]);
  assert.deepEqual(read(',', '1.234', '1.234,5', '999', '1,234', '0,123'), [1234, 1234.5, 999, 1.234, 0.123]);
  const refuses = (decimal, value) => assert.equal(refused(() => read(decimal, value), 'bad-row').value, value);
  for (const value of ['12,34,5', '1,23', '1234,567', '0,123', '1,234,56', '1,2345', ',123', '1.234,5', '1,234.5.6', '1,234e2']) refuses('.', value);
  for (const value of ['12.34.5', '1.23', '1234.567', '0.123', '1,234.5', '1,2,3', '1,234,567']) refuses(',', value);
  // The signs of signed columns and of negative exports are kept as before.
  const signed = convert(table('d,t,kwh', '01/07/2025,00:00,"-1,234"', '01/07/2025,01:00,"+2,000"'), long({ unit: 'Wh', energy: { kind: 'signed', column: 2, positive: 'import' } }));
  assert.deepEqual([signed.summary.import, signed.summary.export], [2, 1.234]);
});

test('rows with more values than there are columns are reported, unless they are a column without a name', () => {
  const extra = (lines, overrides) => {
    const issue = noted(convert(table(...lines), long(overrides)), 'extra-cells');
    return issue && [issue.count, issue.line];
  };
  const rows = (...values) => values.map((value, h) => `01/07/2025,0${h}:00,${value}`);
  assert.deepEqual(extra(['d,t,wh', ...rows('250', '1,234', '300', '2,345')]), [2, 3]);
  assert.deepEqual(extra(['d,t,wh,,', ...rows('250,,', '1,234,,', '300,,')]), [1, 3]); // columns without a name
  // Not empty cells, a column without a name, or rows that are not readings.
  assert.equal(extra(['d,t,wh', ...rows('250', '300,', '350,,,')]), undefined);
  assert.equal(extra(['d,t,wh', ...rows('250,A', '300,A', '350,B')]), undefined);
  assert.equal(extra(['d,t,wh', ...rows('250', '300'), ',,,,a note', 'Total,,1,234']), undefined);
  assert.deepEqual(extra(['d,t,wh', ...rows('250,A', '1,234,A', '350,B')]), [1, 3]);
  // Unquoted decimal commas split every row.
  assert.deepEqual(extra(['d,t,kwh', ...rows('0,5', '1,25', '0,0')]), [3, 2]);
  assert.deepEqual(extra(['d,t,in,out', ...rows('0,5,1,2', '1,2,0,3')]), [2, 2]);
  assert.equal(extra(['d,t,kwh', ...rows('5,1.5', '1,2.5')]), undefined);
  // Without a heading row, the usual width counts. A last column that is often empty is still a column.
  const bare = { headerRow: null };
  assert.deepEqual(extra(rows('250', '1,234', '300'), bare), [1, 2]);
  assert.equal(extra(rows('250,', '300,', '350,4', '400,'), bare), undefined);
  // Only the types in use.
  const typed = { energy: { kind: 'typed', valueColumn: 3, typeColumn: 2, roles: new Map([['E1', 'import'], ['X', 'ignore']]) } };
  assert.equal(extra(['d,t,type,wh', ...rows('E1,250', 'E1,300', 'X,1,234')], typed), undefined);
  assert.deepEqual(extra(['d,t,type,wh', ...rows('E1,250', 'E1,1,300', 'X,1')], typed), [1, 3]);
  // One row for each day.
  const day = (date, first) => [date, first, ...new Array(23).fill('250')].join();
  const wide = (...firsts) => extra([['d', ...Array.from({ length: 24 }, (_, h) => `${h}:00`)].join(), ...firsts.map((first, i) => day(`0${i + 1}/07/2025`, first))], {
    layout: 'wide', timeColumn: null, wide: { firstColumn: 1, lastColumn: 24 }, energy: { kind: 'typed', valueColumn: null, typeColumn: null, roles: new Map([['', 'import']]) }
  });
  assert.deepEqual(wide('250', '1,234', '250'), [1, 3]);
  assert.equal(wide('250', '300'), undefined);
});

test('quality is kept as a letter, and the least certain is kept in a sum', () => {
  const rows = ['A', 'estimated', 'Substituted', 'Final', 'Missing', 'n', '', 'odd', 'Actual read'].map((text, h) => `01/07/2025,0${h}:00,1,${text}`);
  const result = convert(table('d,t,kwh,q', ...rows), long({ qualityColumn: 3 }));
  const [record] = parseNem12(result.nem12).channels[0].days.values();
  assert.equal(record.quality.slice(0, 10), 'AESFNNAAAN');
  assert.deepEqual(noted(result, 'quality-unrecognised'), { code: 'quality-unrecognised', line: 9, count: 1, value: 'odd' });
  const pair = ['01/07/2025,00:00,a,1,F', '01/07/2025,00:00,b,1,S', '01/07/2025,01:00,a,1,A', '01/07/2025,01:00,b,1,E'];
  const sum = convert(table('d,t,type,kwh,q', ...pair), { ...typed({ a: 'import', b: 'import' }), qualityColumn: 4 });
  assert.equal([...parseNem12(sum.nem12).channels[0].days.values()][0].quality.slice(0, 2), 'SE');
});

test('bad rows are named by their line, also after quoted line breaks', () => {
  const bad = (row, mapping = long()) => refused(() => convert(table('"d', 'e",t,kwh', '01/07/2025,00:00,1', '', row, row), mapping), 'bad-row');
  assert.deepEqual(bad('31/06/2025,01:00,1'), { line: 5, count: 2, reason: 'date', value: '31/06/2025', column: 1 });
  assert.deepEqual(bad('01/07/2025,25:00,1'), { line: 5, count: 2, reason: 'time', value: '25:00', column: 2 });
  assert.deepEqual(bad('01/07/2025,01:00,0x10'), { line: 5, count: 2, reason: 'value', value: '0x10', column: 3 });
  assert.deepEqual(bad('01/07/2025,01:00,-1'), { line: 5, count: 2, reason: 'negative-value', value: '-1', column: 3 });
  assert.equal(bad('01/07/2025 05:00,01:00,1').reason, 'date');
  assert.deepEqual(bad('01/07/2025,01:00,20250701').reason, 'too-large');
  assert.equal(bad('Sum,,24').reason, 'date'); // it could be a damaged reading
});

test('notes and repeated headings between readings are left out', () => {
  const rows = [...july(1), 'd,t,kwh', ...july(2), 'End of report', 'Printed,today,by us'];
  const { summary } = convert(table('Usage report', 'd,t,kwh', ...rows), long({ headerRow: 1 }));
  assert.deepEqual(summary.rows, { total: 51, used: 48, leftOut: { separate: 0, ignore: 0, notReadings: 3, totals: 0, duplicate: 0, skippedHour: 0 } });
  refused(() => convert(table('d,t,kwh', 'a,b,c'), long()), 'no-rows');
});

test('rows labelled as a total are left out, but not a damaged reading of a total', () => {
  const footers = ['Total,,300', 'Grand total,,300', ',Subtotal,300'];
  const { summary } = convert(table('d,t,kwh', ...july(1), ...footers), long());
  assert.deepEqual([summary.import, summary.rows.leftOut.totals], [300, 3]);
  const mapping = long({ energy: { kind: 'typed', valueColumn: 2, typeColumn: 3, roles: new Map([['Total usage', 'import']]) } });
  refused(() => convert(table('d,t,kwh,type', '01/07/2025,00:00,1,Total usage', '0107/2025,01:00,1,Total usage'), mapping), 'bad-row');
});

test('blank markers are unknown readings', () => {
  const markers = ['N/A', 'na', 'NULL', 'NaN', '-', '--', '–'];
  const result = convert(table('d,t,kwh,q', '01/07/2025,00:00,1,-', ...markers.map((text, h) => `01/07/2025,${pad(h + 1)}:00,${text},N/A`)), long({ qualityColumn: 3 }));
  assert.deepEqual(values(result)[0].slice(0, 8), [1, ...markers.map(() => '?')]);
  assert.deepEqual(result.issues, []);
});

test('an export column that is only negative loses its sign', () => {
  const run = (sold) => convert(table('d,t,i,e', ...sold.map((value, h) => `01/07/2025,0${h}:00,1,${value}`)), long({ energy: both }));
  const result = run(['0', '-0.5', '', '-2']);
  assert.deepEqual(values(result, 'B1')[0].slice(0, 4), [0, 0.5, '?', 2]);
  assert.deepEqual(noted(result, 'negative-export'), { code: 'negative-export', line: 3, count: 2, column: 4 });
  assert.equal(refused(() => run(['0.1', '-0.5']), 'bad-row').reason, 'negative-value');
});

test('times without a colon, and ranges', () => {
  const starts = (rows, more) => convert(table('d,t,kwh', ...rows), long(more)).preview.map(({ start }) => start - at('2025-06-30T14:00Z'));
  assert.deepEqual(starts(['01/07/2025,0000,1', '01/07/2025,0030,1', '01/07/2025,2330,1']), [0, 30, 1410]);
  for (const dash of ['-', ' - ', ' to ']) {
    const rows = ['00:00_00:30', '00:30_01:00', '23:30_00:00'].map((text) => `01/07/2025,${text.replace('_', dash)},1`);
    for (const timeMarks of ['start', 'end']) assert.deepEqual(starts(rows, { timeMarks }), [0, 30, 1410], dash + timeMarks);
    const joined = { timeColumn: null, energy: { kind: 'columns', import: 1, export: [] } };
    assert.deepEqual(starts(rows.map((row) => row.replace(',', ' ')), joined), [0, 30, 1410]);
  }
  assert.deepEqual(starts(['2025-07-01,00:00:00-05:00,1', '2025-07-01,00:30:00-05:00,1'], { dateOrder: 'ymd' }), [900, 930]); // an offset
});

test('headings alone, and daily totals, have their own codes', () => {
  refused(() => convert(table('d,t,kwh'), long({ dateColumn: null })), 'no-rows');
  const daily = long({ timeColumn: null, energy: { kind: 'columns', import: 1, export: [] } });
  assert.deepEqual(refused(() => convert(table('d,kwh', '01/07/2025,9', '02/07/2025,8'), daily), 'no-times'), { line: 2 });
});

test('a regular group that is missing for days makes the flow unknown', () => {
  const rows = hours(1, 21).flatMap((day) => hours(0, 24).flatMap((h) => [
    ...(day >= 8 && day < 12 ? [] : [`${pad(day)}/07/2025,${pad(h)}:00,General,1`]),
    `${pad(day)}/07/2025,${pad(h)}:00,Hot water,0.1`, ...(h === 3 ? [`${pad(day)}/07/2025,${pad(h)}:00,Heater,2`] : [])]));
  const mapping = long({ energy: { kind: 'typed', valueColumn: 3, typeColumn: 2, roles: new Map(['General', 'Hot water', 'Heater'].map((type) => [type, 'import'])) } });
  const result = convert(table('d,t,type,kwh', ...rows), mapping);
  const days = values(result);
  assert.ok(days.slice(7, 11).flat().every((value) => value === '?'));
  assert.deepEqual([days[6][2], days[6][3], days[11][2]], [1.1, 3.1, 1.1]);
  assert.equal(noted(result, 'type-missing').count, 96);
  assert.deepEqual(noted(result, 'partial-types'), { code: 'partial-types', line: 2, count: 20 * 23, types: ['Heater'] });
});

test('a type that starts later than another is reported by name', () => {
  const rows = [1, 2, 3].flatMap((day) => july(day).map((row) => row.replace(/\d+$/, '2')).flatMap((row) => [`${row},a`, ...(day > 1 ? [`${row},b`] : [])]));
  const mapping = long({ energy: { kind: 'typed', valueColumn: 2, typeColumn: 3, roles: new Map([['a', 'import'], ['b', 'import']]) } });
  const result = convert(table('d,t,kwh,type', ...rows), mapping);
  assert.equal(result.summary.import, 48 * 5);
  assert.deepEqual(result.issues.map(({ code, count, types }) => [code, count, types]), [['partial-types', 24, ['b']]]);
});

test('a blank in the first or last row of one of several columns is unknown', () => {
  const run = (...rows) => values(convert(table('d,t,peak,off', ...rows.map((row, h) => `01/07/2025,${pad(h)}:00,${row}`)),
    long({ energy: { kind: 'columns', import: [2, 3], export: [] } })))[0].slice(0, rows.length);
  assert.deepEqual(run('0,0.3', '0,0.3', '0,'), [0.3, 0.3, '?']);
  assert.deepEqual(run(',0.3', '0,0.3', '0,0.3'), ['?', 0.3, 0.3]);
});

test('a short last day of hourly rows after half hourly days is unknown', () => {
  const day = (d) => hours(0, 48).map((slot) => `${pad(d)}/07/2025,${timeText(slot * 30)},2`);
  for (const [unit, total] of [['kWh', 192], ['kW', 96]]) {
    const result = convert(table('d,t,v', ...day(1), ...day(2), ...july(3, hours(0, 9))), long({ unit }));
    assert.equal(result.summary.import, total);
    assert.deepEqual(noted(result, 'length-changed'), { code: 'length-changed', line: 98, count: 9 });
  }
});

test('a longer reading that runs past midnight is unknown on a day of shorter ones', () => {
  // From 23:30 readings are hourly, on the half hour.
  const rows = [...hours(0, 47).map((slot) => `01/07/2025,${timeText(slot * 30)},1`), '01/07/2025,23:30,9',
    ...hours(0, 24).map((h) => `02/07/2025,${pad(h)}:30,2`)];
  const clock = { type: 'fixed', zone: null, offsetMinutes: 570 };
  const result = convert(table('d,t,kwh', ...rows), long({ clock }));
  assert.equal(noted(result, 'length-changed').line, 49);
  assert.equal(result.summary.import, 47 + 48);
});

test('too many types in use are refused', () => {
  const types = hours(0, 101).map((i) => `T${i}`);
  const mapping = long({ energy: { kind: 'typed', valueColumn: 3, typeColumn: 2, roles: new Map(types.map((type) => [type, 'import'])) } });
  assert.deepEqual(refused(() => convert(table('d,t,type,kwh', ...types.map((type) => `01/07/2025,00:00,${type},1`)), mapping), 'too-many-types'),
    { count: 101, limit: 100 });
});

test('an incomplete mapping says what is missing', () => {
  const file = table('d,t,kwh', ...july(1));
  const field = (overrides) => refused(() => convert(file, long(overrides)), 'mapping-incomplete').field;
  assert.equal(field({ dateColumn: null }), 'dateColumn');
  assert.equal(field({ energy: { kind: 'columns', import: null, export: null } }), 'energy');
  assert.equal(field({ layout: 'wide', energy: { kind: 'signed', column: null, positive: 'import' } }), 'wide');
  assert.deepEqual(refused(() => convert(file, long({
    layout: 'wide', wide: { firstColumn: 2, lastColumn: 2 }, energy: { kind: 'signed', column: null, positive: 'import' }
  })), 'bad-heading'), { line: 1, column: 3, value: 'kwh' });
});

test('files of more than 20 years are refused', () => {
  refused(() => convert(table('d,t,kwh', ...july(1), '01/07/2046,00:00,1'), long()), 'too-long');
});

test('summary and preview', () => {
  const { summary, preview } = convert(table('d,t,kwh', ...july(1), ...july(2)), long());
  const start = at('2025-06-30T14:00Z');
  assert.deepEqual(summary, {
    start, end: start + 2 * DAY, offsetMinutes: 600, lengths: [60], import: 600, export: null,
    rows: { total: 48, used: 48, leftOut: { separate: 0, ignore: 0, notReadings: 0, totals: 0, duplicate: 0, skippedHour: 0 } }, newestFirst: false, midnight: null
  });
  assert.equal(preview.length, 8);
  assert.deepEqual(preview[1], { start: start + 60, minutes: 60, import: 2, export: null });
});

test('a converted file that is downloaded and loaded again gives identical readings', () => {
  const readings = usage('2025-04-04', '2025-04-09', 30).map((reading, i) => ({ ...reading, import: reading.import / 3, export: i % 7 ? reading.export / 7 : '' }));
  const { nem12 } = convert(table('d,t,i,e', ...longRows(readings)), long({ energy: both }));
  const bytes = new TextEncoder().encode(nem12);
  const again = parseNem12(new TextDecoder().decode(bytes));
  assert.deepEqual(readingsOf(nem12).readings.import.length, readings.filter(({ export: sold }) => sold !== '').length);
  assert.equal(writeNem12(again), nem12);
  assert.deepEqual(readingsOf(writeNem12(again)), readingsOf(nem12));
});

test('a type that only fills gaps in the main type is reported by name', () => {
  // Hot water has rows from 0:00 to 3:00, on the days that the general rows of those hours are missing.
  const file = (days, isMissing) => table('d,t,kwh,type', ...hours(1, days + 1).flatMap((day) => hours(0, 24).flatMap((h) => {
    const row = `${pad(day)}/07/2025,${pad(h)}:00`;
    return isMissing(day, h) ? (h < 3 ? [`${row},1,Hot water`] : []) : [`${row},0.5,General`];
  })));
  const mapping = long({ clock: { type: 'fixed', zone: HOBART, offsetMinutes: 600 },
    energy: { kind: 'typed', valueColumn: 2, typeColumn: 3, roles: new Map([['General', 'import'], ['Hot water', 'import']]) } });
  const some = convert(file(20, (day, h) => day === 8 && h < 3), mapping);
  assert.deepEqual(some.issues, [{ code: 'partial-types', line: 2, count: 20 * 24 - 3, types: ['Hot water'] }]);
  const longer = convert(file(20, (day) => day >= 8 && day < 12), mapping);
  assert.deepEqual(noted(longer, 'partial-types').types, ['Hot water']);
  // An hour with a type of its own every day, or every weekend, is not a gap.
  for (const own of [(day, h) => h === 2, (day, h) => h === 2 && [5, 6, 12, 13, 19, 20].includes(day)]) {
    assert.deepEqual(convert(file(20, own), mapping).issues, []);
  }
});

test('more than 150 kWh a day is reported, over the readings that are known', () => {
  const run = (value, count = 24) => convert(table('d,t,i,e', ...july(1, hours(0, count)).map((row) => row.replace(/\d+$/, `${value},1`))),
    long({ energy: { kind: 'columns', import: 2, export: 3 } }));
  assert.deepEqual(run(10).issues, [{ code: 'implausible-energy', flow: 'import', perDay: 240 }]);
  assert.ok(noted(run(10, 13), 'implausible-energy'));
  assert.deepEqual(run(6.25).issues, []); // 150 exactly
  assert.equal(run(6.3).issues.length, 1);
});

test('types that take turns are not reported, whole days or not', () => {
  const report = (month, days, typeAt) => {
    const rows = hours(1, days + 1).flatMap((day) => hours(0, 24).map((h) => `${pad(day)}/${month}/2025,${pad(h)}:00,0.5,${typeAt(day, h)}`));
    const roles = new Map(['Peak', 'Off-peak', 'Weekend', 'Flat'].map((type) => [type, 'import']));
    return convert(table('d,t,kwh,type', ...rows), long({ energy: { kind: 'typed', valueColumn: 2, typeColumn: 3, roles } })).issues;
  };
  const byHour = (h) => (h >= 7 && h < 21 ? 'Peak' : 'Off-peak');
  const isWeekend = (day) => [5, 6].includes(day % 7); // in July
  assert.deepEqual(report('01', 1, (_, h) => byHour(h)), []);
  assert.deepEqual(report('07', 28, (day, h) => (isWeekend(day) ? 'Weekend' : byHour(h))), []);
  assert.deepEqual(report('07', 28, (day, h) => (day < 6 ? 'Flat' : byHour(h))), []);
});
