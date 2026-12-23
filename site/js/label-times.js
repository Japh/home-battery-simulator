// The days, hours and clock of each rate, worked out from the labels of a file's readings, kept in a downloaded
// file and compared with a plan. docs/METHOD.md, section 10.
//
// Everywhere, suggestedTimes is null or
//   { zone, clock: 'local' or 'standard', rates: [{ name, times: [{ days, from, to }] }], rest }
// with days, from and to as in a plan's periods, and rest the name of the rate at all other times.

import { checkPlan } from './plan.js';
import { DAY, isTimeZone, labelParts, timeZone, toLabel } from './time.js';

const WEEK = [0, 1, 2, 3, 4, 5, 6];
const YEAR = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MOST_LABELS = 4;
const MOST_TIMES = 3; // for one rate
const LEAST_READINGS = 4; // in a cell
const CLEAN = 0.8; // of a cell's readings have the same label
// Readings at one time of day without the usual label, in a row or with one usual one among them. Public
// holidays never run this long.
const CHANGED_WEEKS = 4; // on one weekday
const CHANGED_DAYS = 7; // over the weekdays that have the same hours
const NAME_LENGTH = 30;
const USUAL_NAMES = [[/(off|non|out[^a-z0-9]*of|outside)[^a-z0-9]*peak/i, 'Off-peak'], [/shoulder/i, 'Shoulder'], [/peak/i, 'Peak']];
export const [OFF_PEAK, SHOULDER, PEAK] = USUAL_NAMES.map(([, name]) => name);

const START = 'HBSIM times 1'; // the 1 is the version of what follows
const MAX_TEXT = 240; // characters, the most that NEM12 allows in a reason description

// Offsets on 1 January and 1 July. They differ in a zone with daylight saving.
const offsetsIn = (zoneName, year) => [1, 7].map((month) => timeZone(zoneName).offsetAt(toLabel(year, month, 1)));

function hasDaylightSaving(zoneName, year) {
  const [january, july] = offsetsIn(zoneName, year);
  return january !== july;
}

// The readings that say something about labels, oldest first, as { start, length, label }. label is an index in
// `types`, or types.length where several labels are above zero, so that none is right for the whole interval.
function labelledReadings(types) {
  const list = [];
  types.forEach(({ starts }, label) => {
    for (const [start, { length, value }] of starts) {
      const others = types.map((type, i) => (i === label ? undefined : type.starts.get(start))).filter(Boolean);
      if (others.length === 0 ? Number.isNaN(value) : !(value > 0)) continue;
      const isShared = others.some((other) => other.value > 0);
      // Only the first of several labels adds the interval.
      if (isShared && types.findIndex((type) => type.starts.get(start)?.value > 0) !== label) continue;
      list.push({ start, length, label: isShared ? types.length : label });
    }
  });
  return list.sort((a, b) => a.start - b.start);
}

// Calls visit(cell, label) for every cell of the week that each reading covers, in order, until it returns true.
// Cells are counted from Sunday at 0:00. Says whether it did.
function someCell(readings, step, toClock, visit) {
  const size = DAY / step;
  for (const { start, length, label } of readings) {
    const from = toClock(start);
    for (let at = Math.floor(from / step) * step; at < from + length; at += step) {
      const day = Math.floor(at / DAY);
      const weekday = (day + 4) % 7; // day 0 was a Thursday
      if (visit(weekday * size + (at - day * DAY) / step, label)) return true;
    }
  }
  return false;
}

// { cells, agreed, isClean }: the most common label of each cell of the week, how many readings have that of
// their cell, and whether every cell has enough readings and few of them differ.
function findCells(readings, step, labels, toClock) {
  const counts = Array.from({ length: 7 * DAY / step }, () => new Array(labels + 1).fill(0));
  someCell(readings, step, toClock, (cell, label) => { counts[cell][label]++; });
  let agreed = 0;
  let isClean = true;
  const cells = counts.map((all) => {
    const total = all.reduce((sum, count) => sum + count, 0);
    const most = Math.max(...all.slice(0, labels));
    if (total < LEAST_READINGS || most / total < CLEAN) isClean = false;
    agreed += most;
    return all.indexOf(most);
  });
  return { cells, agreed, isClean };
}

// Counts readings without the usual label. add() says whether there were `most` in some place of `places`, with
// at most one usual reading among them.
function createRuns(places, most) {
  const before = new Uint32Array(places); // in a row before the last usual one
  const since = new Uint32Array(places);
  return {
    add(place, isUsual) {
      if (isUsual) {
        before[place] = since[place];
        since[place] = 0;
        return false;
      }
      since[place]++;
      return before[place] + since[place] >= most;
    }
  };
}

// Is there a time of day with other labels for weeks? A changed plan or a short season is lost in the cells.
function changesOverTime(readings, step, toClock, cells) {
  const size = DAY / step;
  const hours = WEEK.map((day) => cells.slice(day * size, (day + 1) * size).join());
  const firstAlike = hours.map((text) => hours.indexOf(text)); // stands for all weekdays with the same hours
  const onWeekday = createRuns(cells.length, CHANGED_WEEKS);
  const onAlike = createRuns(cells.length, CHANGED_DAYS);
  return someCell(readings, step, toClock, (cell, label) => {
    const isUsual = label === cells[cell];
    const isChanged = onWeekday.add(cell, isUsual);
    return onAlike.add(firstAlike[Math.floor(cell / size)] * size + cell % size, isUsual) || isChanged;
  });
}

// The cells of one label as times. Days with the same run share a time.
function timesOf(cells, label) {
  const size = cells.length / 7;
  const step = DAY / size;
  const runs = WEEK.map((day) => {
    const list = [];
    for (let slot = 0; slot < size; slot++) {
      if (cells[day * size + slot] !== label) continue;
      if (list.at(-1)?.to === slot * step) list.at(-1).to += step;
      else list.push({ from: slot * step, to: (slot + 1) * step });
    }
    return list;
  });
  // A run that goes on after midnight is one time, unless it is a whole day or more.
  WEEK.forEach((day) => {
    const evening = runs[day].at(-1);
    const [morning] = runs[(day + 1) % 7];
    if (evening?.to !== DAY || morning?.from !== 0 || morning.to >= evening.from) return;
    evening.to = morning.to;
    runs[(day + 1) % 7].shift();
  });
  const times = [];
  runs.forEach((list, day) => list.forEach(({ from, to }) => {
    const same = times.find((time) => time.from === from && time.to === to);
    if (same) same.days.push(day);
    else times.push({ days: [day], from, to });
  }));
  const firstDay = ({ days }) => Math.min(...days.map((day) => (day + 6) % 7)); // from Monday
  return times.sort((a, b) => firstDay(a) - firstDay(b) || a.from - b.from);
}

const cut = (text, length) => text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '').trim(); // never half a character

// Without what would break a NEM12 field or the text below, or cannot be seen.
const cleanName = (text) => cut(text.replace(/[\p{Cc}\p{Cf}\p{Cs}\s",;|]+/gu, ' ').trim(), NAME_LENGTH);

export const usualName = (text) => USUAL_NAMES.find(([pattern]) => pattern.test(text))?.[1] ?? null;

// A name for each label: a usual one if only one label would get it, otherwise the label as written. '' if
// nothing is left of it.
function nameLabels(labels) {
  const usual = labels.map(usualName);
  const isShared = (name) => usual.indexOf(name) !== usual.lastIndexOf(name);
  const names = usual.map((name) => (name && !isShared(name) ? name : null));
  const taken = new Set(names.filter(Boolean).map((name) => name.toLowerCase()));
  return names.map((name, i) => {
    if (name) return name;
    const written = cleanName(labels[i]);
    let unique = written;
    for (let number = 2; taken.has(unique.toLowerCase()); number++) unique = `${cut(written, NAME_LENGTH - 2)} ${number}`;
    taken.add(unique.toLowerCase());
    return written && unique;
  });
}

// suggestedTimes for readings of power bought. `types` has { name, starts } for each label, where starts is a
// Map: instant -> { length, value }.
export function findTimes(types, zoneName) {
  if (types.length < 2 || types.length > MOST_LABELS || !isTimeZone(zoneName)) return null;
  // In a fixed order, so that the order of the rows makes no difference.
  const labels = [...types].sort((a, b) => (a.name < b.name ? -1 : 1));
  const readings = labelledReadings(labels);
  if (readings.length === 0) return null;
  const step = readings.reduce((least, { length }) => Math.min(least, length), Infinity);
  const zone = timeZone(zoneName);
  const [first, last] = [readings[0], readings.at(-1)].map(({ start }) => labelParts(start).year);
  const hasYearWithMove = Array.from({ length: last - first + 1 }, (_, i) => first + i).some((year) => hasDaylightSaving(zoneName, year));
  // Some clocks move only between those two dates, as in Morocco.
  const isMoving = hasYearWithMove || readings.some(({ start }) => zone.offsetAt(start) !== zone.standardOffsetAt(start));

  const clocks = (isMoving ? ['local', 'standard'] : ['local']).map((clock) => {
    const toClock = clock === 'local' ? zone.toLocal : zone.toStandard;
    return { clock, toClock, ...findCells(readings, step, labels.length, toClock) };
  });
  const clean = clocks.filter(({ isClean }) => isClean);
  if (clean.length !== 1) return null; // with two, the file does not show which clock it is
  const [{ clock, toClock, cells, agreed }] = clean;
  // A few wrong labels can spoil one cell of the right clock and none of the other.
  if (clocks.some((other) => other.clock !== clock && other.agreed >= agreed)) return null;
  // Where the clocks of 1 January and 1 July are the same, a plan is always taken to be on local time.
  if (clock === 'standard' && !hasDaylightSaving(zoneName, last)) return null;
  if (changesOverTime(readings, step, toClock, cells)) return null;

  const found = [...new Set(cells)].sort((a, b) => a - b).map((label) =>
    ({ text: labels[label].name, times: timesOf(cells, label), size: cells.filter((cell) => cell === label).length }));
  if (found.length < 2) return null;
  const names = nameLabels(found.map(({ text }) => text));
  if (names.includes('')) return null;
  found.forEach((one, i) => { one.name = names[i]; });
  const longest = (list) => list.reduce((a, b) => (b.size > a.size ? b : a));
  const offPeak = found.filter(({ text }) => usualName(text) === OFF_PEAK);
  const rest = longest(offPeak.length > 0 ? offPeak : found);
  const rank = ({ name }) => [PEAK, SHOULDER, name].indexOf(name);
  const timed = found.filter((one) => one !== rest).sort((a, b) => rank(a) - rank(b) || a.size - b.size);
  if (timed.some(({ times }) => times.length > MOST_TIMES)) return null;
  return { zone: zoneName, clock, rates: timed.map(({ name, times }) => ({ name, times })), rest: rest.name };
}

const timeText = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`;

// For the reason description of a NEM12 record, such as
// "HBSIM times 1;Australia/Hobart;standard;Off-peak;Peak|12345 0700-1000|12345 1600-2100". null if it does not fit.
export function writeTimes({ zone, clock, rates, rest }) {
  const rateTexts = rates.map(({ name, times }) =>
    [name, ...times.map(({ days, from, to }) => `${days.join('')} ${timeText(from)}-${timeText(to)}`)].join('|'));
  const text = [START, zone, clock, rest, ...rateTexts].join(';');
  return text.length <= MAX_TEXT ? text : null;
}

function readTime(text) {
  const [, days, ...digits] = /^([0-6]{1,7}) (\d\d)(\d\d)-(\d\d)(\d\d)$/.exec(text) ?? [];
  if (days === undefined) return null;
  const [fromHour, fromMinute, toHour, toMinute] = digits.map(Number);
  return { days: [...days].map(Number), from: fromHour * 60 + fromMinute, to: toHour * 60 + toMinute };
}

// suggestedTimes from what writeTimes wrote. null for anything it would not have written.
export function readTimes(text) {
  if (text.length > MAX_TEXT) return null;
  const [start, zone, clock, rest, ...rateTexts] = text.split(';');
  if (start !== START || !/^[a-z][\w+/-]*$/i.test(zone ?? '') || !isTimeZone(zone)) return null;
  const rates = rateTexts.map((rateText) => {
    const [name, ...times] = rateText.split('|');
    return { name, times: times.map(readTime) };
  });
  const names = [rest, ...rates.map(({ name }) => name)];
  if (names.length < 2 || names.length > MOST_LABELS || names.some((name) => !name || cleanName(name) !== name)) return null;
  if (new Set(names.map((name) => name.toLowerCase())).size < names.length) return null;
  const isTime = (time) => time !== null && time.to > 0 && time.days.every((day, i) => i === 0 || day > time.days[i - 1]);
  if (!rates.every(({ times }) => times.length > 0 && times.length <= MOST_TIMES && times.every(isTime))) return null;
  const periods = rates.flatMap(({ name, times }, i) => times.map((time) => ({ name, rate: i, ...time, months: null })));
  if (checkPlan({ clock, baseRate: 0, periods, exportRate: 0, supplyPerDay: 0 }).length > 0) return null;
  const suggestedTimes = { zone, clock, rates, rest };
  return writeTimes(suggestedTimes) === text ? suggestedTimes : null; // such as 0660 for 0700
}

// Do the times also hold in the zone of the chosen place? They do if its clocks are the same.
export function timesSuitZone(suggestedTimes, zoneName, year) {
  const [ours, theirs] = [offsetsIn(suggestedTimes.zone, year), offsetsIn(zoneName, year)];
  return ours.every((offset, i) => offset === theirs[i]);
}

function covers({ days, from, to }, weekday, minute) {
  if (to > from) return days.includes(weekday) && minute >= from && minute < to;
  return (days.includes(weekday) && minute >= from) || (days.includes((weekday + 6) % 7) && minute < to);
}

// How a plan's times compare with the file's: null if there is nothing to compare, 'same', 'clock' if only the
// clock differs, or 'different' if one of its rates covers times that have two labels in the file. Periods with
// the same name are one rate. Each month is treated as repeating all week, as for the highest and lowest rate.
export function compareTimes(plan, suggestedTimes, year) {
  if (!plan || !suggestedTimes || plan.periods.length === 0) return null;
  const { zone, clock, rates, rest } = suggestedTimes;
  const fileTimes = rates.flatMap(({ name, times }) => times.map((time) => ({ name, ...time })));
  const edges = new Set([0, ...[...plan.periods, ...fileTimes].flatMap(({ from, to }) => [from, to % DAY])]);
  const labelOf = new Map(); // rate of the plan, or null for all other times -> its label in the file
  for (const month of YEAR) {
    const periods = plan.periods.filter(({ months }) => months === null || months.includes(month));
    for (const weekday of WEEK) {
      for (const minute of edges) {
        const label = fileTimes.find((time) => covers(time, weekday, minute))?.name ?? rest;
        const entered = periods.filter((period) => covers(period, weekday, minute)).map(({ name }) => name);
        for (const name of entered.length > 0 ? entered : [null]) {
          if (!labelOf.has(name)) labelOf.set(name, label);
          else if (labelOf.get(name) !== label) return 'different';
        }
      }
    }
  }
  return plan.clock !== clock && hasDaylightSaving(zone, year) ? 'clock' : 'same';
}
