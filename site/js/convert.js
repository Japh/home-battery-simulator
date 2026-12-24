// Any table of interval readings to NEM12 text. docs/METHOD.md, section 10. Codes are listed in codes.js.
//
// A mapping says how to read a table. Columns and rows are indexes from 0.
//
//   headerRow       row with the column names, or null. Rows up to it are not read.
//   layout          'long' (one reading per row) or 'wide' (one row per day, one column per interval)
//   dateColumn      the date, or the date and time together
//   timeColumn      long only: the time, or null if it is joined to the date
//   timeMarks       'start' or 'end' of the interval
//   midnight        end times only: whether a date with 0:00 is the day 'ending' or 'starting' then.
//                   Null, or left out, to work it out from the order of the rows.
//   dateOrder       'dmy', 'mdy' or 'ymd'
//   clock           { type: 'local' | 'standard' | 'fixed', zone, offsetMinutes }. offsetMinutes is for 'fixed'.
//   energy          { kind: 'columns', import, export }: lists of columns that are added together, empty if
//                   there are none. A single column, or null, will do too.
//                   { kind: 'signed', column, positive: 'import' | 'export' }: column is null in a wide file
//                   { kind: 'typed', valueColumn, typeColumn, roles }: valueColumn is null in a wide file.
//                   roles is a Map: text in the type column -> 'import', 'export', 'separate', 'ignore',
//                   or null if not yet assigned. If typeColumn is null every row has the type ''.
//   wide            { firstColumn, lastColumn } of the intervals, or null
//   unit            'kWh', 'Wh' or 'kW'
//   qualityColumn   or null. Yes and no are understood if its heading asks about estimates.
//   decimal         '.' or ','; the other one may separate thousands

import {
  asksIfEstimated, isBlank, QUALITIES, readDate, readEstimated, readHeadings, readNumber, readQuality, readRowTime, splitDateTime
} from './cells.js';
import { InputError } from './errors.js';
import { findTimes } from './label-times.js';
import { LENGTHS, MAX_DAYS, MAX_KWH, UNKNOWN, writeNem12 } from './nem12.js';
import { DAY, timeZone } from './time.js';

export { suggestMapping } from './suggest.js';

const FLOWS = ['import', 'export'];
const PREVIEW = 8;
const CLEAR = DAY / 2; // a day whose rows cover this much shows its own interval length
const REGULAR = 0.9 * DAY; // what a group of types that is always there covers on most days
const USUAL = 0.85; // of days
const MAX_TYPES = 100; // in use
const PLAUSIBLE = 150; // kWh a day
const MAX_OFFSET = 14 * 60;

const isKnown = (value) => !Number.isNaN(value);
const ascending = (a, b) => a - b;

const isTotal = (text) => /^(grand |sub[- ]?)?totals?\b/i.test(text);

// Collects problems by code, each with the rows it concerns. One code can be about several `subject`s.
function createReport(lines) {
  const found = new Map();
  return {
    add(code, row, details = {}, subject = '') {
      const key = `${code} ${subject}`;
      if (!found.has(key)) found.set(key, { code, rows: new Set(), details });
      found.get(key).rows.add(row);
    },
    list: () => [...found.values()].map(({ code, rows, details }) =>
      ({ code, line: [...rows].reduce((first, row) => Math.min(first, lines[row]), Infinity), count: rows.size, ...details }))
  };
}

// Do most steps from one row to the next go back in time?
export function isNewestFirst(labels) {
  let steps = 0;
  for (let i = 1; i < labels.length; i++) steps += Math.sign(labels[i] - labels[i - 1]);
  return steps < 0;
}

function need(present, field) {
  if (!present) throw new InputError('mapping-incomplete', { field });
}

// The cells of a row that hold energy: { column, flow, minutes }. flow is null if the row's type
// decides it, or 'signed'. minutes is null if the time is in the row, not the heading.
function energyCells({ rows, lines }, { headerRow, layout, energy, wide, timeMarks }) {
  if (layout !== 'wide') {
    if (energy.kind === 'columns') {
      const cells = FLOWS.flatMap((flow) => [...new Set([energy[flow] ?? []].flat())].map((column) => ({ column, flow, minutes: null })));
      need(cells.length > 0, 'energy');
      return cells;
    }
    const column = energy.kind === 'signed' ? energy.column : energy.valueColumn;
    need(column != null, 'energy');
    return [{ column, flow: energy.kind === 'signed' ? 'signed' : null, minutes: null }];
  }
  need(energy.kind !== 'columns', 'energy');
  need(wide && headerRow != null, 'wide');
  const names = Array.from({ length: wide.lastColumn - wide.firstColumn + 1 }, (_, i) => rows[headerRow][wide.firstColumn + i] ?? '');
  return readHeadings(names, timeMarks).map((time, i) => {
    const column = wide.firstColumn + i;
    if (!time) throw new InputError('bad-heading', { line: lines[headerRow], column: column + 1, value: names[i].slice(0, 40) });
    return { column, flow: energy.kind === 'signed' ? 'signed' : null, ...endOfDay(time, timeMarks) };
  });
}

// 23:59 as an end time is midnight.
function endOfDay(time, timeMarks) {
  return timeMarks === 'end' && time.minutes === DAY - 1 ? { ...time, minutes: DAY } : time;
}

// When a row is for: { label, midnight, offset }, with label on the file's own clock and only the
// date if times are in the headings. Or what is wrong: { reason, value, column }.
function createRowTime({ layout, dateColumn, timeColumn, timeMarks, dateOrder }) {
  const joined = layout !== 'wide' && timeColumn == null;
  const days = new Map(); // The same few texts occur over and over.
  const times = new Map();
  const remember = (map, text, read) => {
    if (!map.has(text)) map.set(text, read(text));
    return map.get(text);
  };
  return (row) => {
    const cell = row[dateColumn] ?? '';
    const [dateText, joinedTime] = splitDateTime(cell);
    const day = remember(days, dateText, (text) => readDate(text, dateOrder));
    if (day === null) return { reason: 'date', value: cell, column: dateColumn };
    if (!joined && joinedTime && remember(times, joinedTime, (text) => readRowTime(text, timeMarks))?.minutes !== 0) {
      return { reason: 'date', value: cell, column: dateColumn }; // it has a time that is not in use
    }
    if (layout === 'wide') return { label: day * DAY, midnight: false, offset: null };
    const timeText = joined ? joinedTime : row[timeColumn] ?? '';
    const time = remember(times, timeText, (text) => readRowTime(text, timeMarks));
    if (!time) {
      return { reason: 'time', value: joined ? cell : timeText, column: joined ? dateColumn : timeColumn, dateOnly: joined && !timeText };
    }
    const { minutes, midnight, offset = null } = endOfDay(time, timeMarks);
    return { label: day * DAY + minutes, midnight, offset };
  };
}

// The export columns that write every amount as a negative number.
function negativeColumns({ rows }, { headerRow, decimal }, cells) {
  return new Set(cells.filter(({ flow }) => flow === 'export').map(({ column }) => column).filter((column) => {
    let lowest = 0;
    let highest = 0;
    for (let r = headerRow == null ? 0 : headerRow + 1; r < rows.length; r++) {
      const value = readNumber(rows[r][column] ?? '', decimal) || 0;
      lowest = Math.min(lowest, value);
      highest = Math.max(highest, value);
    }
    return lowest < 0 && highest === 0;
  }));
}

// Reports rows with a value beyond the last column, as a comma inside a number leaves. The last column is the last
// one with a name, or without names the last of a row of the usual width. A column that has a value in every row
// only lacks a name, unless commas separate the columns and it holds only digits, as unquoted decimal commas leave.
function reportExtraCells({ rows, delimiter }, headerRow, used, report) {
  let width;
  if (headerRow == null) {
    const widths = new Map();
    for (const r of used) widths.set(rows[r].length, (widths.get(rows[r].length) ?? 0) + 1);
    [width] = [...widths].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] < a[0]) ? b : a), [0, 0]);
  } else {
    const filled = used.reduce((least, r) => Math.min(least, rows[r].findLastIndex(Boolean) + 1), Infinity);
    const named = rows[headerRow].findLastIndex(Boolean) + 1;
    const isSplit = delimiter === ',' && used.every((r) => rows[r].slice(named, filled).every((cell) => /^\d+$/.test(cell)));
    width = isSplit ? named : Math.max(named, filled);
  }
  for (const r of used) if (rows[r].findLastIndex(Boolean) >= width) report.add('extra-cells', r);
}

// Every reading in the file as it is written there, in file order:
// { row, source, label, midnight, offset, value, quality }. A source is { flow, type }: one flow, or
// one of the types or columns that make it up.
function readEntries(table, mapping, report, leftOut) {
  const { rows, lines } = table;
  const { energy, headerRow, qualityColumn, decimal, layout } = mapping;
  if (rows.length === (headerRow == null ? 0 : headerRow + 1)) throw new InputError('no-rows');
  need(mapping.dateColumn != null, 'dateColumn');
  const cells = energyCells(table, mapping);
  const negative = negativeColumns(table, mapping, cells);
  const rowTime = createRowTime(mapping);
  const qualityCells = qualityColumn == null || headerRow == null ? [] : rows.slice(headerRow + 1).map((row) => row[qualityColumn] ?? '');
  const estimates = qualityCells.length > 0 && asksIfEstimated(rows[headerRow][qualityColumn] ?? '', qualityCells);
  const qualityOf = estimates ? readEstimated : readQuality;
  const sources = new Map(); // type, flow or column -> source
  const sourceFor = (type, flow) => {
    if (!sources.has(type)) sources.set(type, { flow, type });
    return sources.get(type);
  };
  const entries = [];
  const used = []; // rows
  const unassigned = new Set();
  let dateOnly = 0;
  let bad = null;
  const reject = (row, { reason, value, column }) => {
    bad ??= { line: lines[row], count: 0, reason, value: value.slice(0, 40), column: column + 1 };
    bad.count++;
  };

  for (let r = headerRow == null ? 0 : headerRow + 1; r < rows.length; r++) {
    const row = rows[r];
    const type = energy.kind === 'typed' ? row[energy.typeColumn] ?? '' : null;
    const role = type === null ? null : energy.roles.get(type) ?? null;
    if (role === 'separate' || role === 'ignore') {
      leftOut[role]++;
      continue;
    }
    const time = rowTime(row);
    if (time.reason) {
      // Notes and repeated headings have neither a date nor a number.
      const hasNumber = cells.some(({ column }) => Number.isFinite(readNumber(row[column] ?? '', decimal)));
      if (time.reason === 'date' && !hasNumber) leftOut.notReadings++;
      else if (time.reason === 'date' && (isTotal(time.value) || (!time.value && row.some(isTotal)))) leftOut.totals++;
      else reject(r, time);
      if (time.dateOnly) dateOnly++;
      continue;
    }
    if (type !== null && role === null) {
      unassigned.add(type);
      continue;
    }
    used.push(r);
    const qualityCell = qualityColumn == null ? '' : row[qualityColumn] ?? '';
    const qualityText = isBlank(qualityCell) ? '' : qualityCell;
    const quality = qualityOf(qualityText) ?? UNKNOWN;
    if (qualityText && !qualityOf(qualityText)) report.add('quality-unrecognised', r, { value: qualityText.slice(0, 40) });

    let problem = null;
    for (const { column, flow, minutes, midnight } of cells) {
      const text = row[column] ?? '';
      let value = quality === 'N' ? NaN : readNumber(text, decimal);
      if (value < 0 && negative.has(column)) {
        value = 0 - value;
        report.add('negative-export', r, { column: column + 1 }, column);
      }
      if (value === null || (value < 0 && flow !== 'signed')) {
        problem ??= { reason: value === null ? 'value' : 'negative-value', value: text, column };
        continue;
      }
      const entry = {
        row: r, column, quality, offset: time.offset,
        label: time.label + (minutes ?? 0), midnight: midnight ?? time.midnight
      };
      if (flow === 'signed') {
        const bought = energy.positive === 'export' ? 0 - value : value;
        entries.push({ ...entry, source: sourceFor('import', 'import'), value: Math.max(bought, 0) });
        entries.push({ ...entry, source: sourceFor('export', 'export'), value: Math.max(0 - bought, 0) });
      } else {
        entry.source = flow ? sourceFor(`${flow} ${column}`, flow) : sourceFor(type, role);
        entry.value = value;
        entries.push(entry);
      }
    }
    if (problem) reject(r, problem);
  }
  if (unassigned.size > 0) throw new InputError('types-unassigned', { types: [...unassigned] });
  if (dateOnly > 0 && entries.length === 0) throw new InputError('no-times', { line: bad.line });
  if (bad) throw new InputError('bad-row', bad);
  if (sources.size > MAX_TYPES) throw new InputError('too-many-types', { count: sources.size, limit: MAX_TYPES });
  if (entries.length === 0) throw new InputError('no-rows');
  reportExtraCells(table, headerRow, used, report);
  return { entries, sources: [...sources.values()], wide: layout === 'wide' };
}

// For end times: does a date with 0:00 follow the other times of that date, or come before them?
function findMidnight(entries) {
  let ending = 0;
  for (let i = 1; i < entries.length; i++) {
    const [before, after] = [entries[i - 1], entries[i]];
    if (before.label === after.label || before.midnight === after.midnight) continue;
    const days = Math.floor(after.label / DAY) - Math.floor(before.label / DAY);
    if (after.midnight ? days === 0 : days > 0) ending++;
    else if (after.midnight ? days > 0 : days === 0) ending--;
  }
  return ending > 0 ? 'ending' : 'starting';
}

// The day a label belongs to. Midnight as an end time belongs to the day before it.
const dayOfLabel = (label, isEnd) => Math.floor((isEnd ? label - 1 : label) / DAY);

// Map: day -> its different labels in order and the smallest step between them.
function labelsByDay(entries, isEnd) {
  const days = new Map();
  for (const { label } of entries) {
    const day = dayOfLabel(label, isEnd);
    if (!days.has(day)) days.set(day, new Set());
    days.get(day).add(label);
  }
  return new Map([...days].sort(([a], [b]) => a - b).map(([day, set]) => {
    const labels = [...set].sort(ascending);
    const step = labels.reduce((least, label, i) => (i ? Math.min(least, label - labels[i - 1]) : least), Infinity);
    const clear = LENGTHS.includes(step) && labels.length * step >= CLEAR;
    return [day, { labels, step, clear }];
  }));
}

// Map: day -> { length, doubtful }. `doubtful` has the labels of readings that may really be longer.
function findLengths(days, isEnd, fallback) {
  const list = [...days];
  const clearDays = list.filter(([, { clear }]) => clear).map(([day, { step }]) => ({ day, step }));
  const lengths = new Map();
  let next = 0; // the first clear day after the current one
  for (const [i, [day, { labels, step, clear }]] of list.entries()) {
    while (next < clearDays.length && clearDays[next].day <= day) next++;
    const after = clearDays[next];
    const before = clearDays[next - (clear ? 2 : 1)];
    let length = step;
    if (!clear) {
      const nearest = !before || (after && after.day - day < day - before.day) ? after : before;
      length = Math.min(nearest?.step ?? fallback, LENGTHS.includes(step) ? step : Infinity);
    }
    // Near a day with longer intervals, or on a short day where every step is longer, a reading
    // with room for the longer length may be one.
    const longer = Math.min(...[before?.step, after?.step, step].filter((other) => LENGTHS.includes(other) && other > length));
    const doubtful = new Set();
    if (Number.isFinite(longer)) {
      const around = [list[i - 1]?.[1].labels.at(-1) ?? day * DAY, ...labels, list[i + 1]?.[1].labels[0] ?? (day + 1) * DAY];
      labels.forEach((label, n) => {
        const room = isEnd ? label - around[n] : around[n + 2] - label;
        if (room >= longer) doubtful.add(label);
      });
    }
    lengths.set(day, { length, doubtful });
  }
  return lengths;
}

// Gives every entry its interval length, worked out for each flow and day.
function setLengths(entries, sources, isEnd, report, lines) {
  const byFlow = FLOWS.map((flow) => entries.filter(({ source }) => source.flow === flow));
  const daysByFlow = byFlow.map((list) => labelsByDay(list, isEnd));
  const allDays = daysByFlow.flatMap((days) => [...days.values()]);
  const clearDays = allDays.filter(({ clear }) => clear);
  // For a flow without a clear day.
  const smallest = (clearDays.length > 0 ? clearDays : allDays).reduce((least, { step }) => Math.min(least, step), Infinity);
  if (!LENGTHS.includes(smallest)) {
    throw new InputError('interval-length', { line: lines[entries[0].row], minutes: Number.isFinite(smallest) ? smallest : null });
  }
  byFlow.forEach((list, f) => {
    const lengths = findLengths(daysByFlow[f], isEnd, smallest);
    for (const entry of list) {
      const { length, doubtful } = lengths.get(dayOfLabel(entry.label, isEnd));
      entry.length = length;
      if (doubtful.has(entry.label) && isKnown(entry.value)) {
        entry.value = NaN;
        report.add('length-changed', entry.row);
      }
    }
    // Readings of different lengths cannot be added up as if they were alike.
    const types = sources.filter(({ flow }) => flow === FLOWS[f]);
    for (const source of types.length > 1 ? types : []) {
      const own = list.filter((entry) => entry.source === source);
      for (const [day, { step, clear }] of labelsByDay(own, isEnd)) {
        if (!clear || step === lengths.get(day).length) continue;
        const { row } = own.find(({ label }) => dayOfLabel(label, isEnd) === day);
        throw new InputError('type-lengths', { line: lines[row], type: source.type, minutes: step, others: lengths.get(day).length });
      }
    }
  });
}

// Gives every reading its instant: a Map for each source, from start instant to reading.
function placeEntries({ entries, sources, wide }, { clock }, isEnd, report, leftOut, lines) {
  const zone = clock.type === 'fixed' ? null : timeZone(clock.zone);
  if (!zone) need(Number.isInteger(clock.offsetMinutes) && Math.abs(clock.offsetMinutes) <= MAX_OFFSET, 'clock');
  const placed = new Map(sources.map((source) => [source, new Map()]));
  const twice = new Map(); // rows at a time that happens twice
  const ends = new Map(); // how often an end time that happens twice was seen
  const skipped = [];
  const duplicates = new Set();
  const ignored = new Set();
  let conflict = null;

  function place(entry, start, value = entry.value) {
    const { row, quality, length, source } = entry;
    const readings = placed.get(source);
    const earlier = readings.get(start);
    if (!earlier) {
      readings.set(start, { start, length, value, quality, row });
    } else if (Object.is(earlier.value, value)) {
      earlier.quality = firstQuality(earlier.quality, quality);
      duplicates.add(row);
      report.add('duplicate', row);
    } else {
      const [line, otherLine] = [lines[earlier.row], lines[row]].sort(ascending);
      if (!conflict || line < conflict.line) conflict = { line, otherLine, count: conflict?.count ?? 0 };
      conflict.count++;
    }
  }

  for (const entry of entries) {
    const { label, length, offset, source, value, row } = entry;
    const start = isEnd ? label - length : label;
    if (offset !== null) {
      place(entry, start - offset);
    } else if (clock.type === 'fixed') {
      place(entry, start - clock.offsetMinutes);
    } else if (clock.type === 'standard') {
      place(entry, start - zone.standardOffsetAt(start));
    } else {
      let shown = start;
      let instants = zone.fromLocal(shown);
      const endInstants = isEnd && (instants.length !== 1 || !wide) ? zone.fromLocal(label) : [];
      if (instants.length === 1 && endInstants.length === 2) {
        // Clocks go back at the end of this interval. The last interval before they do ends at the
        // same time on the clock, so if the time is there again it is that one.
        const key = `${label} ${source.type}`;
        ends.set(key, (ends.get(key) ?? 0) + 1);
        if (ends.get(key) === 2) {
          shown = zone.toLocal(endInstants[1] - length);
          instants = zone.fromLocal(shown);
        }
      }
      if (instants.length === 1) {
        place(entry, instants[0]);
      } else if (instants.length === 0) {
        skipped.push({ entry, start: endInstants.length > 0 ? endInstants[0] - length : null });
      } else if (wide) {
        instants.forEach((instant) => place(entry, instant, NaN));
        if (isKnown(value)) report.add('repeated-hour', row);
      } else {
        const key = `${shown} ${source.type}`;
        if (!twice.has(key)) twice.set(key, { instants, list: [] });
        twice.get(key).list.push(entry);
      }
    }
  }

  for (const { instants, list } of twice.values()) {
    if (list.length === 2) {
      list.forEach((entry, i) => place(entry, instants[i]));
    } else {
      instants.forEach((instant) => place(list[0], instant, NaN));
      list.forEach(({ row }) => report.add('repeated-hour', row));
    }
  }

  // The clock face skipped the start, so the end finds the interval unless a normal row has it.
  const hasReading = (flow, start) => sources.some((source) =>
    source.flow === flow && isKnown(placed.get(source).get(start)?.value ?? NaN));
  const usable = skipped.map(({ entry, start }) => start !== null && !hasReading(entry.source.flow, start));
  skipped.forEach(({ entry, start }, i) => {
    if (usable[i]) {
      const readings = placed.get(entry.source);
      if (!isKnown(readings.get(start)?.value ?? 0)) readings.delete(start);
      place(entry, start);
    } else {
      if (!wide) ignored.add(entry.row);
      if (isKnown(entry.value)) report.add('skipped-hour', entry.row);
    }
  });
  if (conflict) throw new InputError('duplicate-differs', conflict);
  leftOut.duplicate = duplicates.size;
  leftOut.skippedHour = ignored.size;
  return placed;
}

const firstQuality = (a, b) => (QUALITIES.indexOf(b) < QUALITIES.indexOf(a) ? b : a);

// Types that take turns, such as peak and off-peak, are one group: at most a few intervals have both.
function groupTypes(types) {
  const shareMost = (a, b) => {
    const [small, large] = a.starts.size < b.starts.size ? [a.starts, b.starts] : [b.starts, a.starts];
    let shared = 0;
    for (const start of small.keys()) if (large.has(start)) shared++;
    return shared > small.size / 2;
  };
  const groups = [];
  for (const type of types) {
    const group = groups.find((members) => !members.some((member) => shareMost(member, type)));
    if (group) group.push(type);
    else groups.push([type]);
  }
  return groups.map((members) =>
    ({ members, names: members.map(({ name }) => name), starts: new Set(members.flatMap(({ starts }) => [...starts.keys()])) }));
}

// Map: UTC+10 day -> how many minutes of it readings cover.
function coverage(readings) {
  const days = new Map();
  for (const { start, length } of readings) {
    const day = Math.floor((start + 600) / DAY);
    days.set(day, (days.get(day) ?? 0) + length);
  }
  return days;
}

// Do readings usually cover the whole of a day they have rows for?
function isRegular(days) {
  let full = 0;
  for (const covered of days.values()) if (covered >= REGULAR) full++;
  return full > days.size / 2;
}

const minuteOfDay = (start) => (start + 600) % DAY;

// On what part of its days does one type have a row at the time of day of another's rows?
function presence({ slots, days }, starts) {
  let sum = 0;
  for (const start of starts.keys()) sum += slots.get(minuteOfDay(start)) ?? 0;
  return sum / starts.size / days.size;
}

// Names of the types that are in a group only because rows of the main type are missing. Such a type does
// not take turns with it: either their days are not whole together, or the main type usually has rows then.
function findGapFillers(members) {
  if (members.length < 2) return [];
  const all = members.map(({ name, starts }) => {
    const slots = new Map();
    for (const start of starts.keys()) slots.set(minuteOfDay(start), (slots.get(minuteOfDay(start)) ?? 0) + 1);
    return { name, starts, slots, days: coverage(starts.values()) };
  });
  const together = new Map();
  for (const { days } of all) for (const [day, covered] of days) together.set(day, (together.get(day) ?? 0) + covered);
  const order = [...together.keys()].sort(ascending);
  const [first, last] = [order[0], order.at(-1)];
  return all.filter((type) => {
    if (isRegular(type.days)) return false;
    const days = [...type.days.keys()];
    const inner = days.filter((day) => day > first && day < last); // a file may start or end within a day
    if (inner.length > 0 && !isRegular(new Map(inner.map((day) => [day, together.get(day)])))) return true;
    return all.some((other) => other !== type && presence(other, type.starts) >= USUAL
      && days.filter((day) => other.days.has(day)).length > days.length / 2);
  });
}

// Makes intervals unknown that lack a group they need. Every column is needed all the time, as a blank
// cell says that a reading is missing. A type is needed only if it is regular, from its first row to its last.
function requireGroups(types, sorted, areColumns, report) {
  const groups = groupTypes(types);
  for (const { name, starts } of groups.flatMap((group) => findGapFillers(group.members))) {
    for (const { start, row } of sorted) if (!starts.has(start)) report.add('partial-types', row, { types: [name] }, name);
  }
  if (groups.length < 2) return;
  for (const group of groups) {
    const has = ({ start }) => group.starts.has(start);
    const regular = areColumns || isRegular(coverage(sorted.filter(has)));
    const first = areColumns ? 0 : sorted.findIndex(has);
    const last = areColumns ? sorted.length - 1 : sorted.findLastIndex(has);
    sorted.forEach((reading, i) => {
      if (has(reading)) return;
      if (!regular || i < first || i > last) {
        report.add('partial-types', reading.row, { types: group.names }, group.names.join());
      } else if (isKnown(reading.value)) {
        reading.value = NaN;
        report.add('type-missing', reading.row);
      }
    });
  }
}

// One flow's readings in time order, with its types or columns added together.
function addTypes(all, unit, areColumns, report, lines) {
  // Of several columns only some may have a value, such as peak or off-peak. requireGroups judges the blanks.
  const several = areColumns && all.length > 1;
  const types = several
    ? all.map(({ name, starts }) => ({ name, starts: new Map([...starts].filter(([, { value }]) => isKnown(value))) }))
    : all;
  const readings = new Map();
  for (const type of types) {
    for (const [start, reading] of type.starts) {
      const sum = readings.get(start);
      if (sum) {
        sum.value += reading.value;
        sum.quality = firstQuality(sum.quality, reading.quality);
      } else {
        readings.set(start, { ...reading });
      }
    }
  }
  // Where every column is blank there is nothing to judge.
  if (several) for (const type of all) for (const [start, reading] of type.starts) if (!readings.has(start)) readings.set(start, { ...reading });
  const sorted = [...readings.values()].sort((a, b) => a.start - b.start);
  if (types.length > 1) requireGroups(types, sorted, areColumns, report);
  let bad = null;
  for (const reading of sorted) {
    if (unit === 'Wh') reading.value /= 1000;
    if (unit === 'kW') reading.value = reading.value * reading.length / 60;
    if (reading.value > MAX_KWH) {
      const line = lines[reading.row];
      bad = { line: Math.min(line, bad?.line ?? line), count: (bad?.count ?? 0) + 1, reason: 'too-large', value: '', column: null };
    }
  }
  if (bad) throw new InputError('bad-row', bad);
  return sorted;
}

// UTC+10, or if the readings do not line up with it, the standard time or fixed offset of the file.
function outputOffset(readings, { type, zone, offsetMinutes }, lines) {
  const offsets = [600];
  if (zone) offsets.push(timeZone(zone).standardOffsetAt(readings[0].start));
  if (type === 'fixed') offsets.push(offsetMinutes);
  const tried = offsets.map((offset) =>
    ({ offset, wrong: readings.filter(({ start, length }) => (start + offset) % length !== 0) }));
  const best = tried.reduce((a, b) => (b.wrong.length < a.wrong.length ? b : a));
  if (best.wrong.length > 0) {
    const first = best.wrong.reduce((a, b) => (lines[b.row] < lines[a.row] ? b : a));
    throw new InputError('misaligned', { line: lines[first.row], count: best.wrong.length, minutes: first.length });
  }
  return best.offset;
}

// Map: output day -> { minutes, values, quality }.
function buildDays(readings, offset) {
  const days = new Map();
  const dayOf = ({ start }) => Math.floor((start + offset) / DAY);
  for (const reading of readings) {
    const day = dayOf(reading);
    days.set(day, { minutes: Math.max(days.get(day)?.minutes ?? 0, reading.length) });
  }
  for (const record of days.values()) {
    const count = DAY / record.minutes;
    record.values = new Float64Array(count);
    record.quality = new Array(count).fill('A');
    record.covered = new Uint8Array(count);
  }
  // The file's days and the output's can start at different times, so an output day may have
  // readings of two lengths. The shorter are added up to the longer.
  for (const reading of readings) {
    const { minutes, values, quality, covered } = days.get(dayOf(reading));
    const slot = Math.floor((reading.start + offset) % DAY / minutes);
    values[slot] += reading.value;
    quality[slot] = firstQuality(quality[slot], reading.quality);
    covered[slot] += reading.length;
  }
  for (const [day, { minutes, values, quality, covered }] of days) {
    values.forEach((value, i) => {
      if (covered[i] !== minutes) values[i] = NaN;
      if (!isKnown(values[i])) quality[i] = 'N';
    });
    days.set(day, { minutes, values, quality: quality.join('') });
  }
  return days;
}

// { nem12, issues, preview, summary, suggestedTimes }.
// preview: the first readings, as { start, minutes, import, export }. NaN is unknown, and null
//   means the file has nothing for that flow.
// summary: { start, end, offsetMinutes, lengths, import, export, rows, newestFirst, midnight }.
//   import and export are totals of the known readings in kWh, or null. rows is { total, used,
//   leftOut: { separate, ignore, notReadings, totals, duplicate, skippedHour } }.
//   midnight is how end times of 0:00 were read.
// suggestedTimes: the times of each rate if the types of power bought show them, or null. See label-times.js.
export function convert(table, mapping) {
  const { rows, lines } = table;
  const report = createReport(lines);
  const leftOut = { separate: 0, ignore: 0, notReadings: 0, totals: 0, duplicate: 0, skippedHour: 0 };
  const isEnd = mapping.timeMarks === 'end';
  const read = readEntries(table, mapping, report, leftOut);
  const { entries, sources } = read;

  const newestFirst = isNewestFirst(entries.map(({ label }) => label));
  if (newestFirst) entries.reverse();
  const midnight = isEnd && entries.some((entry) => entry.midnight) ? mapping.midnight ?? findMidnight(entries) : null;
  if (midnight === 'ending') for (const entry of entries) if (entry.midnight) entry.label += DAY;

  setLengths(entries, sources, isEnd, report, lines);
  const placed = placeEntries(read, mapping, isEnd, report, leftOut, lines);
  const typesByFlow = FLOWS.map((flow) =>
    sources.filter((source) => source.flow === flow).map((source) => ({ name: source.type, starts: placed.get(source) })));
  const flows = typesByFlow.map((types) =>
    (types.length > 0 ? addTypes(types, mapping.unit, mapping.energy.kind === 'columns', report, lines) : null));
  const readings = flows.flatMap((list) => list ?? []);
  if (readings.length === 0) throw new InputError('no-rows');
  const offsetMinutes = outputOffset(readings, mapping.clock, lines);
  const start = readings.reduce((least, reading) => Math.min(least, reading.start), Infinity);
  const end = readings.reduce((most, reading) => Math.max(most, reading.start + reading.length), -Infinity);
  const dayOf = (instant) => Math.floor((instant + offsetMinutes) / DAY);
  if (dayOf(end - 1) - dayOf(start) + 1 > MAX_DAYS) throw new InputError('too-long', { start, end });

  const days = flows.map((list) => list && buildDays(list, offsetMinutes));
  const allDays = [...new Set(days.flatMap((map) => [...(map?.keys() ?? [])]))].sort(ascending);

  const channels = [];
  const implausible = [];
  const totals = days.map((map, f) => {
    if (!map) return null;
    // A day with rows for the other flow only is unknown in this one.
    for (const day of allDays) {
      const minutes = days[1 - f]?.get(day)?.minutes;
      if (!map.has(day)) map.set(day, { minutes, values: new Float64Array(DAY / minutes).fill(NaN), quality: 'N'.repeat(DAY / minutes) });
    }
    channels.push({ nmi: 'CONVERTED', suffix: ['E1', 'B1'][f], serial: '', direction: FLOWS[f], days: map });
    let total = 0;
    let known = 0; // minutes
    for (const { minutes, values } of map.values()) {
      for (const value of values) {
        if (!isKnown(value)) continue;
        total += value;
        known += minutes;
      }
    }
    const perDay = total * DAY / known; // NaN if nothing is known
    if (perDay > PLAUSIBLE + 1e-6) implausible.push({ code: 'implausible-energy', flow: FLOWS[f], perDay });
    return total;
  });
  const suggestedTimes = mapping.energy.kind === 'typed'
    ? findTimes(typesByFlow[0].filter(({ name }) => !isBlank(name)), mapping.clock.zone) : null;
  const total = rows.length - (mapping.headerRow == null ? 0 : mapping.headerRow + 1);
  return {
    nem12: writeNem12({ channels, offsetMinutes, suggestedTimes }),
    issues: [...report.list(), ...implausible],
    preview: firstReadings(flows),
    summary: {
      start, end, offsetMinutes,
      lengths: [...new Set(channels.flatMap((channel) => [...channel.days.values()].map(({ minutes }) => minutes)))].sort(ascending),
      import: totals[0], export: totals[1],
      rows: { total, used: total - Object.values(leftOut).reduce((sum, count) => sum + count, 0), leftOut },
      newestFirst, midnight
    },
    suggestedTimes
  };
}

function firstReadings(flows) {
  const firsts = flows.map((list) => list && new Map(list.slice(0, PREVIEW).map((reading) => [reading.start, reading])));
  const starts = [...new Set(firsts.flatMap((map) => [...(map?.keys() ?? [])]))].sort(ascending).slice(0, PREVIEW);
  return starts.map((start) => {
    const [bought, sold] = firsts.map((map) => map && (map.get(start) ?? null));
    return {
      start, minutes: (bought ?? sold).length,
      import: firsts[0] && (bought?.value ?? NaN),
      export: firsts[1] && (sold?.value ?? NaN)
    };
  });
}
