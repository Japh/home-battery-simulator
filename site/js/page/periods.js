// The months and weeks that the charts of an answer show, and what the battery saves in them. `details` is from
// examineBattery() in detail.js, and docs/METHOD.md, section 7, says what is counted.

import { daysTogether, EDGE } from '../detail.js';
import { DAY } from '../time.js';
import { exactMoney } from './answer-words.js';
import { money, shortMonth, shownDollars } from './format.js';

const WEEK = 7;
const YEAR = 12; // months at a time
const HARDLY = 60; // minutes: with no more readings than this there is nothing to show

// Every calendar month of the picture, as { year, month, from, start, length, mark, isKnown, ...its totals }. `from` counts days of
// the picture, and `start` days of details.days. `mark` is 'part missing' if some of its readings are, 'part' if only some of
// it is in the file, or null.
export function monthsOf({ months: { list }, picture, days }) {
  const offset = picture.first - days.first;
  return list.map(({ year, month, from, length }) => {
    const start = from + offset;
    const [missing, outside] = [days.missing, days.outside].map((all) => all.subarray(start, start + length));
    const isWhole = length === new Date(Date.UTC(year, month, 0)).getUTCDate() && outside.every((minutes) => minutes <= EDGE);
    const totals = daysTogether(days, start, length);
    return { ...totals, year, month, from, mark: missing.some((minutes) => minutes > 0) ? 'part missing' : isWhole ? null : 'part', isKnown: totals.known > HARDLY };
  });
}

// Cuts so many months into views of 12, the latest first, as { from, length }. One month left over joins the earliest view, so
// that a year from the middle of a month is one view of 13 calendar months.
export function viewsOf(count) {
  const views = [];
  for (let end = count; end > 0;) {
    const length = end <= YEAR + 1 ? end : YEAR;
    end -= length;
    views.push({ from: end, length });
  }
  return views;
}

// "Oct 2024 to Sep 2025", of a list of months.
export function monthsName(months) {
  const [first, last] = [months[0], months.at(-1)];
  const end = `${shortMonth(last.month)} ${last.year}`;
  if (months.length === 1) return end;
  return `${shortMonth(first.month)}${first.year === last.year ? '' : ` ${first.year}`} to ${end}`;
}

// The weeks counted back from the last whole day, the earliest first, as daysTogether() gives them: { weeks, before, after }. `before`
// is how many days are left over at the start, and `after` whether the last day is left out as it is not whole. A file of
// less than a week has one of the days there are.
export function weeksOf({ picture, days }) {
  const start = picture.first - days.first;
  const last = start + picture.count - 1;
  const isCut = picture.count > 1 && days.outside[last] > EDGE;
  const count = picture.count - (isCut ? 1 : 0);
  const [number, before] = count < WEEK ? [1, 0] : [Math.floor(count / WEEK), count % WEEK];
  const weeks = Array.from({ length: number }, (_, i) => daysTogether(days, start + before + i * WEEK, Math.min(WEEK, count)));
  return { weeks: weeks.map((week) => ({ ...week, isKnown: week.known > HARDLY })), before, after: isCut };
}

// Which weeks belong to each view of the months, as { from, length }. A week goes with the month of its last day.
export function weekViews(weeks, months, views) {
  const monthOf = ({ start, length }) => months.findIndex((month) => month.start + month.length > start + length - 1);
  const at = weeks.map(monthOf);
  return views.map(({ from, length }) => {
    const inside = at.map((month, week) => [month, week]).filter(([month]) => month >= from && month < from + length).map(([, week]) => week);
    return { from: inside[0] ?? 0, length: inside.length };
  });
}

// The places in the list of the week that saves the most and the one that saves the least: { most, least }. Only whole weeks
// with all their readings count, and both are null if there are none.
export function compareWeeks(weeks) {
  let [most, least] = [null, null];
  weeks.forEach(({ missing, length, saved }, i) => {
    if (missing > 0 || length < WEEK) return;
    if (most === null || saved > weeks[most].saved) most = i;
    if (least === null || saved < weeks[least].saved) least = i;
  });
  return { most, least };
}

// ---- Costs

// How a bar is made up, from the cost without the battery and with it, as { from, to, look } in dollars. A cost below zero is
// a credit.
export function barParts(before, after) {
  const parts = [];
  if (before > 0 && after > 0) parts.push({ from: 0, to: Math.min(before, after), look: 'paid' });
  if (before < 0 && after < 0) parts.push({ from: 0, to: Math.max(before, after), look: 'credit' });
  if (before !== after) parts.push({ from: before, to: after, look: after < before ? 'saved' : 'added' });
  return parts;
}

// The amounts to show for a cost without the battery and with it: { saved, isMore, now, was }. What is saved is the difference
// of the two as they are shown, in cents, or in whole dollars for `isWhole`.
export function costWords({ without, with: withIt }, symbol, isWhole = false) {
  const [before, after] = [without.cost, withIt.cost].map((value) => (isWhole ? shownDollars(value) * 100 : Math.round(value * 100)));
  const text = (cents) => (isWhole ? money(Math.abs(cents) / 100, symbol) : exactMoney(Math.abs(cents) / 100, symbol));
  const cost = (cents) => `${text(cents)}${cents < 0 ? ' credit' : ''}`;
  return { saved: text(before - after), isMore: after > before, now: cost(after), was: cost(before), change: before - after };
}

// Round amounts for the lines across a chart from `low`, at most 0, to `high`, at least 0.
export function moneyMarks(low, high) {
  const span = high - low;
  if (!(span > 0)) return [0];
  const size = 10 ** Math.floor(Math.log10(span / 5));
  const step = [1, 2, 5, 10].map((one) => one * size).find((one) => span / one <= 5);
  const marks = [];
  for (let i = Math.ceil(low / step - 1e-9); i * step <= high + step * 1e-9; i++) marks.push(i * step + 0); // and not -0
  return marks;
}

// ---- What is on show

// What a view belongs to. The choices about a file alone can be the same for two files.
export const fileKey = (file, exam) => `${file.id} ${exam.key}`;

// What the person last looked at, if that was in this file, or else `start`.
export const lastLook = (saved, key, start) => (saved?.key === key ? saved : { key, ...start });

export const daysAt = ({ days }, { start, length }) => [(days.first + start) * DAY, (days.first + start + length) * DAY];
