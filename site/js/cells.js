// What a cell of a user's table says: a date, a time, a number or a quality.
// docs/METHOD.md, section 10. Every function returns null for text it cannot read.

import { LENGTHS, UNKNOWN } from './nem12.js';
import { DAY, labelParts, toLabel } from './time.js';

const MAX_LENGTH = 60; // Longer cells are not dates or times. This also bounds the patterns below.
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december'];
const DATE = /^(\d{1,4}|[a-z]{3,9})[-/., ]{1,2}(\d{1,2}|[a-z]{3,9})[-/., ]{1,2}(\d{1,4})$/i;
const TIME = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,9})?)?(?: ?([ap])\.?m\.?)?(?: ?(z|utc|[-+]\d\d(?::?\d\d)?))?$/i;
const MAX_OFFSET = 14 * 60;

export const QUALITIES = `NESF${UNKNOWN}A`; // the first that occurs is kept when readings are added together

function monthNumber(text) {
  if (/^\d/.test(text)) return Number(text);
  return MONTHS.findIndex((name) => name.startsWith(text.toLowerCase())) + 1;
}

// A day number. A month name, or eight digits together, make the order plain whatever `order` says.
export function readDate(text, order) {
  if (text.length > MAX_LENGTH) return null;
  const [, a, b, c] = /^(\d{4})(\d\d)(\d\d)$/.exec(text) ?? DATE.exec(text) ?? [];
  if (a === undefined) return null;
  let year = c;
  let month = b;
  let day = a;
  if (a.length === 4 && /\d/.test(a)) {
    if (order !== 'ymd' && /^\d/.test(b) && text.length !== 8) return null;
    [year, month, day] = [a, b, c];
  } else if (/\D/.test(a) || (order === 'mdy' && /\d/.test(b))) {
    [month, day] = [a, b];
  } else if (order === 'ymd' && /\d/.test(b)) {
    return null;
  }
  if (![2, 4].includes(year.length) || day.length > 2) return null;
  const parts = { year: Number(year) + (year.length === 2 ? 2000 : 0), month: monthNumber(month), day: Number(day) };
  if (parts.year < 1980) return null; // before any interval meter, so not a date
  const label = toLabel(parts.year, parts.month, parts.day);
  const actual = labelParts(label);
  return actual.month === parts.month && actual.day === parts.day ? label / DAY : null;
}

// { minutes, midnight, offset }: minutes after midnight, up to 1440; whether it is written as the
// start of a day, which for an end time may mean either end of its date; and its own offset or null.
export function readTime(input) {
  if (input.length > MAX_LENGTH) return null;
  const text = /^\d{4}$/.test(input) ? `${input.slice(0, 2)}:${input.slice(2)}` : input;
  const [found, hours, minute, second = '0', half = '', zone = ''] = TIME.exec(text) ?? [];
  if (!found) return null;
  let hour = Number(hours);
  if (half) {
    const afternoon = half.toLowerCase() === 'p';
    if (afternoon ? hour === 0 : hour > 12) return null;
    if (afternoon && hour < 12) hour += 12;
    if (!afternoon && hour === 12) hour = 0;
  }
  let minutes = hour * 60 + Number(minute);
  if (Number(second) === 59) minutes += 1;
  else if (Number(second) !== 0) return null;
  if (minutes > DAY) return null;
  let offset = null;
  if (zone) {
    const [, sign, h, m = 0] = /^([-+])(\d\d):?(\d\d)?$/.exec(zone) ?? [null, '+', 0, 0];
    // 01:00-02:00 is a range. A negative offset is only accepted after seconds.
    if (sign === '-' && !/:\d\d:/.test(text)) return null;
    offset = (sign === '-' ? -1 : 1) * (Number(h) * 60 + Number(m)) + 0;
    if (Math.abs(offset) > MAX_OFFSET) return null;
  }
  return { minutes, midnight: minutes === 0, offset };
}

// Splits a date with a time after it: [date, time], with time '' if there is none.
export function splitDateTime(text) {
  const colon = text.length > MAX_LENGTH ? -1 : text.indexOf(':');
  const [, gap = ''] = /([T, ]{1,3})\d{1,2}$/i.exec(text.slice(0, Math.max(colon, 0))) ?? [];
  if (!gap) return [text, ''];
  const at = text.lastIndexOf(gap, colon - 1);
  return [text.slice(0, at), text.slice(at + gap.length)];
}

// The time a wide column is for, from a heading such as "0:30" or "00:00 - 00:30".
export function readHeading(text, timeMarks) {
  if (text.length > MAX_LENGTH) return null;
  const [, start, end] = /^(\d[\d:. apm]*?) ?(?:-|–|to) ?(\d.*)$/i.exec(text) ?? [null, text, text];
  const times = [readTime(start), readTime(end)];
  return times.includes(null) ? null : { ...times[timeMarks === 'end' ? 1 : 0], range: start !== end };
}

// If the headings from `first` on are 1, 2, 3 and so on for exactly the intervals of a day: how many there
// are and the minutes in each, as { minutes, length }. Otherwise null.
export function intervalNumbers(names, first = 0) {
  let length = 0;
  while (/^\d{1,3}$/.test(names[first + length] ?? '') && Number(names[first + length]) === length + 1) length++;
  const minutes = DAY / length;
  return LENGTHS.includes(minutes) ? { minutes, length } : null;
}

// The times of a wide file's headings, null where one is not a time.
export function readHeadings(names, timeMarks) {
  const { minutes, length } = intervalNumbers(names) ?? {};
  if (length !== names.length) return names.map((name) => readHeading(name, timeMarks));
  return names.map((_, i) => ({ minutes: (timeMarks === 'end' ? i + 1 : i) * minutes, midnight: false, offset: null, range: true }));
}

// The time in a row, which may also be a range as long as an interval, such as "00:00 - 00:30".
export function readRowTime(text, timeMarks) {
  const time = readTime(text);
  if (time) return time;
  const [start, end] = [readHeading(text, 'start'), readHeading(text, 'end')];
  const length = start && end && (end.minutes - start.minutes + DAY) % DAY;
  return LENGTHS.includes(length) || LENGTHS.includes(length + 1) ? (timeMarks === 'end' ? end : start) : null;
}

export const isBlank = (text) => text === '' || /^(n\/?a|null|nan|[-–—]{1,3})$/i.test(text);

// Numbers with thousands separators, by their decimal mark. The other mark separates the thousands.
export const DECIMAL_MARKS = ['.', ','];
const GROUPED = { '.': /^[-+]?(?!0,)\d{1,3}(,\d{3})+(\.\d*)?$/, ',': /^[-+]?(?!0\.)\d{1,3}(\.\d{3})+(,\d*)?$/ };

// NaN for a blank cell, which is an unknown reading. `decimal` is one of DECIMAL_MARKS.
export function readNumber(text, decimal) {
  if (isBlank(text)) return NaN;
  if (text.length > MAX_LENGTH) return null;
  const ungrouped = GROUPED[decimal].test(text) ? text.replaceAll(decimal === ',' ? '.' : ',', '') : text;
  if (decimal === ',' && ungrouped.includes('.')) return null;
  const plain = decimal === ',' ? ungrouped.replace(',', '.') : ungrouped;
  return /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d{1,3})?$/i.test(plain) ? Number(plain) + 0 : null; // + 0 turns -0 into 0
}

// The decimal mark in some columns: { decimal, sample }. The first number that only one mark can explain, such as
// 0,5 or 1,234.5, settles it. If there is none, numbers such as 1,234 can mean two things: decimal is null and
// sample the first of them. Without commas a full stop is the decimal mark.
export function findDecimal(rows, columns) {
  let sample = null;
  for (const row of rows) {
    for (const column of columns) {
      const text = row[column] ?? '';
      if (!/[.,]/.test(text)) continue;
      const fits = DECIMAL_MARKS.filter((mark) => readNumber(text, mark) !== null);
      if (fits.length === 1) return { decimal: fits[0], sample: null };
      if (fits.length === 2 && text.includes(',')) sample ??= text;
    }
  }
  return { decimal: sample === null ? '.' : null, sample };
}

// Does a column answer yes or no to whether readings are estimated? N there does not mean missing.
export function asksIfEstimated(heading, cells) {
  return /estimat/i.test(heading)
    && cells.every((text) => text === heading || /^n$/i.test(text) || readQuality(text) === null);
}

const YES_NO = new Map([['yes', 'E'], ['y', 'E'], ['no', 'A'], ['n', 'A']]);
export const isYesNo = (text) => YES_NO.has(text.toLowerCase());
export const readEstimated = (text) => YES_NO.get(text.toLowerCase()) ?? null;

export function readQuality(text) {
  if (/^[nesfa]$/i.test(text)) return text.toUpperCase();
  const [word] = /^(actual|estimate|substitute|final|missing)/i.exec(text) ?? [];
  if (!word) return null;
  return word.toLowerCase() === 'missing' ? 'N' : word[0].toUpperCase();
}
