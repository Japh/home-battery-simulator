import test from 'node:test';
import assert from 'node:assert/strict';
import { auroraMapping, convertAurora, isAurora } from '../site/js/aurora.js';
import { NOT_SAID } from '../site/js/readings.js';
import { readTable } from '../site/js/table.js';
import { labelParts, timeZone } from '../site/js/time.js';
import { dateText, dayValues, direct, HOBART, noted, readingsOf, refused, timeText, usage } from './converter-data.js';

const HEADER = 'Date,Time Start,Time End,Tariff,kWh';
const zone = timeZone(HOBART);

function tariffAt(start) {
  const { weekday, minuteOfDay } = labelParts(start + 600);
  const peak = weekday > 0 && weekday < 6 && ((minuteOfDay >= 420 && minuteOfDay < 600) || (minuteOfDay >= 960 && minuteOfDay < 1260));
  return peak ? 'T93PEAK' : 'T93OFFPEAK';
}

// `shifted` pairs the local time with the UTC date, as some files do.
function auroraRows(readings, shifted) {
  return readings.map(({ start, minutes, import: bought, export: sold }) => {
    const label = zone.toLocal(start);
    const when = `${dateText(shifted ? start : label)},${timeText(label)},${timeText(zone.toLocal(start + minutes))}`;
    return [`${when},${tariffAt(start)},${bought}`, `${when},T140,${sold}`];
  });
}
const read = (rows) => readTable(`\uFEFF${[HEADER, ...rows.flat()].join('\r\n')}\r\n`);

test('Aurora files are recognised by their columns', () => {
  assert.equal(isAurora(read([])), true);
  assert.equal(isAurora(readTable('date, time start ,TIME END,tariff,KWH\n')), true);
  assert.equal(isAurora(readTable('Date,Time Start,Time End,Tariff,kWh,,\n')), true);
  assert.equal(isAurora(readTable('Date,Time,Tariff,kWh\n')), false);
});

test('dates as written and UTC dates both give the same readings as NEM12', () => {
  for (const [from, to] of [['2025-04-03', '2025-04-09'], ['2025-10-02', '2025-10-08'], ['2025-01-14', '2025-01-17'], ['2025-07-01', '2025-07-04']]) {
    for (const minutes of [60, 30, 15, 5]) {
      const readings = usage(from, to, minutes);
      const expected = readingsOf(direct(readings));
      assert.equal(expected.coverage.missingMinutes, 0);
      for (const shifted of [false, true]) {
        const rows = auroraRows(readings, shifted);
        for (const list of [rows, [...rows].reverse()]) {
          const result = convertAurora(read(list));
          const name = `${from} ${minutes} ${shifted}`;
          assert.equal(result.datesMoved, shifted, name);
          assert.deepEqual(result.issues, [], name);
          assert.deepEqual(readingsOf(result.nem12), expected, name);
        }
      }
    }
  }
});

test('a number split at a comma is reported, with either kind of date', () => {
  for (const shifted of [false, true]) {
    const rows = auroraRows(usage('2025-07-01', '2025-07-04', 30), shifted).flat();
    rows[4] = rows[4].replace(/[^,]*$/, '1,234');
    const { issues, datesMoved } = convertAurora(read(rows));
    assert.equal(datesMoved, shifted);
    assert.deepEqual(issues, [{ code: 'extra-cells', line: 6, count: 1 }]);
  }
});

test('by hand: a UTC date is moved to the next day before 10:00, or 11:00 in summer', () => {
  // Wednesday 15 January 2025, daylight saving time. 11:00 local time is midnight UTC.
  const rows = Array.from({ length: 48 }, (_, h) => {
    const date = h % 24 < 11 ? 14 + Math.floor(h / 24) : 15 + Math.floor(h / 24);
    const peak = (h % 24 >= 8 && h % 24 < 11) || (h % 24 >= 17 && h % 24 < 22);
    return `${date}/01/2025,${h % 24}:00,${(h + 1) % 24}:00,${peak ? 'T93PEAK' : 'T93OFFPEAK'},${h + 1}`;
  });
  const { nem12, datesMoved } = convertAurora(read(rows));
  assert.equal(datesMoved, true);
  // 00:00 local is 23:00 the day before at UTC+10.
  const days = dayValues(nem12);
  assert.deepEqual(Object.keys(days), ['2025-01-14', '2025-01-15', '2025-01-16']);
  assert.equal(days['2025-01-14'][23], 1);
  assert.deepEqual(days['2025-01-15'], Array.from({ length: 24 }, (_, i) => i + 2));
});

test('the tariff alone can show that dates are UTC, and a tie keeps them as written', () => {
  // 07:00 to 10:00 on Monday 7 July, written as Sunday.
  const rows = (tariff) => [7, 8, 9].map((h) => `06/07/2025,0${h}:00,0${h + 1}:00,${tariff},1`);
  assert.equal(convertAurora(read(rows('T93PEAK'))).datesMoved, true);
  assert.equal(convertAurora(read(rows('T93OFFPEAK'))).datesMoved, false);
  assert.equal(convertAurora(read(rows('T140'))).datesMoved, false);
  // 02:00 did not happen on 5 October, so these are from the next day.
  const skipped = [1, 2, 3].map((h) => `05/10/2025,0${h}:00,0${h + 1}:00,T140,1`);
  assert.equal(convertAurora(read(skipped)).datesMoved, true);
});

test('the user is asked unless Tariff 93 settles the dates', () => {
  const july = usage('2025-07-01', '2025-07-15', 60); // starts on a Tuesday
  const single = (rows) => rows.map((pair) => pair.map((row) => row.replace(/T93\w+/, 'T31')));
  const mapped = (source) => {
    const mapping = auroraMapping(source);
    if (mapping.energy.roles.has('T31')) mapping.energy.roles.set('T31', 'import');
    return mapping;
  };
  for (const shifted of [false, true]) {
    const rows = auroraRows(july, shifted);
    assert.equal(convertAurora(read(rows)).datesUnsure, false);
    const source = read(single(rows));
    const guess = convertAurora(source, mapped(source));
    assert.deepEqual([guess.datesMoved, guess.datesUnsure], [shifted, true]);
    for (const dates of ['written', 'utc']) {
      const chosen = convertAurora(source, mapped(source), { dates });
      assert.equal(chosen.datesMoved, dates === 'utc');
      assert.equal(chosen.nem12 === guess.nem12, (dates === 'utc') === shifted);
    }
  }
  // One missing reading at the edge changes the guess, so the question matters.
  const gap = read(single(auroraRows(july, false)).filter((_, i) => i !== 10));
  const { datesMoved, datesUnsure, datesSample } = convertAurora(gap, mapped(gap));
  assert.deepEqual([datesMoved, datesUnsure], [true, true]);
  const day = Date.UTC(2025, 6, 1) / 86400000;
  assert.deepEqual(datesSample, { line: 2, time: '00:00', written: day, moved: day + 1 });
});

test('there is nothing to ask if no row depends on it', () => {
  const rows = [12, 13, 14].map((h) => `01/07/2025,${h}:00,${h + 1}:00,T140,1`);
  const { datesUnsure, datesSample } = convertAurora(read(rows));
  assert.deepEqual([datesUnsure, datesSample], [false, null]);
});

test('with UTC dates, a row that could be on two days is unknown', () => {
  const readings = usage('2025-10-02', '2025-10-08', 60);
  const rows = auroraRows(readings, true).flat();
  // 10:00 on 4 October and on 5 October both have the UTC date 4 October. One of them is lost.
  const index = rows.findIndex((row) => row.startsWith('04/10/2025,10:00') && row.includes('T93'));
  rows.splice(index, 1);
  const result = convertAurora(read(rows), undefined, { dates: 'utc' });
  const { nem12 } = result;
  assert.equal(noted(result, 'date-unclear').count, 1);
  assert.equal(dayValues(nem12)['2025-10-04'][10], '?');
  assert.equal(dayValues(nem12)['2025-10-05'][9], '?');
  assert.equal(dayValues(nem12, 'B1')['2025-10-05'].includes('?'), false);
});

test('missing rows are unknown and other tariffs are for the user to assign', () => {
  const readings = usage('2025-07-01', '2025-07-04', 60);
  const rows = auroraRows(readings, false).flat();
  const gap = rows.filter((row) => !row.startsWith('02/07/2025,05:00'));
  assert.equal(dayValues(convertAurora(read(gap)).nem12)['2025-07-02'].indexOf('?'), 5);
  const source = read([...rows, '01/07/2025,00:00,01:00,T41,3', '01/07/2025,05:00,06:00,T41,3']);
  assert.deepEqual(refused(() => convertAurora(source), 'types-unassigned').types, ['T41']);
  const mapping = auroraMapping(source);
  assert.equal(mapping.energy.roles.get('T41'), null);
  mapping.energy.roles.set('T41', 'separate');
  assert.deepEqual(readingsOf(convertAurora(source, mapping).nem12), readingsOf(direct(readings)));
  assert.ok(readingsOf(convertAurora(source, mapping).nem12).readings.estimated.every((one) => one === NOT_SAID)); // it has no column for it
  mapping.energy.roles.set('T41', 'import');
  const added = convertAurora(source, mapping);
  assert.equal(noted(added, 'type-missing'), undefined);
  assert.deepEqual(noted(added, 'partial-types').types, ['T41']);
  assert.equal(dayValues(added.nem12)['2025-07-01'][5], 3.0015);
});

test('errors name lines of the file, also when dates are moved', () => {
  const rows = auroraRows(usage('2025-07-01', '2025-07-04', 60), true).flat();
  assert.deepEqual(refused(() => convertAurora(read([...rows, '03/07/2025,23:00,00:00,T140,x'])), 'bad-row'),
    { line: 146, count: 1, reason: 'value', value: 'x', column: 5 });
  assert.equal(refused(() => convertAurora(read([...rows, 'Sum,,,,5'])), 'bad-row').line, 146);
  refused(() => convertAurora(read([])), 'no-rows');
});

test('the table is not changed', () => {
  const source = read(auroraRows(usage('2025-07-01', '2025-07-04', 60), true));
  const before = structuredClone(source);
  convertAurora(source);
  assert.deepEqual(source, before);
});
