// What a conversion amounts to, for checking it before use.

import { buildReadings, suggestRoles } from '../readings.js';
import { DAY, labelParts, timeZone } from '../time.js';
import { clockTime, date, dateRange, kwh, plural } from './format.js';
import { busiestHours, hoursText, measureChannel, periodLabels } from './meter-entry.js';

const ROWS = 6;

// Clock changes between two instants, as { instant, forward }.
export function clockChanges(zoneName, start, end) {
  const { offsetAt } = timeZone(zoneName);
  const changes = [];
  for (let day = start; day < end; day += DAY) {
    const next = Math.min(day + DAY, end);
    if (offsetAt(day) === offsetAt(next)) continue;
    let instant = Math.ceil(day / 15) * 15;
    while (instant < next && offsetAt(instant) === offsetAt(day)) instant += 15;
    changes.push({ instant, forward: offsetAt(instant) > offsetAt(day) });
  }
  return changes;
}

// Readings that start from an instant on, as { start, minutes, import, export }. A flow is null if the file
// does not have it, and NaN if the reading is unknown.
function readingsFrom({ channels, offsetMinutes }, from, count) {
  const [bought, sent] = ['import', 'export'].map((direction) => channels.find((channel) => channel.direction === direction) ?? null);
  const rows = [];
  for (let day = Math.floor((from + offsetMinutes) / DAY); rows.length < count && day <= Math.floor((from + offsetMinutes) / DAY) + 1; day++) {
    const [a, b] = [bought?.days.get(day), sent?.days.get(day)];
    const minutes = Math.max(a?.minutes ?? 0, b?.minutes ?? 0);
    for (let i = 0; minutes > 0 && i < DAY / minutes && rows.length < count; i++) {
      const start = day * DAY - offsetMinutes + i * minutes;
      if (start < from) continue;
      const valueOf = (channel, record) => {
        if (!channel) return null;
        if (!record) return NaN;
        const each = minutes / record.minutes; // the shorter readings are added up
        return record.values.slice(i * each, (i + 1) * each).reduce((sum, value) => sum + value, 0);
      };
      rows.push({ start, minutes, import: valueOf(bought, a), export: valueOf(sent, b) });
    }
  }
  return rows;
}

// Known, blank and absent readings between the first and the last.
function countGaps({ channels, offsetMinutes }, start, end) {
  let blank = 0;
  const days = new Set();
  for (const channel of channels) {
    for (const [day, { minutes, values }] of channel.days) {
      days.add(day);
      values.forEach((value, i) => {
        const instant = day * DAY - offsetMinutes + i * minutes;
        if (Number.isNaN(value) && instant >= start && instant < end) blank++;
      });
    }
  }
  const all = Math.floor((end - 1 + offsetMinutes) / DAY) - Math.floor((start + offsetMinutes) / DAY) + 1;
  return { blank, emptyDays: Math.max(all - days.size, 0) };
}

// The time that will be used, which starts and ends where both flows are known. It is what step 1 shows later.
function periodOf(data, { start, end }) {
  try {
    return buildReadings(data, { nmi: null, roles: suggestRoles(data.channels), noExport: 'none' }).coverage;
  } catch (error) {
    if (error.name !== 'InputError') throw error;
    return { start, end, leftOut: { before: 0, after: 0 } }; // step 1 says what is wrong
  }
}

// `data` is the converted file as the NEM12 reader sees it, and `summary` comes from convert().
export function describeConversion(data, { summary, preview }, zoneName) {
  const measure = (direction) => {
    const channel = data.channels.find((one) => one.direction === direction);
    return channel ? measureChannel(channel, data.offsetMinutes, zoneName) : null;
  };
  const sent = measure('export');
  const views = [{ kind: 'start', instant: summary.start, rows: preview.slice(0, ROWS) }];
  for (const { instant, forward } of clockChanges(zoneName, summary.start, summary.end)) {
    const length = preview[0]?.minutes ?? 30;
    views.push({ kind: forward ? 'forward' : 'back', instant, rows: readingsFrom(data, instant - 2 * length, ROWS) });
  }
  const { start, end, leftOut } = periodOf(data, summary);
  return {
    period: { start, end, leftOut },
    perDay: { import: measure('import')?.perDay ?? null, export: sent?.perDay ?? null },
    sentHours: sent && busiestHours(sent.hourly), views, ...countGaps(data, summary.start, summary.end)
  };
}

export const perDayText = (value) => (value === null ? 'None in this file' : `${kwh(value)} a day`);

// { text, isOdd } about when power is sent, or null without any. Solar peaks near the middle of the day.
export function describeSentHours(hours) {
  if (!hours) return null;
  const middle = (hours.from + hours.length / 2) % 24;
  const isOdd = middle < 9 || middle > 16;
  const when = `Most power is sent between ${hoursText(hours)}.`;
  return {
    isOdd, text: isOdd ? `${when} Solar should peak near the middle of the day, so check the clock and whether times mark the start or end.`
      : `${when} With solar, this should be the middle of the day.`
  };
}

export const periodText = ({ period, data }, zone) => dateRange(...periodLabels({ coverage: period, offsetMinutes: data.offsetMinutes, zone }), { short: true });

export function viewName({ kind, instant }, zoneName) {
  if (kind === 'start') return 'Start of the file';
  return `Clocks went ${kind === 'back' ? 'back' : 'forward'}, ${date(timeZone(zoneName).toLocal(instant), { short: true })}`;
}

export function readingName({ start, minutes }, zoneName) {
  const { toLocal } = timeZone(zoneName);
  const label = toLocal(start);
  return `${date(label, { short: true })}, ${clockTime(labelParts(label).minuteOfDay)} to ${clockTime(labelParts(toLocal(start + minutes)).minuteOfDay)}`;
}

export function readingValue(value) {
  if (value === null) return '–';
  return Number.isNaN(value) ? 'Missing' : String(Number(value.toFixed(3)));
}

// How a file on local time treats the clock changes in it: { text, isOdd }, or null if it says nothing.
export function describeClockFit({ views, issues, clock }, zoneName) {
  const forward = views.find(({ kind }) => kind === 'forward');
  if (clock !== 'local') return null;
  const has = (code) => issues.some((issue) => issue.code === code);
  if (forward && has('skipped-hour')) {
    const day = date(timeZone(zoneName).toLocal(forward.instant));
    return { isOdd: true, text: `The file has readings for ${day} in the hour that clocks skipped. It may stay on standard time.` };
  }
  // Only readings on both sides of a clock change, and in between, show how the file treats it.
  const isKnown = ({ import: bought, export: sent }) => [bought, sent].some((value) => value !== null && !Number.isNaN(value));
  const showsChange = ({ kind, instant, rows }) => kind !== 'start' && rows.some(({ start }) => start < instant) && rows.length === ROWS && rows.every(isKnown);
  if (views.some(showsChange) && !has('repeated-hour')) return { isOdd: false, text: 'The file changes with daylight saving, so this looks right.' };
  return null;
}

// Things to know that do not stop anything.
export function describeLeftOut({ rows: { leftOut } }, { blank, emptyDays }) {
  const notes = [];
  const rows = (count) => plural(count, 'row');
  if (blank > 0) notes.push(`${plural(blank, 'reading')} ${blank === 1 ? 'is' : 'are'} blank or not in the file. They are treated as missing, not zero.`);
  if (emptyDays > 0) notes.push(`${plural(emptyDays, 'day')} ${emptyDays === 1 ? 'has' : 'have'} no readings and ${emptyDays === 1 ? 'is' : 'are'} left out.`);
  if (leftOut.separate > 0) notes.push(`${rows(leftOut.separate)} for separate circuits ${leftOut.separate === 1 ? 'is' : 'are'} left out. A battery usually cannot supply a separate circuit.`);
  if (leftOut.ignore > 0) notes.push(`${rows(leftOut.ignore)} you chose not to use ${leftOut.ignore === 1 ? 'is' : 'are'} left out.`);
  if (leftOut.notReadings > 0) notes.push(`${rows(leftOut.notReadings)} without a reading, such as notes, ${leftOut.notReadings === 1 ? 'is' : 'are'} skipped.`);
  if (leftOut.totals > 0) notes.push(`${rows(leftOut.totals)} with totals ${leftOut.totals === 1 ? 'is' : 'are'} skipped.`);
  return notes;
}

export const downloadName = (name) => `${name.replace(/\.[^.]*$/, '') || 'meter-data'}-nem12.csv`;
