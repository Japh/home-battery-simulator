// Numbers, dates and lists as people read them.

import { DAY, labelParts } from '../time.js';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const shortDay = (day) => WEEKDAYS[day].slice(0, 3);
export const shortMonth = (month) => MONTHS[month - 1].slice(0, 3);

const CURRENCIES = {
  dollar: { symbol: '$', cents: 'cents', c: 'c' },
  pound: { symbol: '£', cents: 'pence', c: 'p' },
  euro: { symbol: '€', cents: 'cents', c: 'c' }
};
export const currencyOf = (id) => (Object.hasOwn(CURRENCIES, id) ? CURRENCIES[id] : CURRENCIES.dollar);

const NBSP = '\u00A0';

export function groupDigits(number, places = 0) {
  const [whole, fraction] = Math.abs(number).toFixed(places).split('.');
  const digits = whole.replace(/\B(?=(\d{3})+$)/g, ',') + (fraction ? `.${fraction}` : '');
  return number < 0 && Number(Math.abs(number).toFixed(places)) !== 0 ? `−${digits}` : digits;
}

// Whole dollars, with any minus sign before the symbol.
export function money(value, symbol = '$') {
  const digits = groupDigits(value);
  return digits.startsWith('−') ? `−${symbol}${digits.slice(1)}` : symbol + digits;
}

// The same whole dollars as a number, for sums that have to agree with the amounts shown.
export const shownDollars = (value) => Number(value.toFixed(0)) + 0;

export const kwh = (value, places = 1) => `${groupDigits(value, places)}${NBSP}kWh`;

// A share from 0 to 1.
export function percent(share) {
  if (share > 0 && share < 0.01) return 'less than 1%';
  // Just short of everything is not everything.
  if (share < 1 && share > 0.99) return '99%';
  return `${Math.round(share * 100)}%`;
}

const oneDecimal = (value) => String(Math.round(value * 10) / 10);
const plainNumber = (value) => String(Number(value.toFixed(2)));

export const plural = (count, one, many = `${one}s`) => `${groupDigits(count)} ${count === 1 ? one : many}`;

export function warranty(years) {
  return `${plainNumber(years)}${NBSP}${years === 1 ? 'year' : 'years'}`;
}
export const warrantyAdjective = (years) => `${plainNumber(years)}-year`;

// How long a battery takes to pay for itself, such as "8.5 years".
export function payback(years) {
  if (years < 0.95) return `less than a${NBSP}year`;
  if (years > 25) return `more than 25${NBSP}years`;
  const text = oneDecimal(years);
  return `${text}${NBSP}${text === '1' ? 'year' : 'years'}`;
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
export const numberWord = (count) => NUMBER_WORDS[count] ?? groupDigits(count);

export function list(items, last = 'and') {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`;
}

export const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// Minutes after midnight, such as "3 pm" or "3:30 pm". 1440 is 12 am.
export function clockTime(minutes) {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''}${NBSP}${hour < 12 ? 'am' : 'pm'}`;
}

// The calendar date of a label (see time.js).
export function date(label, { short = false, year = true } = {}) {
  const parts = labelParts(label);
  const month = short ? shortMonth(parts.month) : MONTHS[parts.month - 1];
  return `${parts.day} ${month}${year ? ` ${parts.year}` : ''}`;
}

export const dateTime = (label) => `${date(label, { short: true })}, ${clockTime(labelParts(label).minuteOfDay)}`;

// From one label up to another, naming the last day that has any of the time in it.
export function dateRange(start, end, { short = false } = {}) {
  const last = end - 1;
  if (Math.floor(start / DAY) === Math.floor(last / DAY)) return date(start, { short });
  const sameYear = labelParts(start).year === labelParts(last).year;
  return `${date(start, { short, year: !sameYear })} to ${date(last, { short })}`;
}

// The same as briefly as possible: "2025", "Mar 2025", "Mar to Aug 2025" or "Mar 2024 to Feb 2025".
export function monthRange(start, end) {
  const [first, last] = [labelParts(start), labelParts(end - 1)];
  const after = labelParts(end);
  if (first.year !== last.year) return `${shortMonth(first.month)} ${first.year} to ${shortMonth(last.month)} ${last.year}`;
  if (first.month === 1 && first.day === 1 && after.year > last.year) return String(last.year);
  return first.month === last.month ? `${shortMonth(first.month)} ${last.year}` : `${shortMonth(first.month)} to ${shortMonth(last.month)} ${last.year}`;
}

export function duration(minutes) {
  if (minutes < 60) return plural(minutes, 'minute');
  if (minutes < DAY) return `${oneDecimal(minutes / 60)} ${minutes === 60 ? 'hour' : 'hours'}`;
  const days = oneDecimal(minutes / DAY);
  return `${days} ${days === '1' ? 'day' : 'days'}`;
}

// "30 minutes", or "5 or 30 minutes".
export const lengths = (minutes) => `${list(minutes, 'or')} minutes`;

export function middleCut(text, most = 60) {
  if (text.length <= most) return text;
  const end = Math.floor((most - 1) / 2);
  return `${text.slice(0, most - 1 - end)}…${text.slice(-end)}`;
}
