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

// kWh in each hour of an average day.
function usualDay(measured) {
  if (!measured) return null;
  const total = measured.hourly.reduce((sum, value) => sum + value, 0);
  return measured.hourly.map((value) => (total > 0 ? (value / total) * measured.perDay : 0));
}

// `data` is the converted file as the NEM12 reader sees it, and `summary` comes from convert().
export function describeConversion(data, { summary, preview }, zoneName) {
  const measure = (direction) => {
    const channel = data.channels.find((one) => one.direction === direction);
    return channel ? measureChannel(channel, data.offsetMinutes, zoneName) : null;
  };
  const [bought, sent] = ['import', 'export'].map(measure);
  const views = [{ kind: 'start', instant: summary.start, rows: preview.slice(0, ROWS) }];
  for (const { instant, forward } of clockChanges(zoneName, summary.start, summary.end)) {
    const length = preview[0]?.minutes ?? 30;
    views.push({ kind: forward ? 'forward' : 'back', instant, rows: readingsFrom(data, instant - 2 * length, ROWS) });
  }
  const { start, end, leftOut } = periodOf(data, summary);
  return {
    period: { start, end, leftOut },
    perDay: { import: bought?.perDay ?? null, export: sent?.perDay ?? null },
    usualDay: { import: usualDay(bought), export: usualDay(sent) },
    views, ...countGaps(data, summary.start, summary.end)
  };
}

export const perDayText = (value) => (value === null ? 'None in this file' : `${kwh(value)} a day`);

const TO_CHECK = { columns: 'what each column holds', typed: 'what each name means', signed: 'what a minus sign means' };

const NIGHT = [21, 22, 23, 0, 1, 2, 3, 4]; // next to no sun anywhere in Australia, by the clock on the wall
const DEEP_NIGHT = [0, 1, 2, 3, 4]; // nor does a battery that sends the solar of the day in the evening last until here
const SOME = 0.05; // of the power sent
const HARDLY = 0.03; // a home with a battery sends a little all the time
const LONGEST = 8; // hours that hold most of what solar sends, on the longest days
const MIDDAY = [10, 15]; // where the middle of those hours can be, for panels facing east to west and with daylight saving

// { fit, text } about when power is sent. `hourly` has the kWh of each hour of a usual day, or is null if the file has none,
// and `kind` is how the file writes bought and sent. `fit` is 'solar' only if it can hardly be anything else, 'odd' if solar
// alone cannot be the reason, and 'unsure' for the rest, such as a battery that sends in the evening.
export function describeSentHours(hourly, kind) {
  const check = Object.hasOwn(TO_CHECK, kind) ? TO_CHECK[kind] : 'how power sent is written';
  const hours = hourly && busiestHours(hourly);
  if (!hours) return { fit: 'unsure', text: `No power is sent to the grid. If this home has solar, check ${check}.` };
  const total = hourly.reduce((sum, value) => sum + value, 0);
  const share = (some) => some.reduce((sum, hour) => sum + hourly[hour], 0) / total;
  const when = `Most power is sent between ${hoursText(hours)}.`;
  const middle = (hours.from + hours.length / 2) % 24;
  if (middle < 8 || middle > 20) return { fit: 'odd', text: `${when} Solar should peak near the middle of the day, so check ${check}, the place and the clock.` };
  if (share(DEEP_NIGHT) >= SOME) return { fit: 'odd', text: `${when} Some is sent between 12 am and 5 am, which solar cannot do, so check ${check}, the place and the clock.` };
  const isSolar = share(NIGHT) <= HARDLY && hours.length <= LONGEST && middle >= MIDDAY[0] && middle <= MIDDAY[1];
  if (isSolar) return { fit: 'solar', text: `${when} That looks like solar.` };
  return { fit: 'unsure', text: `${when} Solar alone usually sends most in the middle of the day. If this does not fit your home, check ${check}, the place and the clock.` };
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
