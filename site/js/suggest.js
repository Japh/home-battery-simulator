// A first guess at how to read a table. docs/METHOD.md, section 10. The mapping is described in convert.js.

import { asksIfEstimated, intervalNumbers, isBlank, isYesNo, readDate, readHeading, readHeadings, readNumber, readQuality, readRowTime, splitDateTime } from './cells.js';
import { guessEnergy } from './suggest-energy.js';
import { DAY, timeZone, toLabel } from './time.js';

const ORDERS = ['dmy', 'mdy', 'ymd'];
const SAMPLE = 200; // rows looked at from the start of the file, and again from all through it
const MAX_COLUMNS = 400;
const MOST = 0.9; // of the cells in a column must fit, as a file may end with notes
const MIN_WIDE = 12; // intervals in a row

const OFFSET = /(?:\b(?:utc|gmt)|\(z\)|(?=[-+]\d\d:\d\d)) ?(?:([-+−]) ?(\d{1,2})(?::?(\d\d))?)?/i;
const START = /start|from|begin/i;
const isEndName = (name) => /(^|[^a-z])end|finish/i.test(name) || /[a-z]End/.test(name);
const QUALITY = /quality|flag|status|estimat|read.?type/i;
const UNIT_CELL = /^[km]?(wh?|varh?|vah?)$/i;

const countWhere = (list, test) => list.reduce((count, item) => count + (test(item) ? 1 : 0), 0);

const isDate = (text) => ORDERS.some((order) => readDate(splitDateTime(text)[0], order) !== null);

// Where the readings start, and the row of column names above them or null.
function findHeader(rows) {
  const first = rows.slice(0, SAMPLE);
  const counts = new Map();
  for (const row of first) {
    row.slice(0, MAX_COLUMNS).forEach((cell, c) => {
      if (cell && isDate(cell)) counts.set(c, (counts.get(c) ?? 0) + 1);
    });
  }
  if (counts.size === 0) {
    const isHeading = rows[0].length > 1 && rows[0].every((cell) => readNumber(cell, '.') === null || !cell);
    return isHeading ? { headerRow: 0, firstRow: 1 } : { headerRow: null, firstRow: 0 };
  }
  const most = Math.max(...counts.values());
  const [column] = [...counts].find(([, count]) => count === most);
  const has = (r) => isDate(first[r]?.[column] ?? '');
  // One date on its own may be part of a note above the table.
  const pair = first.findIndex((_, r) => has(r) && has(r + 1));
  const firstRow = pair >= 0 ? pair : first.findIndex((_, r) => has(r));
  const above = rows[firstRow - 1];
  return { headerRow: above && countWhere(above, Boolean) >= 2 ? firstRow - 1 : null, firstRow };
}

// The longest run of headings that are times, or number the intervals of a day, or null.
function findWide(names) {
  const one = names.findIndex((_, column) => intervalNumbers(names, column));
  if (one >= 0) return { firstColumn: one, lastColumn: one + intervalNumbers(names, one).length - 1 };
  let best = null;
  let first = null;
  names.forEach((name, column) => {
    if (!readHeading(name, 'start')) {
      first = null;
      return;
    }
    first ??= column;
    if (!best || column - first > best.lastColumn - best.firstColumn) best = { firstColumn: first, lastColumn: column };
  });
  return best && best.lastColumn - best.firstColumn + 1 >= MIN_WIDE ? best : null;
}

function kindOfCell(text) {
  const [date, time] = splitDateTime(text);
  if (isDate(date)) {
    const minutes = time ? readRowTime(time, 'start')?.minutes : 0;
    return minutes ? 'joined' : 'date'; // a date with 0:00 in every row is only a date
  }
  if (text.includes(':') && readRowTime(text, 'start')) return 'time';
  return readNumber(text, '.') !== null || readNumber(text, ',') !== null ? 'number' : 'text';
}

function kindOfColumn(name, cells) {
  const filled = cells.filter((text) => !isBlank(text));
  if (filled.length === 0) return 'empty';
  // Times such as 0030 look like numbers.
  if (/time|start|end|interval/i.test(name) && filled.some((text) => text.startsWith('0'))
    && filled.every((text) => /^\d{4}$/.test(text) && readRowTime(text, 'start'))) return 'time';
  const kinds = filled.map(kindOfCell);
  const share = (...wanted) => countWhere(kinds, (kind) => wanted.includes(kind)) / kinds.length;
  if (share('joined', 'date') >= MOST) return kinds.includes('joined') ? 'joined' : 'date';
  return ['time', 'number'].find((kind) => share(kind) >= MOST) ?? 'text';
}

// { dateOrder, sure }: the order that reads most of these dates, and whether no other order fits as well.
export function guessDateOrder(texts) {
  const dates = [...new Set(texts.map((text) => splitDateTime(text)[0]))];
  const days = ORDERS.map((order) => dates.map((date) => readDate(date, order)));
  const fits = days.map((list) => countWhere(list, (day) => day !== null));
  const best = fits.indexOf(Math.max(...fits));
  return { dateOrder: ORDERS[best], sure: best !== 0 || fits[1] < fits[0] || days[0].every((day, i) => day === days[1][i]) };
}

// From the column's name, or the times themselves: files usually start with the first interval of a day.
function guessTimeMarks(name, times, wide) {
  const known = times.filter(Boolean);
  if (known.length > 0 && known.every(({ range }) => range)) return { timeMarks: 'start', sure: true };
  if (!wide && START.test(name)) return { timeMarks: 'start', sure: true };
  if (!wide && isEndName(name)) return { timeMarks: 'end', sure: true };
  if (known.some(({ minutes }) => minutes === DAY || minutes === DAY - 1)) return { timeMarks: 'end', sure: true };
  const steps = known.slice(1).map(({ minutes }, i) => Math.sign(minutes - known[i].minutes));
  const oldest = steps.reduce((sum, step) => sum + step, 0) < 0 ? known.at(-1) : known[0];
  return { timeMarks: oldest?.minutes > 0 && oldest.minutes <= 60 ? 'end' : 'start', sure: false };
}

// The offset that a heading such as "Time (UTC+10:00)" states, or null. A heading with two offsets, or
// that calls the time local as well, is not clear.
function statedOffset(name) {
  if (/local/i.test(name) || new Set(name.match(/[-+−] ?\d{1,2}(:?\d\d)?/g)).size > 1) return null;
  const [found, sign, hours = 0, minutes = 0] = OFFSET.exec(name) ?? [];
  const size = Number(hours) * 60 + Number(minutes);
  if (found === undefined || size > 14 * 60) return null;
  return sign && sign !== '+' ? 0 - size : size;
}

function guessClock(name, zone, labels, ownOffsets) {
  const stated = statedOffset(name);
  if (stated !== null) return { clock: { type: 'fixed', zone, offsetMinutes: stated }, sure: true };
  const { offsetAt, standardOffsetAt, fromLocal } = timeZone(zone);
  const first = labels[0] ?? 0;
  const year = new Date(first * 60000).getUTCFullYear();
  // Only where every answer means UTC+10 all year is there nothing to ask, unless the heading says otherwise.
  const unclear = OFFSET.test(name);
  const sure = ownOffsets || (!unclear && [1, 7].every((month) => offsetAt(toLabel(year, month, 1)) === 600));
  // A time that local clocks skipped shows that the file does not follow them.
  const steady = /standard|\ba[ecw]st\b/i.test(name) || labels.some((label) => fromLocal(label).length === 0);
  return { clock: { type: steady && !sure ? 'standard' : 'local', zone, offsetMinutes: standardOffsetAt(first) }, sure };
}

// Which columns have the date and the time. A start is better than an end, as it needs no working out.
function chooseTimeColumns(columns, wide) {
  const pick = (...kinds) => {
    const list = columns.filter(({ kind }) => kinds.includes(kind));
    return list.find(({ name }) => START.test(name)) ?? list.find(({ name }) => /local/i.test(name))
      ?? list.find(({ name }) => !isEndName(name)) ?? list[0] ?? null;
  };
  const joined = wide ? null : pick('joined');
  return { date: joined ?? pick('date') ?? pick('joined'), time: wide || joined ? null : pick('time') };
}

// How to read the dates and times: the parts of the mapping about them, and the questions.
function guessTimes({ date, time }, wide, names, data, zone) {
  const questions = [];
  if (!date) questions.push('dateColumn');
  const dateCells = date ? data.map((row) => splitDateTime(row[date.index] ?? '')) : [];
  if (!wide && !time && !dateCells.some(([, text]) => text)) questions.push('timeColumn');
  const { dateOrder, sure: orderSure } = guessDateOrder(dateCells.map(([text]) => text));
  if (!orderSure) questions.push('dateOrder');

  const remember = (read) => {
    const known = new Map(); // the same few texts occur over and over
    return (text) => {
      if (!known.has(text)) known.set(text, read(text));
      return known.get(text);
    };
  };
  const readTime = remember((text) => readRowTime(text, 'start'));
  const readDay = remember((text) => readDate(text, dateOrder));
  let times;
  if (wide) times = readHeadings(names.slice(wide.firstColumn, wide.lastColumn + 1), 'start');
  else times = time ? data.map((row) => readTime(row[time.index] ?? '')) : dateCells.map(([, text]) => readTime(text));
  const name = (time ?? date)?.name ?? '';
  const { timeMarks, sure: marksSure } = guessTimeMarks(name, times, wide);
  if (!marksSure) questions.push('timeMarks');

  const labels = dateCells.map(([text], i) => [readDay(text), wide ? 0 : times[i]?.minutes ?? 0])
    .filter(([day]) => day !== null).map(([day, minutes]) => day * DAY + minutes);
  const known = wide ? [] : times.filter(Boolean);
  const ownOffsets = known.length > 0 && known.every(({ offset }) => offset != null);
  const { clock, sure: clockSure } = guessClock(`${date?.name ?? ''} ${name}`, zone, labels, ownOffsets);
  if (!clockSure) questions.push('clock');
  return { parts: { dateColumn: date?.index ?? null, timeColumn: time?.index ?? null, timeMarks, midnight: null, dateOrder, clock }, questions };
}

// The quality column or null, and whether another column might be one.
function findQuality(columns, valuesOf) {
  let unsure = false;
  const column = columns.find((candidate) => {
    if (!QUALITY.test(candidate.name)) return false;
    const values = valuesOf(candidate);
    if (!values.every(isYesNo)) return values.every((text) => readQuality(text) !== null);
    if (asksIfEstimated(candidate.name, values)) return true;
    unsure = true; // yes or no to what is not known
    return false;
  }) ?? null;
  return { column, unsure: column === null && unsure };
}

// 'kWh', 'Wh' or 'kW' from unit cells or headings, or null if they do not say or do not agree.
function findUnit(texts) {
  const units = new Set(texts.map((text) =>
    /(?:^|[^a-z])(kwh|wh|kw)(?:$|[^a-z])/i.exec(text)?.[1].toLowerCase() ?? (/kwh/i.test(text) ? 'kwh' : null)).filter(Boolean));
  return units.size === 1 ? { kwh: 'kWh', wh: 'Wh', kw: 'kW' }[[...units][0]] : null;
}

// The decimal mark in some columns, from the first number that has one.
export function guessDecimal(data, valueColumns) {
  const punctuated = data.find((row) => valueColumns.some((c) => /\d?[.,]\d/.test(row[c] ?? '')));
  return punctuated && valueColumns.some((c) => (punctuated[c] ?? '').includes(',')) ? ',' : '.';
}

function describeColumns(names, sample, wide) {
  const width = Math.min(MAX_COLUMNS, sample.reduce((most, row) => Math.max(most, row.length), 0));
  const columns = [];
  for (let index = 0; index < width; index++) {
    if (wide && index >= wide.firstColumn && index <= wide.lastColumn) continue;
    const name = names[index] ?? '';
    columns.push({ index, name, kind: kindOfColumn(name, sample.map((row) => row[index] ?? '')) });
  }
  return columns;
}

// { mapping, questions }. questions has the names, listed in codes.js, of what the user must confirm.
export function suggestMapping({ rows }, zone) {
  const { headerRow, firstRow } = findHeader(rows);
  const names = headerRow === null ? [] : rows[headerRow];
  const data = rows.slice(firstRow);
  const stride = Math.max(1, Math.floor(data.length / SAMPLE));
  const sample = data.filter((_, i) => i < SAMPLE || i % stride === 0);
  const wide = findWide(names);
  const columns = describeColumns(names, sample, wide);
  const valuesOf = ({ index }) => [...new Set(sample.map((row) => row[index] ?? '').filter((text) => !isBlank(text)))];

  const timeColumns = chooseTimeColumns(columns, wide);
  const times = guessTimes(timeColumns, wide, names, data, zone);
  const texts = columns.filter(({ kind }) => kind === 'text');
  const unitColumn = texts.find((column) => valuesOf(column).every((text) => UNIT_CELL.test(text)));
  const quality = findQuality(texts.filter((column) => column !== unitColumn), valuesOf);
  const { energy, valueColumns, questions } = guessEnergy({
    columns: columns.filter((column) => ![unitColumn, quality.column].includes(column)),
    sample, data, hasDate: (row) => timeColumns.date !== null && isDate(row[timeColumns.date.index] ?? ''),
    dayOf: (row) => (timeColumns.date ? splitDateTime(row[timeColumns.date.index] ?? '')[0] : ''),
    wideColumns: wide && Array.from({ length: wide.lastColumn - wide.firstColumn + 1 }, (_, i) => wide.firstColumn + i)
  });
  const unit = findUnit(unitColumn ? valuesOf(unitColumn) : wide ? names : valueColumns.map((c) => names[c] ?? ''));
  return {
    mapping: {
      headerRow, layout: wide ? 'wide' : 'long', ...times.parts, energy, wide,
      unit: unit ?? 'kWh', qualityColumn: quality.column?.index ?? null, decimal: guessDecimal(data, valueColumns)
    },
    questions: [...new Set([...times.questions, ...questions, ...(unit ? [] : ['unit']), ...(quality.unsure ? ['quality'] : [])])]
  };
}
