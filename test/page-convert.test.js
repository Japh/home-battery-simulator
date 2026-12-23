import test from 'node:test';
import assert from 'node:assert/strict';
import { isAurora } from '../site/js/aurora.js';
import { CONVERTER_CODES } from '../site/js/codes.js';
import { convert } from '../site/js/convert.js';
import { cellFlows } from '../site/js/detail.js';
import { parseNem12 } from '../site/js/nem12.js';
import { clockChanges, describeClockFit, describeConversion, downloadName, periodText } from '../site/js/page/conversion.js';
import {
  changeTimeColumn, changeZone, checkAnswers, columnsOf, commaQuestion, energyCheck, energyKey, fieldOfError, fileDoubt, isAuroraMapping, mappingOf, midnightSample,
  numberColumns, startAnswers, startAuroraAnswers, timeHint, typesOf, usesPlace
} from '../site/js/page/convert-entry.js';
import { previewColumns, setUse, tryOut, useOf, usesFor } from '../site/js/page/convert-columns.js';
import { keepOpen, questionsOf, workedOut } from '../site/js/page/convert-questions.js';
import { createExampleYear } from '../site/js/page/example-year.js';
import { STALE } from '../site/js/page/lane.js';
import { deriveConverter } from '../site/js/page/converter.js';
import { describeReadings } from '../site/js/page/meter-entry.js';
import { JOBS } from '../site/js/page/jobs.js';
import { dateText, direct, HOBART, readingsOf, table, timeText, usage } from './converter-data.js';
import { buildReadings, suggestRoles } from '../site/js/readings.js';
import { timeZone } from '../site/js/time.js';

const TASMANIA = { place: 'tas', zone: HOBART };
const SYDNEY = 'Australia/Sydney';
const { toLocal } = timeZone(HOBART);
const READINGS = usage('2025-06-20', '2025-06-27', 30);
const long = table('Date,Start,Import kWh,Export kWh', ...READINGS.map(({ start, import: a, export: b }) => `${dateText(toLocal(start))},${timeText(toLocal(start))},${a},${b}`));
const ids = (source, answers, options) => checkAnswers(source, answers, options).map(({ id }) => id);

test('the finished answers convert to the same readings as NEM12', () => {
  const answers = startAnswers(long, HOBART);
  if (answers.clock === null) answers.clock = 'local';
  if (answers.timeMarks === null) answers.timeMarks = 'start';
  answers.checked = energyKey(long, answers);
  assert.deepEqual(ids(long, answers), []);
  const { nem12 } = convert(long, mappingOf(long, answers, HOBART));
  assert.deepEqual(readingsOf(nem12), readingsOf(direct(READINGS)));
  assert.deepEqual([0, 1, 2, 3].map((index) => useOf(answers, index)), ['date', 'time-start', 'import', 'export']);
});

test('what the file does not say is asked, and a tick lasts only while the columns stay the same', () => {
  const vague = table('When,Peak,Other', ...Array.from({ length: 96 }, (_, i) => `0${1 + Math.floor(i / 48)}/02/2025 ${timeText(i * 30)},0.${i % 9},1`));
  const answers = startAnswers(vague, SYDNEY);
  const open = ids(vague, answers);
  for (const id of ['convert-order', 'convert-clock', 'convert-export', 'convert-unit']) assert.ok(open.includes(id), id);
  Object.assign(answers, { dateOrder: 'dmy', clock: 'local', timeMarks: 'start', import: [1], export: [2], unit: 'kWh', mustCheck: true });
  assert.deepEqual(ids(vague, answers), ['convert-checked']);
  answers.checked = energyKey(vague, answers);
  assert.deepEqual(ids(vague, answers), []);
  answers.export = [];
  answers.noExport = true;
  assert.deepEqual(ids(vague, answers), ['convert-checked']);
  answers.import = [0];
  assert.ok(ids(vague, answers).includes('convert-export')); // the time is not energy
  changeTimeColumn(answers, { dateColumn: 0 });
  assert.deepEqual([answers.timeMarks, answers.clock, answers.dateOrder], [null, null, null]);
});

test('running totals are noticed when their column is chosen', () => {
  let total = 1000;
  const source = table('Date,Time,Usage kWh,Register,Sent today', ...READINGS.map(({ start, import: used }, i) =>
    `${dateText(toLocal(start))},${timeText(toLocal(start))},${used + (i % 5) / 10},${(total += 0.3).toFixed(1)},${i % 7}`));
  const answers = startAnswers(source, HOBART);
  const confirmFor = (changes) => energyCheck(source, { ...answers, mustCheck: false, kind: 'columns', import: [2], export: [], ...changes }).confirm;
  assert.equal(confirmFor({}), '');
  assert.match(confirmFor({ import: [3] }), /use in each interval/);
  assert.match(confirmFor({ export: [4] }), /use in each interval/); // the name alone is enough
  assert.ok(numberColumns(source, answers).some(({ index }) => index === 3));
});

test('names that are also built-in properties are only names', () => {
  const names = ['__proto__', 'constructor', 'toString'];
  const source = table('Date,Time,Type,kWh', ...READINGS.slice(0, 48).flatMap(({ start }) => names.map((name) => `${dateText(toLocal(start))},${timeText(toLocal(start))},${name},0.5`)));
  const answers = { ...startAnswers(source, HOBART), kind: 'typed', typeColumn: 2, valueColumn: 3 };
  assert.deepEqual(typesOf(source, answers), names);
  assert.equal(ids(source, answers).filter((id) => id.startsWith('convert-role-')).length, 3);
  names.forEach((name) => answers.roles.set(name, 'separate'));
  assert.deepEqual(ids(source, answers).filter((id) => id.startsWith('convert-role-')), ['convert-role-0']); // nothing is bought
});

test('there is no clock to ask about in Queensland', () => {
  const answers = startAnswers(long, SYDNEY);
  answers.clock = null;
  changeZone(long, answers, 'Australia/Brisbane');
  assert.equal(answers.clock, 'local');
});

test('the first time in the file hints at what times mark', () => {
  assert.match(timeHint(long, startAnswers(long, HOBART)), /00:00, so it is probably the start\.$/);
});

test('every error of a conversion leads to a question', () => {
  const file = ['spreadsheet', 'not-text', 'empty-file', 'open-quote', 'mapping-incomplete']; // before any question, or never on the page
  for (const kind of ['columns', 'signed', 'typed']) {
    const answers = { kind, layout: 'long', dateIn: 'two' };
    for (const code of CONVERTER_CODES.errors.filter((one) => !file.includes(one))) assert.ok(fieldOfError({ code, details: { reason: 'value' } }, answers), code);
    for (const reason of CONVERTER_CODES.reasons) assert.ok(fieldOfError({ code: 'bad-row', details: { reason } }, answers), reason);
  }
});

test('Aurora files need no answers, and other answers make them ordinary files', () => {
  const source = table('Date,Time Start,Time End,Tariff,kWh', '01/07/2025,00:00,00:30,T93OFFPEAK,0.5', '01/07/2025,00:00,00:30,T140,0');
  assert.ok(isAurora(source));
  const answers = startAuroraAnswers(source);
  assert.deepEqual(ids(source, answers, { aurora: true }), []);
  assert.deepEqual(ids(source, answers, { aurora: true, datesUnsure: true }), ['convert-dates']);
  assert.equal(isAuroraMapping(source, mappingOf(source, answers, HOBART)), true);
  assert.equal(isAuroraMapping(source, mappingOf(source, { ...answers, timeMarks: 'end' }, HOBART)), false);
});

test('the preview shows both clock changes', () => {
  const year = [timeZone(SYDNEY).fromLocal(Date.parse('2025-01-01') / 60000)[0], timeZone(SYDNEY).fromLocal(Date.parse('2026-01-01') / 60000)[0]];
  assert.deepEqual(clockChanges(SYDNEY, ...year).map(({ instant, forward }) => [new Date(instant * 60000).toISOString(), forward]),
    [['2025-04-05T16:00:00.000Z', false], ['2025-10-04T16:00:00.000Z', true]]);
  assert.deepEqual(clockChanges('Australia/Brisbane', ...year), []);
  const readings = usage('2025-04-04', '2025-04-08', 30);
  const data = parseNem12(direct(readings));
  const { views } = describeConversion(data, { summary: { start: readings[0].start, end: readings.at(-1).start + 30 }, preview: readings.slice(0, 10) }, HOBART);
  assert.deepEqual(views.map(({ kind, rows }) => [kind, rows.length]), [['start', 6], ['back', 6]]);
  const known = new Map(readings.map((reading) => [reading.start, reading.import]));
  for (const row of views[1].rows) assert.equal(row.import, known.get(row.start));
});

test('a download is named after its file', () => {
  assert.equal(downloadName('my.home.csv'), 'my.home-nem12.csv');
  assert.equal(downloadName('.csv'), 'meter-data-nem12.csv');
});

test('the jobs of the worker', async () => {
  const read = (text) => JOBS.get('read')({ id: 1, file: { text: async () => text }, zone: HOBART });
  assert.equal((await read(direct(READINGS))).kind, 'nem12');
  const other = await read('Date,Time,kWh\n01/07/2025,00:00,0.5\n');
  assert.deepEqual([other.kind, other.aurora], ['table', false]);
  await assert.rejects(read('%PDF-1.7 text'), { code: 'not-text' });
  await assert.rejects(read(''), { code: 'empty-file' });
  await assert.rejects(async () => JOBS.get('convert')({ id: 2, table: null, mapping: {}, aurora: false, dates: null }), RangeError);
});

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => i * 30);
const DAYS = Array.from({ length: 28 }, (_, i) => `${String(i + 1).padStart(2, '0')}/01/2025`);

test('the decimal mark comes from the columns that are used', () => {
  const source = table('Date;Time;Reading kWh;Netz', ...DAYS.flatMap((day) => HALF_HOURS.map((at, i) => `${day};${timeText(at)};${i % 5};0,${10 + i}`)));
  const answers = startAnswers(source, 'Australia/Brisbane');
  Object.assign(answers, { kind: 'columns', import: [3], export: [], noExport: true, timeMarks: 'start', unit: 'kWh' });
  assert.equal(mappingOf(source, answers, 'Australia/Brisbane').decimal, ',');
  assert.ok(convert(source, mappingOf(source, answers, 'Australia/Brisbane')).summary.import > 0);
  answers.import = [2];
  assert.equal(mappingOf(source, answers, 'Australia/Brisbane').decimal, '.');
});

test('a comma that may separate thousands or decimals is asked about, and nothing is chosen', () => {
  const brisbane = 'Australia/Brisbane';
  const lines = DAYS.flatMap((day) => HALF_HOURS.map((at, i) => `${day};${timeText(at)};${i % 4 ? 250 : '1,234'};${i % 4 ? 250 : '1,234.5'};${i % 5}`));
  const source = table('Date;Time;Used Wh;Grid Wh;Sent Wh', ...lines);
  const answers = Object.assign(startAnswers(source, brisbane), { kind: 'columns', import: [2], export: [4], timeMarks: 'start', unit: 'Wh', mustCheck: false });
  assert.deepEqual(checkAnswers(source, answers).map(({ id, text }) => [id, text]), [['convert-comma', 'Say what the comma in 1,234 means.']]);
  assert.deepEqual(commaQuestion(source, answers).options, [['thousands', 'Thousands: 1234'], ['decimal', 'A decimal point: 1.234']]);
  const converter = { table: source, answers, aurora: false, dates: null, datesUnsure: false, result: null };
  assert.equal(deriveConverter({ converter, meter: { zone: brisbane } }).mapping, null);
  const perDay = (comma) => {
    answers.comma = comma;
    assert.deepEqual(ids(source, answers), []);
    return Number((convert(source, mappingOf(source, answers, brisbane)).summary.import / DAYS.length).toFixed(6));
  };
  assert.equal(perDay('thousands'), (12 * 1234 + 36 * 250) / 1000);
  assert.equal(perDay('decimal'), (12 * 1.234 + 36 * 250) / 1000);
  // Other columns may leave no doubt, and then the answer does not count.
  answers.import = [3];
  assert.equal(commaQuestion(source, answers).options, null);
  assert.equal(mappingOf(source, answers, brisbane).decimal, '.');
});

test('there is nothing to have checked before a column is chosen', () => {
  const source = table('Date,Time,Used kWh,Sent kWh', ...DAYS.flatMap((day) => HALF_HOURS.map((at, i) => `${day},${timeText(at)},0.${i % 7},0.${i % 5}`)));
  const answers = { ...startAnswers(source, HOBART), mustCheck: true, clock: 'local', timeMarks: 'start' };
  assert.equal(energyCheck(source, answers).confirm, 'I have checked these');
  for (const none of [{ kind: 'columns', import: [], export: [] }, { kind: 'signed', signedColumn: null }, { kind: 'typed', valueColumn: null }]) {
    assert.deepEqual(energyCheck(source, { ...answers, ...none }), { text: '', confirm: '' });
    assert.ok(!ids(source, { ...answers, ...none }).includes('convert-checked'));
  }
});

test('dates are not said to be corrected before the person says which day is right', () => {
  const source = table('Date,Time Start,Time End,Tariff,kWh', '01/07/2025,00:00,00:30,T93OFFPEAK,0.5', '01/07/2025,00:00,00:30,T140,0');
  const said = (converter) => {
    const state = { converter: { table: source, answers: startAuroraAnswers(source), aurora: true, result: null, ...converter }, meter: { zone: HOBART } };
    state.converter.result = { key: deriveConverter(state).key, value: { datesMoved: true } };
    return deriveConverter(state).datesCorrected;
  };
  assert.equal(said({ dates: null, datesUnsure: true }), false);
  assert.equal(said({ dates: 'utc', datesUnsure: true }), true);
  assert.equal(said({ dates: null, datesUnsure: false }), true);
});

test('a wide file with end times is asked about midnight', () => {
  const headings = HALF_HOURS.map((at) => timeText((at + 30) % 1440));
  const source = table(['Date', ...headings].join(), ...DAYS.slice(0, 5).map((day) => [day, ...HALF_HOURS.map(() => '0.5')].join()));
  const answers = { ...startAnswers(source, SYDNEY), timeMarks: 'end' };
  assert.deepEqual(midnightSample(source, answers), { day: '1 January', before: '31 December' });
  const late = table(['Date', ...HALF_HOURS.map((at) => (at === 1410 ? '24:00' : timeText(at + 30)))].join(), ...DAYS.slice(0, 5).map((day) => [day, ...HALF_HOURS.map(() => '0.5')].join()));
  assert.equal(midnightSample(late, { ...startAnswers(late, SYDNEY), timeMarks: 'end' }), null); // 24:00 can only be one thing
});

test('nothing is said about daylight saving without readings around the change', () => {
  const zone = SYDNEY;
  const fit = (keep) => {
    const readings = usage('2025-04-01', '2025-04-12', 30, zone).filter(({ start }) => keep(new Date(start * 60000).toISOString()));
    const data = parseNem12(direct(readings));
    const { views } = describeConversion(data, { summary: { start: readings[0].start, end: readings.at(-1).start + 30 }, preview: readings.slice(0, 10) }, zone);
    return describeClockFit({ views, issues: [], clock: 'local' }, zone);
  };
  assert.match(fit(() => true).text, /this looks right/);
  assert.equal(fit((time) => time < '2025-04-04' || time > '2025-04-08'), null);
  assert.equal(fit((time) => time < '2025-04-05T15:00' || time > '2025-04-05T17:00'), null);
});

test('daily totals are refused at once, and other files without times are not taken for joined ones', async () => {
  const read = (text) => JOBS.get('read')({ id: 1, file: { text: async () => text }, zone: SYDNEY });
  await assert.rejects(read(['Date,kWh', ...DAYS.map((day) => `${day},12.5`)].join('\n')), { code: 'no-times' });
  // A day of readings in each row, under headings that say nothing.
  const wide = ['Date', ...HALF_HOURS.map((_, i) => `R${i}`)].join();
  assert.equal((await read([wide, ...DAYS.map((day) => [day, ...HALF_HOURS.map(() => '0.5')].join())].join('\n'))).kind, 'table');
  const twice = table('Date,Flow,kWh', ...DAYS.flatMap((day) => [`${day},Peak,3`, `${day},Offpeak,4`]));
  const answers = startAnswers(twice, SYDNEY);
  assert.equal(answers.dateIn, null);
  assert.ok(ids(twice, answers).includes('convert-time'));
  assert.equal(fileDoubt(twice, answers), 'no-times');
});

test('a file that is not meter data is noticed', () => {
  const doubt = (...lines) => {
    const source = table(...lines);
    return fileDoubt(source, startAnswers(source, SYDNEY));
  };
  assert.equal(doubt('hello,world', 'this,is not'), 'no-dates');
  assert.equal(doubt('Date,Time,Note', '01/02/2025,00:00,fine', '01/02/2025,00:30,fine'), 'no-numbers');
  assert.equal(fileDoubt(long, startAnswers(long, HOBART)), null);
});

test('without a worker, a slow file that was given up on cannot take the place of a later one', async () => {
  let finishSlow;
  const slow = { text: () => new Promise((resolve) => { finishSlow = () => resolve('Date,Time,kWh\n01/07/2025,00:00,9\n'); }) };
  const first = JOBS.get('read')({ id: 11, file: slow, zone: HOBART });
  const lines = READINGS.map(({ start, import: a, export: b }) => `${dateText(toLocal(start))},${timeText(toLocal(start))},${a},${b}`);
  const text = ['Date,Start,Import kWh,Export kWh', ...lines].join('\n');
  const { table: later } = await JOBS.get('read')({ id: 12, file: { text: async () => text }, zone: HOBART });
  finishSlow();
  await first;
  const answers = { ...startAnswers(later, HOBART), clock: 'local', timeMarks: 'start' };
  const result = JOBS.get('convert')({ id: 12, table: null, mapping: mappingOf(later, answers, HOBART), aurora: false, dates: null });
  assert.deepEqual(readingsOf(result.nem12), readingsOf(direct(READINGS)));
});

test('the dates of an Aurora file stay corrected while that still fits', () => {
  const source = table('Date,Time Start,Time End,Tariff,kWh', '01/07/2025,00:00,00:30,T93OFFPEAK,0.5', '01/07/2025,00:00,00:30,T140,0');
  const converter = { table: source, answers: startAuroraAnswers(source), aurora: true, dates: 'utc', datesUnsure: true, result: null };
  const derived = (zone = HOBART) => deriveConverter({ converter, meter: { zone } });
  assert.equal(derived().aurora, true);
  converter.answers.unit = 'Wh';
  assert.equal(derived().aurora, true);
  // Elsewhere it cannot be corrected, so there is nothing to ask about it either.
  converter.dates = null;
  assert.deepEqual(derived().problems.map(({ id }) => id), ['convert-dates']);
  assert.deepEqual([derived(SYDNEY).aurora, derived(SYDNEY).problems], [false, []]);
});

test('another place gives another conversion, unless the times are on a fixed clock', () => {
  const answers = { ...startAnswers(long, HOBART), clock: 'local', timeMarks: 'start' };
  answers.checked = energyKey(long, answers);
  assert.equal(usesPlace(long, answers), true);
  assert.equal(usesPlace(long, { ...answers, clock: 'standard' }), true);
  assert.equal(usesPlace(long, { ...answers, clock: 'fixed', offsetMinutes: 600 }), false);
  const converter = { table: long, answers, aurora: false, dates: null, datesUnsure: false, result: null };
  const { key } = deriveConverter({ converter, meter: { zone: HOBART } });
  converter.result = { key, value: {} };
  assert.ok(deriveConverter({ converter, meter: { zone: HOBART } }).value);
  assert.equal(deriveConverter({ converter, meter: { zone: 'Australia/Adelaide' } }).value, null);
});

test('the converter and step 1 name the same period', () => {
  const zone = 'Australia/Adelaide';
  // The clock of the file is UTC+10, so its days do not start at local midnight.
  const readings = usage('2025-06-20', '2025-06-27', 30, 'Australia/Brisbane');
  // Power sent starts two days later, which shortens the time that is used.
  const data = parseNem12(direct(readings));
  const { days } = data.channels.find(({ direction }) => direction === 'export');
  [...days.keys()].slice(0, 2).forEach((day) => days.delete(day));
  const value = { data, ...describeConversion(data, { summary: { start: readings[0].start, end: readings.at(-1).start + 30 }, preview: readings.slice(0, 10) }, zone) };
  const built = buildReadings(data, { nmi: null, roles: suggestRoles(data.channels), noExport: 'none' });
  assert.equal(describeReadings({ ...built, offsetMinutes: data.offsetMinutes, zone }).split(', every')[0], periodText(value, zone));
  assert.equal(periodText(value, zone), '22 Jun to 26 Jun 2025');
});

// ---- The choosers above the columns

const BRISBANE = 'Australia/Brisbane';
const EMPTY = { dateColumn: null, dateIn: 'two', timeColumn: null, kind: 'columns', import: [], export: [], signedColumn: null, typeColumn: null, valueColumn: null };
const cells = DAYS.flatMap((day) => HALF_HOURS.map((at, i) => [day, timeText(at), timeText((at + 30) % 1440), `0.${i % 7}`, `0.${i % 5}`, i % 3 ? '0.4' : '-0.2', i % 2 ? 'Solar' : 'Use', 'A']));
const many = table('Date,From,To,Used,Fed,Net,Kind,Quality', ...cells.map((row) => row.join()));

test('the choosers alone can express every kind of file, and give the mapping that the answers give', () => {
  const settled = { ...startAnswers(many, BRISBANE), clock: 'local', timeMarks: 'start', unit: 'kWh', qualityColumn: null, noExport: false, positive: 'import' };
  const cases = [
    [[[0, 'date'], [1, 'time-start'], [3, 'import'], [4, 'export']], { timeColumn: 1, import: [3], export: [4] }],
    [[[0, 'date'], [2, 'time-end'], [4, 'import'], [3, 'import'], [5, 'export']], { timeColumn: 2, timeMarks: 'end', import: [3, 4], export: [5] }],
    [[[0, 'joined-end'], [5, 'signed']], { dateIn: 'one', timeMarks: 'end', kind: 'signed', signedColumn: 5 }],
    [[[0, 'date'], [1, 'time-start'], [6, 'type'], [3, 'value-Wh'], [7, 'quality']], { timeColumn: 1, kind: 'typed', typeColumn: 6, valueColumn: 3, unit: 'Wh', qualityColumn: 7 }]
  ];
  for (const [uses, expected] of cases) {
    const chosen = { ...settled, ...structuredClone(EMPTY) };
    for (const [index, use] of uses) {
      setUse(chosen, index, use);
      assert.equal(useOf(chosen, index), use);
      assert.ok(usesFor(chosen, use).flatMap(([, list]) => list).some(([one]) => one === use), use);
    }
    chosen.clock = 'local'; // asked again when the times are in another column
    assert.deepEqual(mappingOf(many, chosen, BRISBANE), mappingOf(many, { ...settled, ...EMPTY, dateColumn: 0, ...expected }, BRISBANE));
    // Nothing is in use that no chooser shows.
    assert.deepEqual(columnsOf(many, chosen).map(({ index }) => index).filter((index) => useOf(chosen, index) !== 'none'), uses.map(([index]) => index).sort());
  }
});

test('a column has one use, and moving a use leaves nothing behind', () => {
  const answers = { ...startAnswers(many, BRISBANE), ...structuredClone(EMPTY), unit: 'kWh', clock: 'local' };
  for (const [index, use] of [[0, 'joined-start'], [3, 'import'], [4, 'import'], [4, 'export']]) setUse(answers, index, use);
  assert.deepEqual([answers.import, answers.export], [[3], [4]]);
  setUse(answers, 1, 'time-end'); // the date stays where it is
  assert.deepEqual([useOf(answers, 0), useOf(answers, 1), answers.clock], ['date', 'time-end', null]); // another clock, perhaps
  answers.clock = 'standard';
  setUse(answers, 1, 'time-start'); // the same column, so the same clock
  assert.deepEqual([answers.clock, answers.timeMarks], ['standard', 'start']);
  setUse(answers, 3, 'none');
  assert.ok(ids(many, answers).includes('convert-import'));
  setUse(answers, 3, 'import');
  setUse(answers, 4, 'none');
  setUse(answers, 6, 'type'); // the only column of power holds the readings
  assert.deepEqual([answers.kind, answers.valueColumn, useOf(answers, 3)], ['typed', 3, 'value-kWh']);
  setUse(answers, 0, 'none');
  assert.ok(ids(many, answers).includes('convert-date'));
});

test('going through the choices of a list with the keys takes nothing away from other columns', () => {
  const answers = { ...startAnswers(many, BRISBANE), ...structuredClone(EMPTY), unit: 'kWh', clock: 'local', timeMarks: 'start', qualityColumn: null };
  for (const [index, use] of [[0, 'date'], [1, 'time-start'], [6, 'type'], [3, 'value-kWh']]) setUse(answers, index, use);
  answers.clock = 'standard';
  const converter = { answers, trial: null, dates: null, opened: new Set(['convert-clock']) };
  const start = structuredClone(answers);
  for (const [use] of usesFor(answers, 'type').flatMap(([, list]) => list)) tryOut(converter, 'convert-column-6', () => setUse(answers, 6, use));
  assert.notDeepEqual(answers, start);
  tryOut(converter, 'convert-column-6', () => setUse(answers, 6, 'type'));
  assert.deepEqual(answers, start);
  // A question that came up on the way is gone as well.
  converter.opened.add('convert-value');
  tryOut(converter, 'convert-column-6', () => setUse(answers, 6, 'type'));
  assert.deepEqual([...converter.opened], ['convert-clock']);
  // Something else was changed in between, and that stays.
  tryOut(converter, 'convert-column-6', () => setUse(answers, 6, 'none'));
  answers.unit = 'Wh';
  tryOut(converter, 'convert-column-6', () => setUse(answers, 6, 'type'));
  assert.equal(answers.unit, 'Wh');
});

test('the readings of a whole day are one column, and columns without a use are put away', () => {
  const source = table(['NMI', 'Date', ...HALF_HOURS.map(timeText), 'Note'].join(), ...DAYS.slice(0, 5).map((day) => ['X1', day, ...HALF_HOURS.map(() => '0.5'), 'ok'].join()));
  const answers = startAnswers(source, SYDNEY);
  const names = (list) => list.map(({ name }) => name);
  assert.deepEqual(names(previewColumns(columnsOf(source, answers), answers).shown), ['NMI', 'Date', '00:00 to 23:30', 'Note']);
  setUse(answers, 0, 'type');
  assert.deepEqual([answers.kind, answers.typeColumn], ['typed', 0]);
  const more = table(['Date', 'Time', ...Array.from({ length: 30 }, (_, i) => `N${i}`), 'Used kWh', 'Sent kWh'].join(), ...cells.map(([day, time]) => [day, time, ...Array(30).fill('x'), '1', '2'].join()));
  const found = { ...startAnswers(more, SYDNEY), kind: 'columns', import: [32], export: [33] };
  const { shown, hidden } = previewColumns(columnsOf(more, found), found);
  assert.deepEqual([names(shown), hidden.length], [['Date', 'Time', 'Used kWh', 'Sent kWh'], 30]);
  assert.equal(previewColumns(columnsOf(more, found), found, { kept: new Set([5]) }).shown.length, 5);
  assert.equal(previewColumns(columnsOf(more, found), found, { all: true }).hidden.length, 0);
  // Of a very wide file not all is shown, but always what is in use.
  const names400 = columnsOf(table(Array.from({ length: 400 }, (_, i) => `C${i}`).join(), Array(400).fill('1').join()), { headerLine: '1' });
  const far = { ...found, dateColumn: 0, timeColumn: 1, import: [398], export: [399] };
  for (const all of [false, true]) {
    const { shown: some, hidden: rest, most } = previewColumns(names400, far, { all });
    assert.ok([0, 1, 398, 399].every((index) => some.some((one) => one.index === index)));
    assert.deepEqual([some.length, rest.length, most], all ? [300, 100, 300] : [4, 396, 300]);
  }
  // A column among the readings with another use can be seen and changed.
  assert.ok(previewColumns(columnsOf(source, answers), { ...answers, qualityColumn: 9 }).shown.some(({ index }) => index === 9));
});

test('only what is open is asked, it stays once asked, and the rest is summed up', () => {
  const answers = startAnswers(long, HOBART);
  const converter = { table: long, answers, aurora: false, opened: new Set(), midnight: null };
  const asked = () => {
    keepOpen(converter, checkAnswers(long, answers));
    return questionsOf(converter, { aurora: false });
  };
  const first = asked();
  assert.ok(first.includes('clock'));
  Object.assign(answers, { clock: 'local', timeMarks: 'start' });
  answers.checked = energyKey(long, answers);
  assert.deepEqual(ids(long, answers), []);
  assert.deepEqual(asked(), first);
  setUse(answers, 2, 'none');
  assert.ok(asked().includes('energy'));
  assert.match(workedOut(converter, asked(), TASMANIA).join(', '), /^one reading in each row, names in row 1/);
  const aurora = { table: long, answers, aurora: true, opened: new Set() };
  keepOpen(aurora, []);
  assert.deepEqual(questionsOf(aurora, { aurora: true }), []);
});

test('the example year has a picture, and the battery takes away most of the evening', () => {
  const picture = JOBS.get('exampleYear')();
  assert.deepEqual([picture.count, picture.slots], [365, 48]);
  const evening = (side) => picture.why.reduce((sum, _, cell) => sum + (cell % 48 >= 34 && cell % 48 < 44 ? cellFlows(picture, side, cell)[0] : 0), 0);
  assert.ok(evening('with') < evening('without') / 2);
});

test('the example year is asked for once, after the start is there, and a failure leaves no picture to wait for', async () => {
  for (const [outcome, picture, failed, told] of [[{ result: 'picture' }, 'picture', false, 1], [{ error: new Error() }, null, true, 1], [STALE, null, false, 0]]) {
    const waiting = [];
    let runs = 0;
    let calls = 0;
    const lane = { run: async () => { runs += 1; return outcome; }, stop() {} };
    const year = createExampleYear(lane, () => { calls += 1; }, (work) => waiting.push(work));
    year();
    assert.deepEqual([runs, waiting.length, year().picture, year().failed], [0, 1, null, false]);
    await waiting[0]();
    assert.deepEqual([year().picture, year().failed, runs, calls, waiting.length], [picture, failed, 1, told, 1]);
  }
});
