import test from 'node:test';
import assert from 'node:assert/strict';
import { isAurora } from '../site/js/aurora.js';
import { CONVERTER_CODES } from '../site/js/codes.js';
import { convert } from '../site/js/convert.js';
import { parseNem12 } from '../site/js/nem12.js';
import { clockChanges, describeClockFit, describeConversion, describeSentHours, downloadName, periodText } from '../site/js/page/conversion.js';
import {
  changeTimeColumn, changeZone, checkAnswers, columnUses, commaQuestion, energyCheck, energyKey, fieldOfError, fileDoubt, isAuroraMapping, mappingOf, midnightSample,
  numberColumns, startAnswers, startAuroraAnswers, timeHint, typesOf, usesPlace
} from '../site/js/page/convert-entry.js';
import { deriveConverter } from '../site/js/page/converter.js';
import { describeReadings } from '../site/js/page/meter-entry.js';
import { JOBS } from '../site/js/page/jobs.js';
import { dateText, direct, HOBART, readingsOf, table, timeText, usage } from './converter-data.js';
import { buildReadings, suggestRoles } from '../site/js/readings.js';
import { timeZone } from '../site/js/time.js';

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
  assert.deepEqual([...columnUses(long, answers).values()].sort(), ['Date', 'Power bought', 'Power sent', 'Time']);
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

test('solar at night is pointed out', () => {
  assert.equal(describeSentHours({ from: 9, to: 15, length: 6 }).isOdd, false);
  assert.equal(describeSentHours({ from: 21, to: 3, length: 6 }).isOdd, true);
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
  assert.ok(ids(twice, answers).includes('convert-date-in'));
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
