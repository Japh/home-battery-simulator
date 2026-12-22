// The converter's questions: what to ask, what is still missing, and the answers as a mapping for convert().
// docs/METHOD.md, section 10. Every problem is { id, text, link }, where id is the field's.
//
// Answers use null for a question that is still open. Columns are indexes from 0.

import { auroraMapping } from '../aurora.js';
import { DECIMAL_MARKS, findDecimal, intervalNumbers, isBlank, readDate, readHeadings, readNumber, readRowTime, splitDateTime } from '../cells.js';
import { suggestMapping } from '../convert.js';
import { DAY } from '../time.js';
import { guessDateOrder } from '../suggest.js';
import { looksLikeRunningTotal } from '../suggest-energy.js';
import { clockTime, date } from './format.js';
import { hasDaylightSaving } from './places.js';
import { questionText } from './words.js';

const MOST_TYPES = 20; // to ask about
const SAMPLE = 200; // rows
const PER_DAY = [24, 48, 96, 288]; // readings
export const ASK_QUALITY = 'ask';

// Results worked out from every row, kept because the page asks again after each change.
const results = new WeakMap(); // table -> Map: key -> result
function once(table, key, work) {
  if (!results.has(table)) results.set(table, new Map());
  const known = results.get(table);
  if (!known.has(key)) known.set(key, work());
  return known.get(key);
}

export function startAnswers(table, zone, { mapping, questions } = suggestMapping(table, zone)) {
  const asked = (name) => questions.includes(name);
  const { energy } = mapping;
  const all = energy.kind === 'typed' && energy.typeColumn === null; // a wide file with only one flow
  return {
    headerLine: String(mapping.headerRow === null ? 0 : table.lines[mapping.headerRow]),
    layout: mapping.layout,
    dateIn: mapping.layout === 'wide' || mapping.timeColumn !== null ? 'two' : asked('timeColumn') ? null : 'one',
    dateColumn: mapping.dateColumn, timeColumn: mapping.timeColumn,
    timeMarks: asked('timeMarks') ? null : mapping.timeMarks,
    midnight: null,
    dateOrder: asked('dateOrder') ? null : mapping.dateOrder,
    clock: asked('clock') ? null : mapping.clock.type,
    offsetMinutes: mapping.clock.type === 'fixed' && !asked('clock') ? mapping.clock.offsetMinutes : null,
    kind: all ? 'all' : energy.kind,
    import: energy.import ?? [], export: energy.export ?? [], noExport: false,
    signedColumn: energy.kind === 'signed' ? energy.column : null, positive: energy.kind === 'signed' && !asked('energy') ? energy.positive : null,
    typeColumn: energy.typeColumn ?? null, valueColumn: energy.valueColumn ?? null, roles: new Map(all ? [] : energy.roles ?? []),
    firstColumn: mapping.wide?.firstColumn ?? null, lastColumn: mapping.wide?.lastColumn ?? null,
    comma: null, // 'thousands' or 'decimal', asked only if commaQuestion() has options
    unit: asked('unit') ? null : mapping.unit,
    qualityColumn: asked('quality') ? ASK_QUALITY : mapping.qualityColumn,
    mustCheck: asked('energy') || asked('roles'), // the energy columns or types are only a guess
    checked: null // the energyKey() that the person has said is right
  };
}

// What looks wrong with a whole file before any question is answered: 'no-dates', 'no-numbers', 'no-times', or null.
export function fileDoubt(table, answers) {
  if (answers.dateColumn === null) return 'no-dates';
  if (answers.layout === 'wide') return null;
  const first = firstRowOf(table, answers);
  const hasNumbers = columnsOf(table, answers).some(({ index }) => index !== answers.dateColumn && index !== answers.timeColumn
    && table.rows.slice(first, first + SAMPLE).some((row) => !isBlank(row[index] ?? '') && DECIMAL_MARKS.some((mark) => readNumber(row[index], mark) !== null)));
  if (!hasNumbers) return 'no-numbers';
  return answers.dateIn === null ? 'no-times' : null;
}

// One row for each day and no times: there is nothing to choose that could make the file useful. A row with many
// numbers may still be a day of readings under headings that are not known here.
export function hasDailyTotals(table, { mapping: { headerRow, layout, dateColumn }, questions }) {
  if (layout !== 'long' || dateColumn === null || !questions.includes('timeColumn')) return false;
  const rows = table.rows.slice((headerRow ?? -1) + 1);
  const dates = rows.map((row) => row[dateColumn] ?? '').filter((text) => ['dmy', 'mdy', 'ymd'].some((order) => readDate(splitDateTime(text)[0], order) !== null));
  const mostNumbers = rows.slice(0, SAMPLE).reduce((most, row) => Math.max(most, row.filter((text, c) => c !== dateColumn && !isBlank(text) && readNumber(text, '.') !== null).length), 0);
  return dates.length > 1 && new Set(dates).size === dates.length && mostNumbers < PER_DAY[0];
}

export const startAuroraAnswers = (table) => startAnswers(table, '', { mapping: auroraMapping(table), questions: [] });

// The row of column names: its index, null for none, or -1 if the file has nothing on that line.
export function headerRowOf(table, { headerLine }) {
  const text = headerLine.trim();
  if (!/^\d{1,7}$/.test(text)) return -1;
  return Number(text) === 0 ? null : table.lines.indexOf(Number(text));
}

const firstRowOf = (table, answers) => (headerRowOf(table, answers) ?? -1) + 1;

// { index, name } for each column.
export function columnsOf(table, answers) {
  const names = table.rows[headerRowOf(table, answers)] ?? [];
  const width = once(table, 'width', () => table.rows.slice(0, SAMPLE).reduce((most, row) => Math.max(most, row.length), 0));
  return Array.from({ length: width }, (_, index) => ({ index, name: names[index] || `Column ${index + 1}` }));
}

// Columns with numbers in them, to choose the energy from. Those already chosen are always there.
export function numberColumns(table, answers) {
  const first = firstRowOf(table, answers);
  const chosen = [...answers.import, ...answers.export, answers.signedColumn, answers.valueColumn];
  const used = [answers.dateColumn, answers.dateIn === 'two' ? answers.timeColumn : null];
  const isNumber = once(table, `numbers ${first}`, () => columnsOf(table, answers).map(({ index }) => {
    const cells = table.rows.slice(first, first + SAMPLE).map((row) => row[index] ?? '').filter((text) => !isBlank(text));
    return cells.length === 0 || cells.filter((text) => readNumber(text, '.') !== null || readNumber(text, ',') !== null).length >= cells.length * 0.8;
  }));
  return columnsOf(table, answers).filter(({ index }) => chosen.includes(index) || (isNumber[index] && !used.includes(index)));
}

function dateTexts(table, answers) {
  const { dateColumn } = answers;
  const first = firstRowOf(table, answers);
  return once(table, `dates ${dateColumn} ${first}`, () => [...new Set(table.rows.slice(first).map((row) => splitDateTime(row[dateColumn] ?? '')[0]))]);
}

// { dateOrder, sample, options }: options are the two dates a text could mean, or null if there is no doubt.
export function dateQuestion(table, answers) {
  const { dateColumn } = answers;
  if (dateColumn === null) return { dateOrder: null, options: null };
  return once(table, `order ${dateColumn} ${firstRowOf(table, answers)}`, () => {
    const texts = dateTexts(table, answers);
    const { dateOrder, sure } = guessDateOrder(texts);
    if (sure) return { dateOrder, options: null };
    const sample = texts.find((text) => readDate(text, 'dmy') !== readDate(text, 'mdy'));
    return { dateOrder: null, sample, options: ['dmy', 'mdy'].map((order) => ({ order, name: date(readDate(sample, order) * DAY) })) };
  });
}

const timeTextOf = (row, { dateIn, dateColumn, timeColumn }) => (dateIn === 'one' ? splitDateTime(row[dateColumn] ?? '')[1] : row[timeColumn] ?? '');

// The first time in the file and whether that makes it more likely to be a start or an end.
export function timeHint(table, answers) {
  let text;
  let time;
  if (answers.layout === 'wide') {
    text = table.rows[headerRowOf(table, answers)]?.[answers.firstColumn] ?? '';
    time = readRowTime(text, 'start');
  } else {
    const rows = table.rows.slice(firstRowOf(table, answers));
    const times = [rows[0], rows.at(-1)].map((row) => row && readRowTime(timeTextOf(row, answers), 'start'));
    const order = dateQuestion(table, answers).dateOrder ?? 'dmy';
    const days = [rows[0], rows.at(-1)].map((row) => row && readDate(splitDateTime(row[answers.dateColumn] ?? '')[0], order));
    const last = days[1] !== null && days[1] < days[0]; // the newest reading comes first
    time = times[last ? 1 : 0];
    text = timeTextOf((last ? rows.at(-1) : rows[0]) ?? [], answers);
  }
  if (!time || time.minutes > 60) return '';
  return `The first time in the file is ${text}, so it is probably the ${time.minutes === 0 ? 'start' : 'end'}.`;
}

// Do the times say which clock they use, as 2025-03-04T00:30+10:00 does?
export function hasOwnClock(table, answers) {
  if (answers.layout === 'wide' || answers.dateColumn === null || (answers.dateIn === 'two' && answers.timeColumn === null)) return false;
  const first = firstRowOf(table, answers);
  return once(table, `clock ${answers.dateIn} ${answers.dateColumn} ${answers.timeColumn} ${first}`, () => {
    const times = table.rows.slice(first).map((row) => readRowTime(timeTextOf(row, answers), 'start')).filter(Boolean);
    return times.length > 0 && times.every(({ offset }) => offset !== null);
  });
}

// The different texts in the column that says which is which, on rows with a date.
export function typesOf(table, answers) {
  if (answers.typeColumn === null) return [];
  const first = firstRowOf(table, answers);
  return once(table, `types ${answers.typeColumn} ${answers.dateColumn} ${first}`, () => {
    const isDated = new Map(dateTexts(table, answers).map((text) => [text, ['dmy', 'mdy', 'ymd'].some((order) => readDate(text, order) !== null)]));
    return [...new Set(table.rows.slice(first).filter((row) => isDated.get(splitDateTime(row[answers.dateColumn] ?? '')[0]))
      .map((row) => row[answers.typeColumn] ?? ''))];
  });
}

const intervalCount = ({ firstColumn, lastColumn }) => (firstColumn === null || lastColumn === null ? null : lastColumn - firstColumn + 1);

// "48 columns, so each reading covers 30 minutes, starting at 12 am."
export function wideText(table, answers) {
  const count = intervalCount(answers);
  if (!PER_DAY.includes(count)) return '';
  const names = (table.rows[headerRowOf(table, answers)] ?? []).slice(answers.firstColumn, answers.lastColumn + 1);
  const time = readHeadings(names, 'start')[0];
  const start = intervalNumbers(names) || !time ? '' : `, starting at ${clockTime(answers.timeMarks === 'end' ? (time.minutes - DAY / count + DAY) % DAY : time.minutes)}`;
  return `${count} columns, so each reading covers ${DAY / count} minutes${start}.`;
}

function energyOf(answers, table) {
  const wide = answers.layout === 'wide';
  if (answers.kind === 'columns') return { kind: 'columns', import: answers.import, export: answers.export };
  if (answers.kind === 'signed') return { kind: 'signed', column: wide ? null : answers.signedColumn, positive: answers.positive };
  if (answers.kind === 'all') return { kind: 'typed', valueColumn: null, typeColumn: null, roles: new Map([['', 'import']]) };
  const roles = new Map(typesOf(table, answers).map((type) => [type, answers.roles.get(type) ?? null]));
  return { kind: 'typed', valueColumn: wide ? null : answers.valueColumn, typeColumn: answers.typeColumn, roles };
}

const plain = (energy) => ({ ...energy, roles: energy.roles && [...energy.roles] });

// Stands for the energy answers, to tell whether they changed after the person checked them.
export const energyKey = (table, answers) => JSON.stringify([answers.layout, answers.firstColumn, answers.lastColumn, plain(energyOf(answers, table))]);

function valueColumnsOf(answers) {
  if (answers.layout === 'wide') return Array.from({ length: Math.max(intervalCount(answers) ?? 0, 0) }, (_, i) => answers.firstColumn + i);
  if (answers.kind === 'columns') return [...answers.import, ...answers.export];
  return [answers.kind === 'signed' ? answers.signedColumn : answers.valueColumn].filter((column) => column !== null);
}

// { decimal, sample, options }: options are the two things the comma in the sample could mean, or null if there is no doubt.
export function commaQuestion(table, answers) {
  const columns = valueColumnsOf(answers);
  const first = firstRowOf(table, answers);
  return once(table, `comma ${columns.join()} ${first}`, () => {
    const { decimal, sample } = findDecimal(table.rows.slice(first), columns);
    if (decimal !== null) return { decimal, sample, options: null };
    return { decimal, sample, options: [['thousands', `Thousands: ${sample.replace(',', '')}`], ['decimal', `A decimal point: ${sample.replace(',', '.')}`]] };
  });
}

// The decimal mark, or null while the comma is not explained.
function decimalOf(table, answers) {
  return commaQuestion(table, answers).decimal ?? (answers.comma && (answers.comma === 'decimal' ? ',' : '.'));
}

// Do the chosen columns look like totals that count up?
function countsUp(table, answers) {
  const valueColumns = valueColumnsOf(answers);
  if (valueColumns.length === 0 || answers.dateColumn === null) return false;
  const first = firstRowOf(table, answers);
  const decimal = decimalOf(table, answers);
  return once(table, `counts ${energyKey(table, answers)} ${answers.dateColumn} ${first} ${decimal}`, () => looksLikeRunningTotal({
    data: table.rows.slice(first), energy: energyOf(answers, table), valueColumns,
    names: answers.layout === 'wide' ? [] : columnsOf(table, answers).filter(({ index }) => valueColumns.includes(index)).map(({ name }) => name),
    dayOf: (row) => splitDateTime(row[answers.dateColumn] ?? '')[0], decimal
  }));
}

// Must the person say that the energy answers are right, and why? Empty text if not.
export function energyCheck(table, answers) {
  if (countsUp(table, answers)) return { text: questionText('runningTotal'), confirm: 'They are the use in each interval' };
  if (!answers.mustCheck || valueColumnsOf(answers).length === 0) return { text: '', confirm: '' };
  return { text: questionText(answers.kind === 'typed' ? 'roles' : 'energy'), confirm: 'I have checked these' };
}

export const isChecked = (table, answers) => answers.checked === energyKey(table, answers);

// Everything that is still open or cannot be right.
export function checkAnswers(table, answers, { aurora = false, dates = null, datesUnsure = false } = {}) {
  const problems = [];
  const add = (id, text) => problems.push({ id, text, link: text.replace(/\.$/, '') });
  const { layout, kind } = answers;
  const wide = layout === 'wide';
  const header = headerRowOf(table, answers);
  if (header === -1) {
    add('convert-header', 'Enter the number of the row with the column names, or 0 if there is none.');
    return problems; // nothing else can be judged
  }
  if (wide && header === null) add('convert-header', 'Enter the row with the times of the readings.');

  if (answers.dateColumn === null) add('convert-date', `Choose a ${!wide && answers.dateIn === 'one' ? 'date and time' : 'date'} column.`);
  if (!wide && answers.dateIn === null) add('convert-date-in', 'Say where the times are.');
  if (!wide && answers.dateIn === 'two') {
    if (answers.timeColumn === null) add('convert-time', 'Choose a time column.');
    else if (answers.timeColumn === answers.dateColumn) add('convert-time', 'The same column is used twice.');
  }
  if (wide) {
    if (answers.firstColumn === null) add('convert-first', 'Choose the first reading.');
    if (answers.lastColumn === null) add('convert-last', 'Choose the last reading.');
    const count = intervalCount(answers);
    if (count !== null && !PER_DAY.includes(count)) {
      add('convert-first', `${Math.max(count, 0)} reading columns were found. There should be 24, 48, 96 or 288. Check the first and last reading.`);
    }
  }
  if (dateQuestion(table, answers).options && answers.dateOrder === null) add('convert-order', `Say which date ${dateQuestion(table, answers).sample} is.`);
  if (answers.timeMarks === null) add('convert-marks', 'Say whether each time is the start or the end of the reading.');

  if (!hasOwnClock(table, answers)) {
    if (answers.clock === null) add('convert-clock', 'Say which clock the file uses.');
    else if (answers.clock === 'fixed' && answers.offsetMinutes === null) add('convert-offset', 'Choose how far ahead of UTC the times are.');
  }

  const timeColumns = [answers.dateColumn, !wide && answers.dateIn === 'two' ? answers.timeColumn : null].filter((column) => column !== null);
  const usedTwice = (columns) => new Set(columns).size < columns.length || columns.some((column) => timeColumns.includes(column));
  if (kind === 'columns') {
    if (wide) add('convert-kind', 'Say how power bought and sent are written.');
    else {
      if (answers.import.length === 0) add('convert-import', 'Choose at least one column for power bought from the grid.');
      if (answers.export.length === 0 && !answers.noExport) add('convert-export', 'Choose the column for solar sent to the grid, or say there is none.');
      if (usedTwice([...answers.import, ...answers.export])) add('convert-export', 'The same column is used twice.');
    }
  } else if (kind === 'signed') {
    if (!wide && answers.signedColumn === null) add('convert-signed', 'Choose the column with the readings.');
    else if (!wide && usedTwice([answers.signedColumn])) add('convert-signed', 'The same column is used twice.');
    if (answers.positive === null) add('convert-positive', 'Say what a minus sign means.');
  } else if (kind === 'typed') {
    if (!wide && answers.valueColumn === null) add('convert-value', 'Choose the column with the readings.');
    if (answers.typeColumn === null) add('convert-type', 'Choose the column that says which is which.');
    else if (!wide && answers.typeColumn === answers.valueColumn) add('convert-type', 'The same column is used twice.');
    const types = typesOf(table, answers);
    if (types.length > MOST_TYPES) {
      add('convert-type', `This column has ${types.length} different values. The most is ${MOST_TYPES}. Choose another column.`);
    } else {
      types.forEach((type, index) => {
        if (!answers.roles.get(type)) add(`convert-role-${index}`, `Say what ${type ? `“${type}”` : 'an empty cell'} means.`);
      });
      if (types.length > 0 && types.every((type) => answers.roles.get(type)) && !types.some((type) => answers.roles.get(type) === 'import')) {
        add('convert-role-0', 'Choose at least one value for power bought from the grid.');
      }
    }
  } else if (kind === null || !wide) {
    add('convert-kind', 'Say how power bought and sent are written.');
  }
  if (energyCheck(table, answers).confirm && !problems.some(({ id }) => /^convert-(import|export|signed|positive|value|type|role|kind)/.test(id))
    && !isChecked(table, answers)) {
    add('convert-checked', countsUp(table, answers) ? 'Say that the columns hold the use in each interval, or choose others.' : 'Check the power columns, then tick the box.');
  }
  if (decimalOf(table, answers) === null) add('convert-comma', `Say what the comma in ${commaQuestion(table, answers).sample} means.`);
  if (answers.unit === null) add('convert-unit', 'Choose a unit.');
  if (answers.qualityColumn === ASK_QUALITY) add('convert-quality', 'Choose a column, or say there is none.');
  if (aurora && datesUnsure && dates === null) add('convert-dates', 'Say which day the reading is from.');
  return problems;
}

// Does the result depend on where the home is? Not if the file's times are on a fixed clock.
export const usesPlace = (table, answers) => answers.clock !== 'fixed' && !hasOwnClock(table, answers);

// The mapping for convert(). Call it only when checkAnswers() finds nothing wrong.
export function mappingOf(table, answers, zone) {
  const wide = answers.layout === 'wide';
  const { qualityColumn } = answers;
  return {
    headerRow: headerRowOf(table, answers), layout: answers.layout, dateColumn: answers.dateColumn,
    timeColumn: wide || answers.dateIn === 'one' ? null : answers.timeColumn,
    timeMarks: answers.timeMarks, midnight: answers.midnight,
    dateOrder: dateQuestion(table, answers).dateOrder ?? answers.dateOrder,
    // Times with their own offset do not use this.
    clock: { type: answers.clock ?? 'local', zone, offsetMinutes: answers.offsetMinutes },
    energy: energyOf(answers, table),
    wide: wide ? { firstColumn: answers.firstColumn, lastColumn: answers.lastColumn } : null,
    unit: answers.unit, qualityColumn: qualityColumn === ASK_QUALITY ? null : qualityColumn, decimal: decimalOf(table, answers)
  };
}

export const mappingKey = (mapping) => JSON.stringify({ ...mapping, energy: plain(mapping.energy) });

// Can convertAurora() still correct the dates? It reads the times as Tasmanian time, in the columns these files
// come with. The unit and what each tariff is make no difference to it.
export function isAuroraMapping(table, mapping) {
  const parts = ({ layout, headerRow, dateColumn, timeColumn, timeMarks, dateOrder, clock, energy: { roles, ...energy } }) =>
    JSON.stringify([layout, headerRow, dateColumn, timeColumn, timeMarks, dateOrder, clock.type, clock.zone, energy]);
  return parts(mapping) === parts(auroraMapping(table));
}

// A different column may use another clock or mark the other end of each reading.
export function changeTimeColumn(answers, changes) {
  Object.assign(answers, changes, { timeMarks: null, midnight: null, dateOrder: null, clock: null, offsetMinutes: null });
}

// The answer about the clock depends on the zone: in Queensland there is nothing to ask.
export function changeZone(table, answers, zone) {
  if (hasOwnClock(table, answers) || answers.clock === 'fixed') return;
  const { mapping, questions } = suggestMapping(table, zone);
  const same = mapping.dateColumn === answers.dateColumn && mapping.timeColumn === answers.timeColumn;
  answers.clock = same && !questions.includes('clock') ? mapping.clock.type : null;
}

// The choices for the clock: [value, name, hint].
export function clockOptions(zone, year) {
  const fixed = ['fixed', 'Use another fixed time', ''];
  if (!hasDaylightSaving(zone, year)) return [['local', 'Follow the clock on the wall', ''], fixed];
  return [
    ['local', 'Follow the clock on the wall', 'They move with daylight saving.'],
    ['standard', 'Stay on standard time all year', 'Common in files from network companies.'],
    fixed
  ];
}

// What each column is used for: Map from index to a name.
export function columnUses(table, answers) {
  const uses = new Map();
  const use = (column, name) => { if (column !== null) uses.set(column, name); };
  const wide = answers.layout === 'wide';
  if (typeof answers.qualityColumn === 'number') use(answers.qualityColumn, 'Estimated or not');
  if (wide) {
    if (intervalCount(answers) > 1) for (let c = answers.firstColumn; c <= answers.lastColumn; c++) use(c, 'Reading');
    use(answers.firstColumn, 'First reading');
    use(answers.lastColumn, 'Last reading');
  } else if (answers.kind === 'columns') {
    for (const column of answers.import) use(column, 'Power bought');
    for (const column of answers.export) use(column, 'Power sent');
  } else {
    use(answers.kind === 'signed' ? answers.signedColumn : answers.valueColumn, answers.kind === 'signed' ? 'Bought or sent' : 'Value');
  }
  if (answers.kind === 'typed') use(answers.typeColumn, 'Which is which');
  if (wide || answers.dateIn === 'two') {
    use(answers.dateColumn, 'Date');
    if (!wide) use(answers.timeColumn, answers.timeMarks === 'end' ? 'End time' : 'Time');
  } else {
    use(answers.dateColumn, 'Date and time');
  }
  return uses;
}

// The first rows of readings, for showing the start of the file.
export function firstRows(table, answers, count = 5) {
  const first = firstRowOf(table, answers);
  return table.rows.slice(first, first + count);
}

// A date with midnight as an end time, for asking which day it ends. null if there is none. In a wide file the
// midnight is in the headings, so it is the same for every date.
export function midnightSample(table, answers) {
  const order = dateQuestion(table, answers).dateOrder ?? answers.dateOrder;
  const rows = table.rows.slice(firstRowOf(table, answers));
  const { layout, firstColumn, lastColumn, dateColumn } = answers;
  let row;
  if (layout !== 'wide') {
    row = rows.find((one) => readRowTime(timeTextOf(one, answers), 'end')?.midnight);
  } else {
    const names = (table.rows[headerRowOf(table, answers)] ?? []).slice(firstColumn, lastColumn + 1);
    if (!readHeadings(names, 'end').some((time) => time?.midnight)) return null;
    row = rows.find((one) => readDate(splitDateTime(one[dateColumn] ?? '')[0], order) !== null);
  }
  const day = row && readDate(splitDateTime(row[answers.dateColumn] ?? '')[0], order);
  return day == null ? null : { day: date(day * DAY, { year: false }), before: date((day - 1) * DAY, { year: false }) };
}

// The question that an error from convert() is about, as the id of its field.
export function fieldOfError({ code, details = {} }, answers) {
  const energy = { columns: 'convert-import', signed: 'convert-signed', typed: 'convert-value' }[answers.kind] ?? 'convert-kind';
  if (code === 'bad-row' && details.reason === 'date') return 'convert-date';
  if (code === 'bad-row' && details.reason === 'time') return answers.dateIn === 'two' ? 'convert-time' : 'convert-date';
  if (['bad-row', 'no-rows', 'duplicate-differs'].includes(code)) return answers.layout === 'wide' ? 'convert-first' : energy;
  if (code === 'bad-heading') return 'convert-first';
  if (['types-unassigned', 'too-many-types', 'type-lengths'].includes(code)) return answers.kind === 'typed' ? 'convert-type' : energy;
  if (['interval-length', 'no-times'].includes(code)) return answers.dateIn === 'two' && answers.layout === 'long' ? 'convert-time' : 'convert-date';
  if (code === 'misaligned') return 'convert-clock';
  return code === 'too-long' ? 'convert-date' : null;
}
