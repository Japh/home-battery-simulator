// The plan's times as two rows of hours, Monday to Friday and Saturday and Sunday, and changing them hour by hour.
// The times in the plan are the only record of when each rate applies. The rows are worked out from them, and
// painting writes them again, so the two always agree. Nothing here touches the page itself.

import { checkPlan } from '../plan.js';
import { DAY } from '../time.js';
import { capitalise, clockTime, list, MONTHS } from './format.js';
import { completeTimes, daysOf, describeDays, describeMonths, groupName, hasHours, newTime, timeFrom, typeOf } from './plan-entry.js';

export const ROWS = [
  { name: 'Monday to Friday', short: 'Mon to Fri', days: [1, 2, 3, 4, 5] },
  { name: 'Saturday and Sunday', short: 'Sat, Sun', days: [6, 0] }
];
export const OTHER = 'other'; // stands for all other times where a rate's id is asked for
export const OTHER_NAME = 'All other times';

const EVERY_MONTH = MONTHS.map((_, m) => m + 1);
export const monthsOf = (group) => (group.months === 'all' ? EVERY_MONTH : group.chosenMonths);
const isAllYear = (group) => monthsOf(group).length === 12;
export const isSeasonal = ({ groups }) => groups.some((group) => !isAllYear(group));
export const appliesIn = (group, month) => monthsOf(group).includes(month);

// The rates that painting starts from. From one rate all day they are without hours, and one that was left without any
// month is for all of them, as the months are not on the page then.
export const startOf = (plan) => (plan.type === 'flat'
  ? plan.groups.map((group) => ({ ...group, times: [], ...(monthsOf(group).length === 0 ? { months: 'all' } : {}) })) : plan.groups);

// ---- Spans: { day, from, to }, where `to` can be past midnight, up to 2880. Its day and month are those it starts on.

const spansOf = (group) => completeTimes(group).flatMap(({ days, from, to }) => days.map((day) => ({ day, from, to: to < from ? to + DAY : to })));

const cutAtMidnight = ({ day, from, to }) => (to <= DAY ? [{ day, from, to }]
  : [{ day, from, to: DAY }, { day: (day + 1) % 7, from: 0, to: to - DAY }]);

// Spans that touch or overlap on the day they start become one.
function join(spans) {
  const joined = [];
  for (const span of [...spans].sort((a, b) => a.day - b.day || a.from - b.from)) {
    const last = joined.at(-1);
    const to = Math.max(last?.to ?? 0, span.to);
    if (last?.day === span.day && span.from <= last.to && (to - last.from < DAY || to === DAY)) last.to = to;
    else joined.push({ ...span });
  }
  return joined;
}

// Puts "until midnight" and "from midnight" together where the same days have both, one day on.
function joinNights(spans) {
  let left = spans;
  const nextDays = (group) => group.map(({ day }) => (day + 1) % 7).sort().join();
  const evenings = Map.groupBy(spans.filter(({ from, to }) => from > 0 && to === DAY), ({ from }) => from);
  const mornings = Map.groupBy(spans.filter(({ from, to }) => from === 0 && to < DAY), ({ to }) => to);
  for (const [from, evening] of evenings) {
    for (const [to, morning] of mornings) {
      if (to >= from || nextDays(evening) !== morning.map(({ day }) => day).sort().join()) continue;
      left = left.filter((span) => !evening.includes(span) && !morning.includes(span)).concat(evening.map(({ day }) => ({ day, from, to: to + DAY })));
      mornings.delete(to);
      break;
    }
  }
  return left;
}

// The fewest times that cover the same hours. With seasons, a time that runs past midnight stays whole, because its
// month is that of the day it starts.
const tidy = (spans, allYear) => (allYear ? joinNights(join(spans.flatMap(cutAtMidnight))) : join(spans));

// Spans as { days, from, to } of a plan, in order of time, with Monday before Sunday.
const firstDay = ({ days }) => Math.min(...days.map((day) => (day + 6) % 7));
function timesFromSpans(spans) {
  const same = Map.groupBy(spans, ({ from, to }) => `${from} ${to}`);
  return [...same.values()].map((group) => ({ days: group.map(({ day }) => day).sort((a, b) => a - b), from: group[0].from, to: group[0].to > DAY ? group[0].to - DAY : group[0].to }))
    .sort((a, b) => a.from - b.from || firstDay(a) - firstDay(b));
}

// Takes some hours of some days, wherever a span started, out of a list of spans. What is left after midnight of a span
// that lost the hours before it is `cutOff`, and starts on the next day.
function cut(spans, days, from, to) {
  return spans.flatMap((span) => {
    let parts = [span];
    for (const later of [0, DAY]) {
      if (!days.includes((span.day + later / DAY) % 7)) continue;
      parts = parts.flatMap((part) => [{ ...part, to: Math.min(part.to, from + later) }, { ...part, from: Math.max(part.from, to + later) }]
        .filter((one) => one.from < one.to));
    }
    return parts.map((part) => (part.from >= DAY ? { day: (part.day + 1) % 7, from: part.from - DAY, to: part.to - DAY, cutOff: true } : part));
  });
}

// ---- The rows

const piecesOf = (spans, day) => spans.flatMap(cutAtMidnight).filter((piece) => piece.day === day);

// What each rate covers on one day of the week, as { from, to, id }.
const piecesOn = (groups, day) => groups.flatMap((group) => piecesOf(spansOf(group), day).map(({ from, to }) => ({ from, to, id: group.id })));

function partsBetween(pieces, start, end) {
  const inside = pieces.filter(({ from, to }) => from < end && to > start);
  const edges = [...new Set([start, end, ...inside.flatMap(({ from, to }) => [Math.max(from, start), Math.min(to, end)])])].sort((a, b) => a - b);
  const parts = [];
  edges.slice(1).forEach((to, i) => {
    const from = edges[i];
    const covering = [...new Set(inside.filter((piece) => piece.from <= from && piece.to >= to).map(({ id }) => id))];
    const last = parts.at(-1);
    if (last && last.ids.join() === covering.join()) last.to = to;
    else parts.push({ from, to, ids: covering });
  });
  return parts.map(({ from, to, ids }) => ({ from, to, id: ids[0] ?? OTHER, ids }));
}

const activeIn = (plan, month) => (typeOf(plan) === 'times' ? plan.groups.filter((group) => appliesIn(group, month)) : []);

// One day of the week in one month as { from, to, id, ids } parts. id is a rate's, or OTHER, and ids has more than one
// where rates overlap. Early on the first of a month, the rates are the month's own.
export const partsOfDay = (plan, day, month) => partsBetween(piecesOn(activeIn(plan, month), day), 0, DAY);

// Both rows as 24 cells each: { id, days }. id is the rate that covers the whole hour on every day of the row, or null
// if no one rate does, and days has the parts of the hour on each day.
export function rowsOf(plan, month) {
  const groups = activeIn(plan, month);
  return ROWS.map(({ days }) => {
    const pieces = days.map((day) => piecesOn(groups, day));
    return Array.from({ length: 24 }, (_, hour) => {
      const parts = pieces.map((one) => partsBetween(one, hour * 60, (hour + 1) * 60));
      const first = parts[0][0].id;
      return { id: parts.every((one) => one.length === 1 && one[0].ids.length < 2 && one[0].id === first) ? first : null, days: parts };
    });
  });
}

export const isExact = (rows) => rows.every((row) => row.every(({ id }) => id !== null));
export const hasOverlap = (rows) => rows.some((row) => row.some(({ days }) => days.some((parts) => parts.some(({ ids }) => ids.length > 1))));

// An hour in words, for people who cannot see the rows. `nameOf` turns an id into a name.
export function describeCell({ id, days }, nameOf) {
  if (id !== null) return nameOf(id);
  const names = (ids) => list((ids.length === 0 ? [OTHER] : ids).map(nameOf));
  const texts = days.map((parts) => parts.map(({ from, to, ids }) => `${names(ids)}${parts.length > 1 ? ` ${clockTime(from)} to ${clockTime(to)}` : ''}`).join(', '));
  if (texts.every((text) => text === texts[0])) return texts[0];
  return `not the same on each day: ${names([...new Set(days.flatMap((parts) => parts.flatMap(({ ids }) => (ids.length ? ids : [OTHER]))))])}`;
}

// Pairs of rates that cover the same hours at some time of the year, as { key, groups }. That can also be early on the
// first of a month, after an evening of the month before, which the rows do not show.
export function clashesOf(groups) {
  const periods = groups.flatMap((group) => (monthsOf(group).length === 0 ? [] : completeTimes(group).map((time) => ({ group, period: { ...time, name: '', rate: group.id, months: isAllYear(group) ? null : monthsOf(group) } }))));
  const problems = checkPlan({ clock: 'local', baseRate: 0, exportRate: 0, supplyPerDay: 0, periods: periods.map(({ period }) => period) });
  const pairs = problems.filter(({ code }) => code === 'periods-overlap').map(({ periodIndex, otherIndex }) => [periods[otherIndex].group, periods[periodIndex].group]);
  return [...new Map(pairs.map((pair) => [pair.map(({ id }) => id).join(), { key: pair.map(({ id }) => id).join(), groups: pair }])).values()];
}

// ---- Painting

const isBlank = ({ from, to }) => !from && !to;

// The plan's times with some whole hours changed, as { type, groups, next, blocked, refused }. `rows` are indexes of
// ROWS, `hours` is [first, last], `id` the rate to paint, or OTHER to clear, and `month` the month being looked at.
//
// - Only those hours change, on the days of those rows. Part hours, single days and rates that have nothing to do with
//   it keep their times.
// - A plan cannot have two rates at one time, so what is painted takes the place of any other rate there.
// - A rate has the same hours in every month it applies, so all of its months change. Where another rate at those
//   hours also applies in months that the painted one does not, taking its place would change those too. Such hours
//   are left alone, and `blocked` has the rates in the way.
// - In a rate for some months, the hours after midnight belong to the month of the evening before. Without that evening
//   they would move by a day where the months begin and end, so nothing is painted then, and `refused` is
//   { why: 'night', groups } with the rate.
// - Nor is anything painted if two rates would then clash early on the first of a month. `refused` is
//   { why: 'clash', groups } with the two.
// - From one rate all day it starts with no hours.
export function paint(plan, { rows, hours: [first, last], id, month }) {
  let { next } = plan;
  const before = plan.type === 'flat' ? startOf(plan).map((group) => ({ ...group, times: [newTime(next++)] })) : plan.groups;
  const refuse = (why, some) => ({ type: plan.type, groups: plan.groups, next: plan.next, blocked: [], refused: { why, groups: some } });
  const target = before.find((group) => group.id === id) ?? null;
  const shareMonths = (a, b) => monthsOf(a).some((one) => monthsOf(b).includes(one));
  const isWithin = (inner, outer) => monthsOf(inner).every((one) => monthsOf(outer).includes(one));
  const inTheWay = before.filter((group) => (target ? group !== target && shareMonths(group, target) : appliesIn(group, month)));

  const spans = new Map(before.map((group) => [group, spansOf(group)]));
  const changed = new Set();
  const blocked = new Set();
  const covers = (group, days, from, to) => days.some((day) => piecesOf(spans.get(group), day).some((piece) => piece.from < to && piece.to > from));
  for (const row of rows) {
    const { days } = ROWS[row];
    for (let hour = first; hour <= last; hour++) {
      const [from, to] = [hour * 60, (hour + 1) * 60];
      const others = inTheWay.filter((group) => covers(group, days, from, to));
      const stuck = target ? others.filter((group) => !isWithin(group, target)) : [];
      if (stuck.length > 0) {
        for (const group of stuck) blocked.add(group);
        continue;
      }
      for (const group of others) {
        spans.set(group, cut(spans.get(group), days, from, to));
        changed.add(group);
      }
      if (!target) continue;
      const own = (day) => piecesOf(spans.get(target), day).map((piece) => ({ ...piece, id }));
      const missing = days.filter((day) => partsBetween(own(day), from, to).some(({ ids }) => ids.length === 0));
      if (missing.length === 0) continue;
      spans.set(target, [...spans.get(target), ...missing.map((day) => ({ day, from, to }))]);
      changed.add(target);
    }
  }

  const nights = before.filter((group) => !isAllYear(group) && spans.get(group).some(({ cutOff }) => cutOff));
  if (nights.length > 0) return refuse('night', nights);

  const groups = before.map((group) => {
    if (!changed.has(group)) return group;
    const times = timesFromSpans(tidy(spans.get(group), isAllYear(group))).map((time) => {
      const fields = timeFrom(0, time);
      const known = group.times.find((old) => ['days', 'from', 'to'].every((field) => old[field] === fields[field]) && daysOf(old).join() === time.days.join());
      return known ?? { ...fields, id: next++ };
    });
    // Something half typed has no hours yet, and is still there to finish.
    const unfinished = group.times.filter((time) => !isBlank(time) && !completeTimes({ times: [time] }).length);
    const all = [...times, ...unfinished];
    return { ...group, times: all.length > 0 ? all : [newTime(next++)] };
  });
  const known = isSeasonal({ groups }) ? new Set(clashesOf(before).map(({ key }) => key)) : null;
  const clash = known && clashesOf(groups).find(({ key }) => !known.has(key));
  if (clash) return refuse('clash', clash.groups);
  return { type: hasHours({ groups }) ? 'times' : null, groups, next, blocked: [...blocked], refused: null };
}

// ---- Words

const hoursText = ({ from, to }) => (from === 0 && to === DAY ? 'all day' : `${clockTime(from)} to ${clockTime(to)}`);

// "3 pm to 9 pm, every day", or null for a rate without hours. The same hours give the same words however they were entered.
export function describeHours(group) {
  const times = timesFromSpans(tidy(spansOf(group), isAllYear(group)));
  if (times.length === 0) return null;
  const byDays = Map.groupBy(times, ({ days }) => describeDays(days));
  const texts = [...byDays].map(([days, some]) => `${list(some.map(hoursText))}, ${days}`);
  const months = isAllYear(group) || group.chosenMonths.length === 0 ? '' : `, ${describeMonths([...group.chosenMonths].sort((a, b) => a - b))}`;
  return texts.join('; ') + months;
}

// The whole result, one sentence for each rate. `month` is the one the rows show, and `later` how much later the hours
// come in daylight saving, such as "an hour", or null if they stay the same on the clock.
export function describePlan(plan, { month = null, later = null } = {}) {
  if (plan.type === 'flat') return ['One rate all day, every day.'];
  if (typeOf(plan) === null) return ['No hours are painted yet.'];
  const names = plan.groups.map(groupName);
  const texts = plan.groups.map((group, i) => {
    const hours = describeHours(group);
    if (!hours) return `${capitalise(names[i])} has no hours yet.`;
    return `${capitalise(names[i])} is ${hours}${monthsOf(group).length === 0 ? ', once you choose its months' : ''}.`;
  });
  if (later) texts.push(`These hours are in standard time. ${isSeasonal(plan) ? 'Any that apply during daylight saving come' : 'During daylight saving they come'} ${later} later on your clock.`);
  if (month !== null && isSeasonal(plan)) {
    const away = names.filter((_, i) => !appliesIn(plan.groups[i], month));
    texts.push(`The rows show ${MONTHS[month - 1]}${away.length > 0 ? `, when ${list(away)} ${away.length === 1 ? 'does' : 'do'} not apply` : ''}.`);
  }
  return texts;
}

// A mark for each rate, to tell the colours apart where there are several: its first letter, or its number if two
// start with the same.
export function marksOf({ groups }) {
  const letters = groups.map((group, index) => groupName(group, index).charAt(0).toUpperCase());
  const isClear = letters.every((letter, i) => /\p{L}/u.test(letter) && letters.indexOf(letter) === i);
  return groups.map((_, index) => (isClear ? letters[index] : String(index + 1)));
}
