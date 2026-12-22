// Files from Aurora Energy in Tasmania. docs/METHOD.md, section 10. They are converted by convert.js,
// after correcting the dates of those that pair a local time with the UTC date.

import { readDate, readTime } from './cells.js';
import { convert, isNewestFirst } from './convert.js';
import { DAY, labelParts, timeZone } from './time.js';

const HEADER = 'date,time start,time end,tariff,kwh';
const [DATE, START, , TARIFF, KWH] = [0, 1, 2, 3, 4];
const ZONE = 'Australia/Hobart';
const ROLES = [['T140', 'export'], ['T93PEAK', 'import'], ['T93OFFPEAK', 'import']];
const SETTLED = 10; // rows whose tariff must favour one reading of the dates
const PEAK_HOURS = [[7, 10], [16, 21]]; // Tariff 93, Monday to Friday, standard time

const findHeader = ({ rows }) => rows.slice(0, 20).findIndex((row) => row.join().toLowerCase().replace(/,+$/, '') === HEADER);

export const isAurora = (table) => findHeader(table) >= 0;

// The mapping for convert.js. Tariffs that are not known here have the role null, for the user to assign.
export function auroraMapping(table) {
  const headerRow = findHeader(table);
  const roles = new Map(ROLES);
  for (const row of table.rows.slice(headerRow + 1)) {
    if (row[TARIFF] && !roles.has(row[TARIFF])) roles.set(row[TARIFF], null);
  }
  return {
    headerRow, layout: 'long', dateColumn: DATE, timeColumn: START, timeMarks: 'start', midnight: null, dateOrder: 'dmy',
    clock: { type: 'local', zone: ZONE, offsetMinutes: 600 },
    energy: { kind: 'typed', valueColumn: KWH, typeColumn: TARIFF, roles },
    wide: null, unit: 'kWh', qualityColumn: null, decimal: '.'
  };
}

function isPeak(instant) {
  const { weekday, minuteOfDay } = labelParts(timeZone(ZONE).toStandard(instant));
  return weekday >= 1 && weekday <= 5
    && PEAK_HOURS.some(([from, to]) => minuteOfDay >= from * 60 && minuteOfDay < to * 60);
}

// The rows with a date and a time, oldest first, as { row, day, minutes, tariff, turn, same }. turn is 0 for
// the first row with the same date, time and tariff, 1 for the second. same.count is how many there are.
function readRows({ rows }, headerRow) {
  const found = [];
  for (let row = headerRow + 1; row < rows.length; row++) {
    const day = readDate(rows[row][DATE] ?? '', 'dmy');
    const time = readTime(rows[row][START] ?? '');
    if (day !== null && time) found.push({ row, day, minutes: time.minutes, tariff: rows[row][TARIFF] ?? '' });
  }
  if (isNewestFirst(found.map(({ day, minutes }) => day * DAY + minutes))) found.reverse();
  const tariffs = new Map();
  for (const entry of found) {
    if (!tariffs.has(entry.tariff)) tariffs.set(entry.tariff, new Map());
    const seen = tariffs.get(entry.tariff);
    const label = entry.day * DAY + entry.minutes;
    if (!seen.has(label)) seen.set(label, { count: 0 });
    entry.same = seen.get(label);
    entry.turn = entry.same.count++;
  }
  return found;
}

// The real times a row can be for, earliest first, as { day, instant } with the local date.
function asWritten(day, minutes) {
  return timeZone(ZONE).fromLocal(day * DAY + minutes).map((instant) => ({ day, instant }));
}

// The local date is the UTC date, or the one after in the hours when local clocks are ahead of it.
function asUtcDate(day, minutes) {
  const days = minutes < 600 ? [day + 1] : minutes >= 660 ? [day] : [day, day + 1];
  return days.flatMap((localDay) => asWritten(localDay, minutes))
    .filter(({ instant }) => Math.floor(instant / DAY) === day);
}

// { day, instant, unclear } for each row. instant is null if no real time matches.
function readDates(rows, timesOf) {
  const known = new Map(); // The tariffs repeat the same times.
  return rows.map(({ day, minutes, turn, same }) => {
    const label = day * DAY + minutes;
    if (!known.has(label)) known.set(label, timesOf(day, minutes));
    const times = known.get(label);
    if (times.length === 0) return { day: timesOf === asUtcDate && minutes < 600 ? day + 1 : day, instant: null, unclear: false };
    // When clocks go forward, one hour of the morning has the same UTC date on two days.
    const unclear = times.length > 1 && times[0].day !== times[1].day && same.count === 1;
    return { ...times[Math.min(turn, times.length - 1)], unclear };
  });
}

// Rows at no real time, missing intervals, and Tariff 93 rows at the wrong hours. Lower is better.
// { total, labels }, where labels is the last of these alone.
function score(rows, dated) {
  const starts = [...new Set(dated.map(({ instant }) => instant).filter((instant) => instant !== null))].sort((a, b) => a - b);
  const steps = new Map();
  for (let i = 1; i < starts.length; i++) {
    const step = starts[i] - starts[i - 1];
    steps.set(step, (steps.get(step) ?? 0) + 1);
  }
  const [usual] = [...steps].reduce((a, b) => (b[1] > a[1] ? b : a), [1, 0]);
  let total = 0;
  let labels = 0;
  for (const [step, count] of steps) total += Math.max(0, Math.round(step / usual) - 1) * count;
  dated.forEach(({ instant }, i) => {
    const { tariff } = rows[i];
    if (instant === null) total++;
    else if (/^T93(OFF)?PEAK$/.test(tariff) && (tariff === 'T93PEAK') !== isPeak(instant)) labels++;
  });
  return { total: total + labels, labels };
}

function dateText(day) {
  const { year, month, day: dayOfMonth } = labelParts(day * DAY);
  return `${dayOfMonth}/${month}/${year}`;
}

// A row whose date depends on the answer, if possible one with some energy: { line, time, written, moved },
// the last two as day numbers. null if there is none.
function sampleRow({ rows, lines }, found, moved) {
  const differs = found.map(({ row, day }, i) => ({ row, written: day, moved: moved[i].day })).filter((one) => one.written !== one.moved);
  const sample = differs.find(({ row }) => Number(rows[row][KWH]) > 0) ?? differs[0];
  return sample ? { line: lines[sample.row], time: rows[sample.row][START], written: sample.written, moved: sample.moved } : null;
}

// The result of convert(), with
//   datesMoved   whether the dates were read as UTC dates and corrected
//   datesUnsure  whether the file leaves that open, so the user must be asked
//   datesSample  a row to show with the question, see sampleRow
// `dates` is the user's answer: 'written' or 'utc'. Without it the more likely one is used.
export function convertAurora(table, mapping = auroraMapping(table), { dates = null } = {}) {
  const found = readRows(table, mapping.headerRow);
  const moved = readDates(found, asUtcDate);
  const [writtenScore, movedScore] = [readDates(found, asWritten), moved].map((dated) => score(found, dated));
  const likelyMoved = movedScore.total < writtenScore.total;
  const evidence = (writtenScore.labels - movedScore.labels) * (likelyMoved ? 1 : -1);
  const datesSample = sampleRow(table, found, moved);
  const details = {
    datesMoved: dates ? dates === 'utc' : likelyMoved,
    datesUnsure: datesSample !== null && evidence < SETTLED,
    datesSample
  };
  if (!details.datesMoved) return { ...convert(table, mapping), ...details };
  const rows = [...table.rows];
  const unclear = [];
  found.forEach(({ row }, i) => {
    rows[row] = [...rows[row]];
    rows[row][DATE] = dateText(moved[i].day);
    if (moved[i].unclear) {
      rows[row][KWH] = ''; // it could be on either of two days, so it is unknown
      unclear.push(table.lines[row]);
    }
  });
  const result = convert({ ...table, rows }, mapping);
  if (unclear.length > 0) result.issues.push({ code: 'date-unclear', line: Math.min(...unclear), count: unclear.length });
  return { ...result, ...details };
}
