import test from 'node:test';
import assert from 'node:assert/strict';
import { CONVERTER_CODES } from '../site/js/codes.js';
import { convert, suggestMapping } from '../site/js/convert.js';
import { readTable } from '../site/js/table.js';
import { DAY, timeZone } from '../site/js/time.js';
import { dateText, direct, HOBART, pad, readingsOf, table, timeText, usage } from './converter-data.js';

const READINGS = usage('2025-06-28', '2025-07-04', 30).map((reading, i) => ({ ...reading, import: (i * 37 % 289 + 1) / 1000 }));
const EXPECTED = readingsOf(direct(READINGS));
const ALL_ACTUAL = readingsOf(direct(READINGS, { quality: 'A' }));
const { toLocal } = timeZone(HOBART);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function suggest(source, zone = HOBART) {
  const { mapping, questions } = suggestMapping(source, zone);
  for (const question of questions) assert.ok(CONVERTER_CODES.questions.includes(question), `${question} is not listed`);
  return { mapping, questions };
}

// Suggests, converts and compares with the same usage as direct NEM12.
function check(lines, { questions, expected = EXPECTED, change = () => {} }) {
  const source = table(...lines);
  const found = suggest(source);
  assert.deepEqual(found.questions.sort(), questions.sort());
  change(found.mapping);
  const result = convert(source, found.mapping);
  assert.deepEqual(readingsOf(result.nem12), expected);
  return found.mapping;
}

const twelveHour = (label, seconds) => {
  const [hour, minute] = timeText(label).split(':');
  return `${hour % 12 || 12}:${minute}:${seconds} ${hour < 12 ? 'AM' : 'PM'}`;
};
const estimatedOn = '2025-07-01'; // local
const isEstimated = ({ start }) => new Date(toLocal(start) * 60000).toISOString().startsWith(estimatedOn);
const onlyImport = readingsOf(direct(READINGS.map((reading) => ({ ...reading, export: 0 }))));

function wideDays(flow) {
  const days = new Map();
  for (const reading of READINGS) {
    const label = toLocal(reading.start);
    const day = label - label % DAY;
    days.set(day, [...(days.get(day) ?? []), reading[flow]]);
  }
  return [...days];
}
const slots = Array.from({ length: 48 }, (_, i) => i * 30);

test('wide, with ranges as headings and a consumption or generation column', () => {
  const heading = slots.map((slot) => `${timeText(slot)} - ${timeText(slot + 30)}`).join();
  const expected = readingsOf(direct(READINGS, { estimated: isEstimated, quality: 'A' }));
  assert.equal(expected.coverage.estimatedMinutes, DAY);
  for (const [write, yes, no] of [[dateText, 'Yes', 'No'],
    [(label) => dateText(label).replace(/\/(\d\d)\//, (_, month) => `/${MONTHS[month - 1]}/`), 'Y', 'N']]) {
    const rows = [['Consumption', 'import'], ['Generation', 'export']].flatMap(([name, flow]) =>
      wideDays(flow).map(([day, values]) => `6100000000,M1,${name},${write(day)},${dateText(day) === '01/07/2025' ? yes : no},${values.join()}`));
    const mapping = check([`NMI,METER SERIAL NUMBER,CON/GEN,DATE,ESTIMATED?,${heading}`, ...rows], { questions: ['clock', 'unit'], expected });
    assert.equal(mapping.layout, 'wide');
    assert.deepEqual(mapping.wide, { firstColumn: 5, lastColumn: 52 });
    assert.equal(mapping.qualityColumn, 4);
  }
});

test('wide, with single times as headings', () => {
  const rows = wideDays('import').map(([day, values]) => `${dateText(day)},${values.join()},9`);
  const starts = `Date,${slots.map((slot) => timeText(slot).replace(/^0/, '')).join()},Total`;
  const ends = `Date,${slots.map((slot) => timeText(slot + 30).replace(/^0/, '')).join()},Total`;
  const questions = ['clock', 'unit', 'energy', 'timeMarks'];
  assert.equal(check([starts, ...rows], { questions, expected: onlyImport }).timeMarks, 'start');
  assert.equal(check([ends, ...rows], { questions, expected: onlyImport }).timeMarks, 'end');
});

test('long, with a register for each flow and separate start and end times', () => {
  const rows = READINGS.flatMap(({ start, import: bought, export: sold }) => [['E1', bought], ['B1', sold]].map(([register, value]) =>
    `6100000000,Actual,M1,${register},${dateText(toLocal(start))},1,${timeText(toLocal(start))},${timeText(toLocal(start) + 30)},${value},KWH`));
  const mapping = check(['Nmi,Read Type,Meter,Register,Date,Interval,Start Time,End Time,Value,Unit of Measure', ...rows], { questions: ['clock'], expected: ALL_ACTUAL });
  assert.deepEqual(mapping, {
    headerRow: 0, layout: 'long', dateColumn: 4, timeColumn: 6, timeMarks: 'start', midnight: null, dateOrder: 'dmy',
    clock: { type: 'local', zone: HOBART, offsetMinutes: 600 },
    energy: { kind: 'typed', valueColumn: 8, typeColumn: 3, roles: new Map([['E1', 'import'], ['B1', 'export']]) },
    wide: null, unit: 'kWh', qualityColumn: 1, decimal: '.'
  });
});

test('long, with joined 12 hour times and ends in :59 seconds', () => {
  const lines = ['AccountNumber,NMI,DeviceNumber,DeviceType,RegisterCode,RateTypeDescription,StartDate,EndDate,ProfileReadValue,RegisterReadValue,QualityFlag',
    ...READINGS.flatMap(({ start, import: bought, export: sold }) => [['Usage', bought], ['Solar', sold]].map(([type, value], i) => {
      const label = toLocal(start);
      return `1234,6100000000,D1,COMMS4D,1${i},${type},${dateText(label)} ${twelveHour(label, '00')},${dateText(label)} ${twelveHour(label + 29, '59')},${value},0,A`;
    }))];
  const change = ({ energy }) => energy.roles.set('Solar', 'export');
  const mapping = check(lines, { questions: ['clock', 'unit', 'roles', 'energy'], change, expected: ALL_ACTUAL }); // the register's reading is another number
  assert.deepEqual([mapping.dateColumn, mapping.timeColumn, mapping.timeMarks, mapping.energy.valueColumn, mapping.energy.typeColumn, mapping.qualityColumn], [6, null, 'start', 8, 5, 10]);
  const source = table(...lines);
  const byEnd = { ...suggest(source).mapping, dateColumn: 7, timeMarks: 'end' };
  change(byEnd);
  assert.deepEqual(readingsOf(convert(source, byEnd).nem12), ALL_ACTUAL);
});

test('NMI, date, time and a single column of kWh', () => {
  const rows = READINGS.map(({ start, import: bought }) => `6100000000,${dateText(toLocal(start))},${timeText(toLocal(start))},${bought}`);
  const mapping = check(['NMI,DATE,TIME,KWH', ...rows], { questions: ['clock', 'energy', 'timeMarks'], expected: onlyImport });
  assert.deepEqual(mapping.energy, { kind: 'columns', import: [3], export: [] });
});

test('one joined local time column with import and export, semicolons and decimal commas', () => {
  const comma = (value) => String(value).replace('.', ',');
  const rows = READINGS.map(({ start, import: bought, export: sold }) => {
    const label = toLocal(start);
    return `${dateText(label).split('/').reverse().join('-')}T${timeText(label)}:00;${comma(bought)};${comma(sold)}`;
  });
  const mapping = check(['Made up energy;;', 'Local time;Import (kWh);Export (kWh)', ...rows], { questions: ['timeMarks', 'clock'] });
  assert.deepEqual([mapping.headerRow, mapping.dateOrder, mapping.decimal, mapping.energy.kind], [1, 'ymd', ',', 'columns']);
});

test('a comma with three digits after it may be either, unless another number shows which', () => {
  const found = (...numbers) => {
    const { mapping, questions } = suggest(table('Date;Time;Import (Wh);Export (Wh)', ...numbers.map((value, h) => `01/07/2025;${pad(h)}:00;${value};0`)));
    return questions.includes('decimal') ? 'asked' : mapping.decimal;
  };
  assert.equal(found('250', '1,234'), 'asked');
  assert.equal(found('250', '-1,234'), 'asked');
  assert.equal(found('1.234', '1,234'), 'asked');
  assert.equal(found('1.234', '12.345'), '.');
  assert.equal(found('250', '300'), '.');
  for (const clear of ['0.5', '1,234.5', '1,234,567']) assert.equal(found('1,234', clear), '.', clear);
  for (const clear of ['0,10', '12,5', '0,123', '1.234,5', '1.234.567', '1234,567']) assert.equal(found('1,234', clear), ',', clear);
  assert.equal(found(...new Array(19).fill('1,234'), '12,34,5'), 'asked'); // a broken number shows nothing
});

test('running totals and sums are recognised with thousands separators', () => {
  let total = 900;
  const grouped = (value) => String(value).replace(/\B(?=(\d{3})+$)/g, ',');
  const rows = READINGS.map(({ start }, i) => `${dateText(toLocal(start))};${timeText(toLocal(start))};${grouped(total += 100 + (i * 37) % 90)}`);
  assert.ok(suggest(table('Date;Start;Value', ...rows)).questions.includes('runningTotal'));
  const parts = READINGS.map(({ start }, i) => {
    const [peak, off] = [600 + (i * 37) % 300, 500 + (i * 91) % 400];
    return `${dateText(toLocal(start))};${timeText(toLocal(start))};${peak};${off};${grouped(peak + off)};0.5`;
  });
  const { mapping } = suggest(table('Date;Start;Peak Wh;Off peak Wh;Usage Wh;Export Wh', ...parts));
  assert.deepEqual(mapping.energy.import, [2, 3]);
});

// Each reading's import as peak, shoulder and off-peak, in eighths so that sums are exact.
const EIGHTHS = READINGS.map((reading, i) => ({ ...reading, import: (i % 40 + 1) / 8, export: (i % 5) / 8 }));
const EXACT = readingsOf(direct(EIGHTHS));

test('peak, shoulder and off-peak columns are added together, without their total', () => {
  const file = (names, write) => [`Date,Start time,${names}`, ...EIGHTHS.map((reading, i) => {
    const label = toLocal(reading.start);
    return `${dateText(label)},${timeText(label)},${write(reading, i).join()}`;
  })];
  const turns = ({ import: bought, export: sold }, i) => [...[0, 1, 2].map((part) => (i % 8 < 5 ? 0 : i % 8 < 7 ? 1 : 2) === part ? bought : ''), sold];
  const split = ({ import: bought, export: sold }) => [bought / 2, bought / 4, bought / 4, sold];
  for (const write of [turns, split]) {
    const parts = 'Peak (kWh),Shoulder (kWh),Off-peak (kWh)';
    const plain = check(file(`${parts},Export (kWh)`, write), { questions: ['clock'], expected: EXACT });
    assert.deepEqual(plain.energy, { kind: 'columns', import: [2, 3, 4], export: [5] });
    for (const name of ['Total (kWh)', 'Usage (kWh)']) {
      const withTotal = (reading, i) => [reading.import, ...write(reading, i)];
      const { energy } = check(file(`${name},${parts},Export (kWh)`, withTotal), { questions: ['clock'], expected: EXACT });
      assert.deepEqual(energy, { kind: 'columns', import: [3, 4, 5], export: [6] });
    }
  }
  // A lone total is used, and export can have parts too.
  const { energy } = check(file('Total import kWh,Peak export kWh,Off-peak export kWh', ({ import: bought, export: sold }) => [bought, sold, 0]),
    { questions: ['clock'], expected: EXACT });
  assert.deepEqual(energy, { kind: 'columns', import: [2], export: [3, 4] });
});

test('columns that may not belong together are asked about', () => {
  const of = (names, ...rows) => suggest(table(`Date,Start time,${names}`, ...rows.map((row, h) => `13/07/2025,0${h}:00,${row}`)));
  const load = of('General kWh,Controlled load kWh,Export kWh', '1,2,3', '1,2,3');
  assert.deepEqual(load.mapping.energy, { kind: 'columns', import: [2], export: [4] });
  assert.ok(load.questions.includes('energy'));
  const usage = of('Usage kWh,Peak kWh,Export kWh', '1,2,3', '1,2,3');
  assert.ok(usage.questions.includes('energy'));
  assert.deepEqual(of('Peak kWh,Off-peak kWh,Peak demand kW,Peak cost $', '1,2,3,4').mapping.energy, { kind: 'columns', import: [2, 3], export: [] });
  assert.ok(of('Quality,kWh', 'Y,1', 'N,1').questions.includes('quality'));
});

test('a signed column, times with an offset, and no headings', () => {
  const rows = ['2025-07-01T00:00Z,1.5', '2025-07-01T00:30Z,-0.5', '2025-07-01T01:00Z,2'];
  const { mapping, questions } = suggest(table(...rows));
  assert.equal(mapping.headerRow, null);
  assert.deepEqual(mapping.energy, { kind: 'signed', column: 1, positive: 'import' });
  assert.deepEqual(questions.sort(), ['energy', 'timeMarks', 'unit']);
  assert.equal(convert(table(...rows), mapping).summary.export, 0.5);
});

test('date order is asked only when day and month could be swapped', () => {
  const of = (...dates) => {
    const { mapping, questions } = suggest(table('Date,Start time,kWh', ...dates.map((date) => `${date},00:00,1`)));
    return [mapping.dateOrder, questions.includes('dateOrder')];
  };
  assert.deepEqual(of('01/07/2025', '02/07/2025'), ['dmy', true]);
  assert.deepEqual(of('01/07/2025', '13/07/2025'), ['dmy', false]);
  assert.deepEqual(of('07/01/2025', '07/13/2025'), ['mdy', false]);
  assert.deepEqual(of('05/05/2025'), ['dmy', false]);
  assert.deepEqual(of('2025-07-01', '2025-07-02'), ['ymd', false]);
  assert.deepEqual(of('20250701', '20250702'), ['dmy', false]); // the order makes no difference
  assert.deepEqual(of('1 Jul 2025', '2 July 2025'), ['dmy', false]);
});

test('the clock is asked unless the file states it or there is nothing to choose', () => {
  const of = (zone, name = 'Start time', times = ['01:00', '03:00', '04:00']) => {
    const { mapping: { clock }, questions } = suggest(table(`Date,${name},kWh`, ...times.map((time) => `05/10/2025,${time},1`)), zone);
    return [clock.type === 'fixed' ? clock.offsetMinutes : clock.type, questions.includes('clock')];
  };
  assert.deepEqual(of(HOBART), ['local', true]);
  assert.deepEqual(of(HOBART, 'Start time', ['01:00', '02:00', '03:00']), ['standard', true]); // 02:00 was skipped
  assert.deepEqual(of('Australia/Brisbane'), ['local', false]);
  for (const zone of ['Australia/Perth', 'Australia/Darwin', 'Australia/Adelaide']) assert.deepEqual(of(zone), ['local', true], zone);
  assert.deepEqual(of(HOBART, 'Local time'), ['local', true]);
  for (const name of ['Start (Local Standard Time)', 'Start (AEST)']) assert.deepEqual(of(HOBART, name), ['standard', true], name);
  for (const [name, offset] of [['Time (UTC+10:00)', 600], ['Time (GMT+10)', 600], ['Time (UTC+8)', 480], ['Time UTC-0330', -210],
    ['Time (+09:30)', 570], ['Start time UTC', 0], ['Start (GMT)', 0], ['Start (Z)', 0]]) {
    assert.deepEqual(of(HOBART, name), [offset, false], name);
  }
});

test('headings that name the end of the interval', () => {
  for (const name of ['End Time', 'End', 'EndDateTime', 'Interval end', 'Time Ending', 'period_end', 'TimeEnd']) {
    const { mapping, questions } = suggest(table(`Date,${name},kWh`, '13/07/2025,10:00,1', '13/07/2025,11:00,1'));
    assert.deepEqual([mapping.timeMarks, questions.includes('timeMarks')], ['end', false], name);
  }
  assert.ok(suggest(table('Date,Weekend time,kWh', '13/07/2025,10:00,1')).questions.includes('timeMarks'));
});

test('times without a colon, and ranges, are found', () => {
  const of = (name, ...times) => suggest(table(`Date,${name},kWh`, ...times.map((time) => `13/07/2025,${time},1`)));
  assert.equal(of('Time', '0000', '0030', '0100').mapping.timeColumn, 1);
  const { mapping, questions } = of('Time', '00:00 - 00:30', '00:30 - 01:00');
  assert.deepEqual([mapping.timeColumn, mapping.timeMarks, questions.includes('timeMarks')], [1, 'start', false]);
});

// Rows for a day and a half, with values that go up and down.
const mixed = (names, count) => table(`Date,Start time,${names}`, ...Array.from({ length: 36 }, (_, i) =>
  `${13 + Math.floor(i / 24)}/07/2025,${pad(i % 24)}:00,${Array.from({ length: count }, (_, c) => (i * 7 + c * 3) % 11 / 10).join()}`));
const energyOf = (names, extra = 0) => {
  const { mapping: { energy }, questions } = suggest(mixed(names, names.split(',').length + extra));
  return [energy.import, energy.export, questions.includes('energy')];
};

test('columns that name the grid come before consumption and generation', () => {
  assert.deepEqual(energyOf('Energy Produced (Wh),Energy Consumed (Wh),Exported to Grid (Wh),Imported from Grid (Wh)'), [[5], [4], true]);
  assert.deepEqual(energyOf('Generation kWh,Consumption kWh,SelfConsumption kWh,Import kWh,Export kWh'), [[5], [6], true]);
  assert.deepEqual(energyOf('Solar generation kWh,Consumption kWh,Feed-in kWh'), [[3], [4], true]); // the whole home's use?
  assert.deepEqual(energyOf('Import kWh,Peak kWh,Export kWh'), [[2], [4], true]); // is peak a part of it, or more?
  assert.deepEqual(energyOf('Usage kWh,Generation kWh'), [[2], [3], true]);
  assert.deepEqual(energyOf('Import kWh,Import kVArh,Reactive import,Export kWh'), [[2], [5], false]);
});

test('types that are not plainly import or export are left to the user', () => {
  const of = (...types) => {
    const rows = Array.from({ length: 24 }, (_, h) => types.map((type, t) => `13/07/2025,${pad(h)}:00,${type},${(h * 7 + t) % 11}`)).flat();
    const { mapping: { energy }, questions } = suggest(table('Date,Start time,Type,kWh', ...rows));
    return [types.map((type) => energy.roles.get(type)), questions.includes('roles')];
  };
  assert.deepEqual(of('Solar generation', 'Consumption', 'Feed-in'), [[null, 'import', 'export'], true]);
  assert.deepEqual(of('Active Import', 'Reactive Import'), [['import', null], true]);
  assert.deepEqual(of('Peak usage', 'Total usage'), [['import', null], true]);
  assert.deepEqual(of('Import', 'Net import', 'Import kVArh'), [['import', null, null], true]);
  assert.deepEqual(of('Generation', 'Consumption'), [['export', 'import'], true]);
  assert.deepEqual(of('Solar usage', 'Grid usage'), [[null, 'import'], true]);
  assert.deepEqual(of('E1', 'E2', 'B1'), [['import', 'import', 'export'], true]);
  assert.deepEqual(of('Peak usage', 'Off-peak usage', 'Shoulder usage', 'Export'), [['import', 'import', 'import', 'export'], false]);
});

test('a running total is asked about, whichever way the file runs', () => {
  const rows = Array.from({ length: 48 }, (_, i) => `${13 + Math.floor(i / 24)}/07/2025,${pad(i % 24)}:00,${1000 + Math.floor(i / 3)},0`);
  const names = 'Date,Start time,Import kWh,Export kWh';
  for (const list of [rows, rows.toReversed()]) {
    const { questions } = suggest(table(names, ...list));
    assert.ok(questions.includes('energy') && questions.includes('runningTotal'));
  }
  const typed = rows.flatMap((row, i) => [`${row},E1`, `${row.replace(/,\d+,0$/, `,${5 + i},0`)},B1`]);
  assert.ok(suggest(table('Date,Start time,kWh,x,Register', ...typed)).questions.includes('runningTotal'));
  assert.ok(!suggest(mixed('Import kWh,Export kWh', 2)).questions.includes('runningTotal'));
});

test('blank markers do not hide a column', () => {
  const rows = Array.from({ length: 24 }, (_, h) => `13/07/2025,${pad(h)}:00,${h % 3 ? 0.7 : 'N/A'},${h % 2 ? '-' : 0.1}`);
  const { mapping, questions } = suggest(table('Date,Start time,Import kWh,Export kWh', ...rows));
  assert.deepEqual(mapping.energy, { kind: 'columns', import: [2], export: [3] });
  assert.ok(!questions.includes('energy'));
  const empty = suggest(table('Date,Start time,Import kWh,Export kWh', '13/07/2025,00:00,1,', '13/07/2025,01:00,1,'));
  assert.deepEqual(empty.mapping.energy.export, [3]);
});

test('headings without rows, and totals below the rows', () => {
  const headings = table('Date,Start time,kWh');
  assert.throws(() => convert(headings, suggest(headings).mapping), { code: 'no-rows' });
  const typed = suggest(table('Date,Start time,Type,kWh', ...Array.from({ length: 24 }, (_, h) => `13/07/2025,${pad(h)}:00,E1,1`), 'Total,,,2', ',,Total,2'));
  assert.deepEqual([...typed.mapping.energy.roles.keys()], ['E1']);
});

test('types are gathered from the whole file, and several NMIs become types', () => {
  const day = (date, type) => slots.map((slot) => `${type},${date},${timeText(slot)},1`);
  const dates = Array.from({ length: 28 }, (_, i) => `${pad(i + 1)}/07/2025`);
  const file = table('Tariff,Date,Start,kWh', ...dates.flatMap((date) => day(date, 'E1')), ...day('01/07/2025', '__proto__'));
  assert.deepEqual(suggest(file).mapping.energy.roles, new Map([['E1', 'import'], ['__proto__', null]]));
  const homes = table('NMI,Date,Start,kWh', ...day('01/07/2025', '6100000001'), ...day('01/07/2025', '6100000002'));
  const { mapping, questions } = suggest(homes);
  assert.deepEqual(mapping.energy, { kind: 'typed', valueColumn: 3, typeColumn: 0, roles: new Map([['6100000001', null], ['6100000002', null]]) });
  assert.ok(questions.includes('roles'));
});

test('a table without readings gets questions, not an error', () => {
  for (const text of ['hello', 'a,b\nc,d', '1\n2\n3', '-,-,-\n:,:,:']) {
    const { mapping, questions } = suggest(readTable(text));
    assert.equal(mapping.dateColumn, null, text);
    assert.ok(questions.includes('dateColumn') && questions.includes('timeColumn') && questions.includes('energy'), text);
  }
});

test('long odd cells take a reasonable time', () => {
  const started = performance.now();
  const cells = ['1'.repeat(1e5), ' '.repeat(1e5) + 'x', '1:'.repeat(1e5), 'a-'.repeat(1e5), '00:00 - '.repeat(1e4)];
  suggest({ delimiter: ',', rows: Array.from({ length: 200 }, () => cells), lines: [] });
  assert.ok(performance.now() - started < 4000);
});

test('import and export are used without asking only if named plainly, with no other numbers left over', () => {
  const asks = (names) => energyOf(names)[2];
  for (const names of ['Import (kWh),Export (kWh)', 'Total import,Total export', 'Peak (kWh),Off-peak (kWh),Feed-in (kWh)', 'Purchased Wh,Sold Wh',
    'GridConsumption kW,FeedinPower kW', 'NMI,Usage kWh,Solar feed-in kWh', 'Import kWh,Export kWh,Outdoor temperature,Cost $,Meter serial',
    'Import kWh,Export kWh,Grid frequency (Hz)', 'Import kWh,Export kWh,Season']) assert.equal(asks(names), false, names);
  for (const names of ['Usage (kWh),Export (kWh)', 'Import (kWh),Export (kWh),Battery (kWh)', 'Import kWh,Export kWh,x', 'Import kWh,Export kWh,Net',
    'Import (MWh),Export (MWh)', 'Import kWh,Export limit kW', 'Import kWh,Battery export kWh', 'Import/Export kWh,Export kWh', 'Peak kW,Export kW',
    'Import kWh,Export kWh,Tariff 11 kWh', 'Import kWh,Export kWh,Device 2 kW',
    'PVPower,GenerationPower,FeedinPower,GridConsumptionPower,LoadsPower']) assert.equal(asks(names), true, names);
  // The same for types.
  const typed = (types, names = 'Type,kWh', extra = '') => suggest(table(`Date,Start time,${names}`,
    ...Array.from({ length: 24 }, (_, h) => types.map((type, t) => `13/07/2025,${pad(h)}:00,${type},${(h * 7 + t) % 11}${extra}`)).flat())).questions;
  assert.deepEqual(typed(['Grid import', 'Feed-in']), ['clock']);
  assert.deepEqual(typed(['Peak tariff', 'Off-peak tariff', 'Feed-in tariff']), ['clock']);
  for (const type of ['Usage', 'Controlled load', 'Import limit', 'Load']) assert.ok(typed([type, 'Export']).includes('roles'), type);
  assert.ok(typed(['Import', 'Export'], 'Type,kWh,Reading', ',5').includes('energy'));
  assert.ok(!typed(['Import', 'Export'], 'Type,kWh,Price', ',5').includes('energy'));
});

test('tariffs, prices, voltages and the like are never suggested', () => {
  const pick = (names) => energyOf(names).slice(0, 2);
  assert.deepEqual(pick('Usage (kWh),Feed-in (kWh),Grid tariff (c/kWh)'), [[2], [3]]);
  assert.deepEqual(pick('Import (kWh),Solar generation (kWh),Feed-in tariff (c/kWh)'), [[2], [3]]);
  assert.deepEqual(pick('Grid voltage (V),Export (kWh)'), [[], [3]]);
  assert.deepEqual(pick('Consumption (kWh),Export (kWh),Grid status'), [[2], [3]]);
  for (const other of ['Import tariff', 'Import ($/kWh)', 'Import c/kWh', 'Import (A)', 'Grid (V)', 'Grid V', 'Import (%)', 'Import price', 'Grid Hz',
    'Peak rate', 'Import current', 'Grid frequency', 'Export status', 'Import (kVA)']) {
    assert.deepEqual(pick(`${other},Import (kWh),Export (kWh)`), [[3], [4]], other);
    const alone = suggest(mixed(other, 1));
    const { import: bought = [], export: sold = [], valueColumn = null } = alone.mapping.energy;
    assert.deepEqual([bought, sold, valueColumn, alone.questions.includes('energy')], [[], [], null, true], other);
  }
  assert.deepEqual(pick('Import (kWh),Generated (kWh)'), [[2], [3]]); // holds the word rate
});

test('a running total that starts again each day is asked about, and solar export is not', () => {
  const file = (names, value, { days = 4, flip = false } = {}) => {
    const rows = Array.from({ length: days * 48 }, (_, i) =>
      `${pad(13 + Math.floor(i / 48))}/07/2025,${timeText(i % 48 * 30)},${value(i % 48, i)},${(i * 37 % 100) / 100}`);
    return suggest(table(`Date,Start time,${names}`, ...(flip ? rows.reverse() : rows))).questions;
  };
  const names = 'Export kWh,Import kWh';
  const solar = (slot) => Math.max(0, Math.round(1000 * Math.sin((slot - 14) / 20 * Math.PI)) / 1000);
  const soFar = (slot) => Array.from({ length: slot + 1 }, (_, s) => (s < 34 ? solar(s) : 0)).reduce((a, b) => a + b, 0).toFixed(3);
  for (const flip of [false, true]) {
    for (const value of [(slot) => (slot + 1) * 0.3, soFar, (slot) => ((slot + 47) % 48 + 1) * 0.3]) { // the last holds the day's total at 0:00
      const questions = file(names, value, { flip });
      assert.ok(questions.includes('runningTotal') && questions.includes('energy'));
    }
    assert.deepEqual(file(names, solar, { flip }), ['clock']);
    assert.deepEqual(file(names, (slot) => (slot >= 14 && slot < 34 ? 5 : 0), { flip }), ['clock']);
    assert.deepEqual(file(names, (slot) => (slot >= 46 ? 5 : 0), { flip }), ['clock']);
    assert.deepEqual(file(names, (slot) => 5 + slot / 10, { flip }), ['clock']); // does not go back to 0
    assert.deepEqual(file(names, (slot, i) => (i * 53 % 97) / 50, { flip }), ['clock']);
  }
  for (const name of ['Daily export kWh', 'Export today kWh', 'Export total to date kWh']) {
    assert.ok(file(`${name},Import kWh`, solar).includes('runningTotal'), name);
  }
});

test('a heading with two offsets, or local time with an offset, does not settle the clock', () => {
  for (const [name, asked] of [['Time (UTC+10/+11)', true], ['Local time (UTC+10)', true], ['Time (UTC+10 or UTC+11)', true],
    ['Local time (+10:00)', true], ['Time (UTC+10:00)', false]]) {
    for (const zone of [HOBART, 'Australia/Brisbane']) {
      const { mapping, questions } = suggest(table(`${name},kWh`, '13/07/2025 01:00,1', '13/07/2025 02:00,1'), zone);
      assert.equal(questions.includes('clock'), asked, name);
      assert.equal(mapping.clock.type, asked ? 'local' : 'fixed', name);
    }
  }
});

test('headings that number the intervals of a day', () => {
  const rows = wideDays('import').map(([day, values]) => `${dateText(day)},${values.join()}`);
  const numbers = (count) => Array.from({ length: count }, (_, i) => i + 1).join();
  const mapping = check([`Date,${numbers(48)}`, ...rows], { questions: ['clock', 'unit', 'energy'], expected: onlyImport });
  assert.deepEqual([mapping.layout, mapping.wide, mapping.timeMarks], ['wide', { firstColumn: 1, lastColumn: 48 }, 'start']);
  const source = table(`Date,${numbers(48)}`, ...rows);
  assert.deepEqual(readingsOf(convert(source, { ...mapping, timeMarks: 'end' }).nem12), onlyImport);
  for (const [count, length] of [[24, 60], [96, 15], [288, 5]]) {
    const file = table(`Date,${numbers(count)}`, `13/07/2025,${numbers(count).replace(/\d+/g, '0.1')}`);
    assert.deepEqual(convert(file, suggest(file).mapping).summary.lengths, [length]);
  }
  assert.equal(suggest(table(`Date,${numbers(47)}`, `13/07/2025,${numbers(47)}`)).mapping.layout, 'long');
});

test('a lone export column is suggested as export, also when it is negative', () => {
  const of = (name, ...amounts) => suggest(table(`Date,Start time,${name}`, ...amounts.map((value, h) => `13/07/2025,0${h}:00,${value}`)));
  for (const amounts of [[1, 2], [-1, -2]]) {
    const { mapping, questions } = of('Export kWh', ...amounts);
    assert.deepEqual([mapping.energy, questions.includes('energy')], [{ kind: 'columns', import: [], export: [2] }, true]);
  }
  assert.deepEqual(of('Export kWh', 1, -2).mapping.energy, { kind: 'signed', column: 2, positive: 'export' });
  assert.deepEqual(of('Grid kWh', 1, -2).mapping.energy, { kind: 'signed', column: 2, positive: 'import' });
});
