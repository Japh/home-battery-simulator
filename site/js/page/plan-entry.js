// The electricity plan as it is typed: checking it, handing it to the calculations and describing it.
// docs/METHOD.md, section 5. Every problem is { id, text, link }, where id is the field's.

import { checkPlan } from '../plan.js';
import { DAY } from '../time.js';
import { checkAmount } from './amounts.js';
import { clockTime, currencyOf, list, middleCut, MONTHS, shortMonth, WEEKDAYS } from './format.js';

export const MOST_RATES = 12;
export const NAME_LENGTH = 30;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // as people list them
const DAY_SETS = { every: EVERY_DAY, weekdays: [1, 2, 3, 4, 5], weekend: [0, 6] };

export const newTime = (id) => ({ id, days: 'every', chosen: [], from: '', to: '' });
const newGroup = (id, name) => ({ id, name, rate: '', times: [newTime(id + 1)], months: 'all', chosenMonths: [] });

// `clock` is 'local', 'standard' or null while nobody has said. `next` is the next unused id. The last three are
// for plan-times.js: `timesFrom` says who gave the times, null, 'file' or 'person', `filled` is what was used from
// a file, and `undo` is what the person's own times were while that can be undone.
export function newPlan() {
  return {
    type: null, rate: '', groups: [newGroup(1, 'Peak')], other: '', clock: null, feedIn: '', supply: '', currency: 'dollar', next: 3,
    timesFrom: null, filled: null, undo: null
  };
}

export const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function addGroup(plan) {
  const isFree = (name) => !plan.groups.some((group) => sameName(group.name, name));
  let name = 'Shoulder';
  if (plan.groups.length !== 1 || !isFree(name)) {
    let number = plan.groups.length + 1;
    while (!isFree(`Rate ${number}`)) number++;
    name = `Rate ${number}`;
  }
  const group = newGroup(plan.next, name);
  plan.next += 2;
  plan.groups.push(group);
  return group;
}

export const groupName = (group, index) => group.name.trim() || `Rate ${index + 1}`;
export const daysOf = (time) => (time.days === 'choose' ? time.chosen : DAY_SETS[time.days]);
const monthsOf = (group) => (group.months === 'all' ? null : [...group.chosenMonths].sort((a, b) => a - b));

// "15:30" to minutes after midnight, or null.
export function readTimeField(text) {
  const [, hours, minutes] = /^(\d\d):(\d\d)(?::\d\d)?$/.exec(text) ?? [];
  return hours === undefined ? null : Number(hours) * 60 + Number(minutes);
}

// The fields for a time in a plan, as { days, from, to }.
export function timeFrom(id, { days, from, to }) {
  const set = Object.keys(DAY_SETS).find((name) => DAY_SETS[name].join() === days.join());
  const text = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return { ...newTime(id), days: set ?? 'choose', chosen: set ? [] : [...days], from: text(from), to: text(to) };
}

const endOf = (time) => readTimeField(time.to) || (readTimeField(time.to) === 0 ? DAY : null);

export function describeDays(days) {
  const has = (wanted) => wanted.length === days.length && wanted.every((day) => days.includes(day));
  if (has(EVERY_DAY)) return 'every day';
  if (has(DAY_SETS.weekdays)) return 'Monday to Friday';
  if (has(DAY_SETS.weekend)) return 'Saturday and Sunday';
  return list(WEEK.filter((day) => days.includes(day)).map((day) => WEEKDAYS[day]));
}

// Runs of months, such as "June to August".
export function describeMonths(months, name = (month) => MONTHS[month - 1]) {
  if (months === null || months.length === 12) return 'all year';
  const starts = months.filter((month) => !months.includes((month + 10) % 12 + 1));
  return list(starts.map((first) => {
    let last = first;
    while (months.includes(last % 12 + 1)) last = last % 12 + 1;
    return first === last ? name(first) : `${name(first)} to ${name(last)}`;
  }));
}

// Everything typed, checked. `sendsPower` is false for a home without solar, which has no feed-in rate, and
// `clocksMove` is true where there is daylight saving. Elsewhere there is only one clock.
// { problems, notes, plan }: plan is what calculate() takes, or null if there are problems.
export function checkPlanEntry(entry, { sendsPower = true, clocksMove = false } = {}) {
  const currency = currencyOf(entry.currency);
  const problems = [];
  const notes = new Map();
  const add = (id, text, link) => problems.push({ id, text, link });
  function amount(id, text, kind, label) {
    const { value, problem, link, note } = checkAmount(text, kind, label, currency);
    if (problem) add(id, problem, link);
    if (note) notes.set(id, note);
    return value;
  }

  if (entry.type === null) {
    const link = 'Say how your plan charges for power';
    return { problems: [{ id: 'plan-type', text: `${link}.`, link }], notes, plan: null };
  }
  const periods = [];
  const owners = []; // the group of each period
  let baseRate;
  if (entry.type === 'flat') {
    baseRate = amount('plan-rate', entry.rate, 'rate', 'rate');
  } else {
    entry.groups.forEach((group, index) => {
      const name = groupName(group, index);
      const id = `rate-${group.id}`;
      if (!group.name.trim()) add(`${id}-name`, 'Name this rate.', `Name rate ${index + 1}`);
      else if (entry.groups.slice(0, index).some((other) => sameName(other.name, group.name))) {
        add(`${id}-name`, `Two rates are called ${name}. Change one.`, `Two rates are called ${name}`);
      }
      const rate = amount(`${id}-price`, group.rate, 'rate', /rate/i.test(name) ? name.toLowerCase() : `${name.toLowerCase()} rate`);
      for (const time of group.times) {
        const timeId = `time-${time.id}`;
        const from = readTimeField(time.from);
        const to = endOf(time);
        const days = daysOf(time);
        const about = ` for ${name.toLowerCase()}`;
        if (days.length === 0) add(`${timeId}-days-list`, 'Choose at least one day.', `Choose the days${about}`);
        if (from === null) add(`${timeId}-from`, 'Enter a start time.', `Enter a start time${about}`);
        if (to === null) add(`${timeId}-to`, 'Enter an end time.', `Enter an end time${about}`);
        if (from !== null && from === to) {
          add(`${timeId}-to`, 'The start and end are the same. For all day, use 12:00 am to 12:00 am.', `Check the times${about}`);
        }
        periods.push({ name, rate, days: [...days], from, to, months: monthsOf(group) });
        owners.push({ group, time });
      }
      if (group.months === 'some' && group.chosenMonths.length === 0) {
        add(`${id}-months-list`, 'Choose at least one month.', `Choose the months for ${name.toLowerCase()}`);
      }
    });
    for (const { id, text, link } of findOverlaps(periods, owners)) add(id, text, link);
    baseRate = amount('plan-other', entry.other, 'rate', 'rate for all other times');
    if (clocksMove && entry.clock === null) add('plan-clock', 'Say whether these times move with daylight saving.', 'Say whether the times move with daylight saving');
  }
  const exportRate = sendsPower ? amount('plan-feed-in', entry.feedIn, 'feedIn', 'feed-in rate') : 0;
  const supplyPerDay = amount('plan-supply', entry.supply, 'supply', 'daily supply charge');
  const plan = problems.length > 0 ? null
    : { clock: entry.type === 'times' && clocksMove ? entry.clock : 'local', baseRate, periods, exportRate, supplyPerDay };
  return { problems, notes, plan };
}

// Times that two rates both cover, one problem for each later time.
function findOverlaps(periods, owners) {
  const complete = periods.map((period, index) => ({ period, index })).filter(({ period }) =>
    period.from !== null && period.to !== null && period.from !== period.to && period.days.length > 0 && period.months?.length !== 0);
  // A rate that is still empty stands apart from every other.
  const rates = new Map();
  const rateOf = ({ period, index }) => {
    const { group } = owners[index];
    if (!rates.has(group)) rates.set(group, period.rate ?? 1000 + group.id);
    return rates.get(group);
  };
  const plan = { clock: 'local', baseRate: 0, exportRate: 0, supplyPerDay: 0, periods: complete.map((one) => ({ ...one.period, rate: rateOf(one) })) };
  const seen = new Set();
  return checkPlan(plan).filter(({ code }) => code === 'periods-overlap').flatMap(({ periodIndex, otherIndex }) => {
    const [later, earlier] = [complete[periodIndex], complete[otherIndex]];
    const { time } = owners[later.index];
    if (seen.has(time.id)) return [];
    seen.add(time.id);
    const [a, b] = [earlier.period, later.period];
    const shared = firstShared(a, b);
    const when = shared ? `${WEEKDAYS[shared.day]}, ${clockTime(shared.from)} to ${clockTime(shared.to)}${shared.month ? `, in ${MONTHS[shared.month - 1]}` : ''}`
      : 'the same time at the start of a month';
    return [{ id: `time-${time.id}-from`, text: `${a.name} and ${b.name} both cover ${when}. Change one of the times.`, link: `Check the times for ${b.name.toLowerCase()}` }];
  });
}

const allMonths = MONTHS.map((_, m) => m + 1);

function piecesOf({ days, from, to }) {
  return days.flatMap((day) => (to < from ? [{ day, from, to: DAY }, { day: (day + 1) % 7, from: 0, to }] : [{ day, from, to }]));
}

function firstShared(a, b) {
  const month = (a.months ?? allMonths).find((one) => (b.months ?? allMonths).includes(one));
  if (!month) return null;
  for (const day of WEEK) {
    for (const x of piecesOf(a)) {
      for (const y of piecesOf(b)) {
        const [from, to] = [Math.max(x.from, y.from), Math.min(x.to, y.to)];
        if (x.day === day && y.day === day && from < to) return { day, from, to, month: a.months || b.months ? month : null };
      }
    }
  }
  return null;
}

// How a rate is written, or null if it is not usable yet.
export function rateText(text, kind, currencyId) {
  const currency = currencyOf(currencyId);
  const { value } = checkAmount(text, kind, '', currency);
  return value === undefined ? null : centsText(value, currencyId);
}

// Dollars to "27.5c". At most three decimals, more than any bill shows.
export function centsText(dollars, currencyId) {
  return `${Number((dollars * 100).toFixed(3))}${currencyOf(currencyId).c}`;
}

function timeText(time) {
  const [from, to] = [readTimeField(time.from), endOf(time)];
  if (from === 0 && to === DAY) return 'all day';
  return `${clockTime(from)} to ${clockTime(to)}${to < from ? ', into the next day' : ''}`;
}

const isComplete = (time) => readTimeField(time.from) !== null && endOf(time) !== null
  && readTimeField(time.from) !== endOf(time) && daysOf(time).length > 0;

// What was entered, in words and as strips of coloured time, to compare with the plan. null until some
// rate has a complete time. Rates have a `step` from 1, the cheapest, to 4.
export function describeRates(entry, month) {
  if (entry.type !== 'times' || !entry.groups.some((group) => group.times.some(isComplete))) return null;
  const priceOf = (text) => checkAmount(text, 'rate', '', currencyOf(entry.currency)).value ?? null;
  const rates = entry.groups.map((group, index) => ({
    name: groupName(group, index), price: priceOf(group.rate), text: rateText(group.rate, 'rate', entry.currency), group
  }));
  const other = { name: 'All other times', price: priceOf(entry.other), text: rateText(entry.other, 'rate', entry.currency), group: null };
  const prices = [...new Set([...rates, other].map(({ price }) => price).filter((price) => price !== null))].sort((a, b) => a - b);
  for (const rate of [...rates, other]) rate.step = colourStep(prices, rate.price);

  const days = WEEK.map((day) => ({ day, parts: partsOfDay(rates, other, day, month) }));
  const strips = [];
  for (const { day, parts } of days) {
    const key = parts.map(({ rate, to }) => `${rate.name} ${to}`).join();
    const same = strips.find((strip) => strip.key === key);
    if (same) same.days.push(day);
    else strips.push({ key, days: [day], parts });
  }
  const seasonal = entry.groups.some((group) => group.months === 'some');
  const words = rates.map(({ name, text, group }) => {
    const times = group.times.filter(isComplete).map((time) => `${describeDays(daysOf(time))}, ${timeText(time)}`);
    const months = group.months === 'some' && group.chosenMonths.length > 0 ? `, ${describeMonths(monthsOf(group))}` : '';
    return `${name}, ${text ?? 'not finished'}${times.length > 0 ? `: ${times.join('; ')}${months}` : ''}`;
  });
  words.push(`All other times, ${other.text ?? 'not finished'}`);
  return {
    seasonal, words,
    strips: strips.map(({ days: list_, parts }) => {
      const name = describeDays(list_);
      return { name: name.charAt(0).toUpperCase() + name.slice(1), parts };
    })
  };
}

// Prices share four colours from cheapest to dearest.
export function colourStep(prices, price) {
  if (price === null) return null;
  if (prices.length <= 1) return 1;
  return 1 + Math.round((prices.indexOf(price) * 3) / (prices.length - 1));
}

// One day as { from, to, rate } parts. Early on the first of a month, the rates shown are the month's own.
function partsOfDay(rates, other, day, month) {
  const active = rates.filter(({ group }) => group.months === 'all' || group.chosenMonths.includes(month));
  const spans = active.flatMap((rate) => rate.group.times.filter(isComplete).flatMap((time) =>
    piecesOf({ days: daysOf(time), from: readTimeField(time.from), to: endOf(time) }).filter((piece) => piece.day === day)
      .map(({ from, to }) => ({ from, to, rate }))));
  const edges = [...new Set([0, DAY, ...spans.flatMap(({ from, to }) => [from, to])])].sort((a, b) => a - b);
  const parts = [];
  edges.slice(1).forEach((to, i) => {
    const from = edges[i];
    const rate = spans.find((span) => span.from <= from && span.to >= to)?.rate ?? other;
    if (parts.at(-1)?.rate === rate) parts.at(-1).to = to;
    else parts.push({ from, to, rate });
  });
  return parts;
}

// Label and value rows for the collapsed step.
export function summarisePlan(entry, { sendsPower, clocksMove = false }) {
  const rate = (text, kind) => rateText(text, kind, entry.currency) ?? '';
  const rows = [];
  if (entry.type === 'flat') {
    rows.push(['Rate, all day', rate(entry.rate, 'rate')]);
  } else {
    entry.groups.forEach((group, index) => {
      const [time] = group.times;
      const name = groupName(group, index);
      const [days, months] = [describeDays(daysOf(time)), monthsOf(group)];
      const when = `${timeText(time)} ${days === 'every day' ? 'daily' : days}`;
      const season = months ? `, ${describeMonths(months, shortMonth)}` : '';
      rows.push([group.times.length > 1 ? name + season : `${name}, ${when}${season}`, rate(group.rate, 'rate')]);
    });
    rows.push(['All other times', rate(entry.other, 'rate')]);
    if (clocksMove) rows.push(['Daylight saving', entry.clock === 'local' ? 'Times move with it' : 'Standard time all year']);
  }
  if (sendsPower) rows.push(['Feed-in rate', rate(entry.feedIn, 'feedIn')]);
  rows.push(['Supply charge', `${rate(entry.supply, 'supply')} a day`]);
  return rows;
}

// "44c peak, 27c other", for the button at the top of the answer.
export function planInShort(entry) {
  const rate = (text) => rateText(text, 'rate', entry.currency) ?? '?';
  if (entry.type !== 'times') return `${rate(entry.rate)} all day`;
  if (entry.groups.length > 2) return `${entry.groups.length + 1} rates`;
  const names = entry.groups.map(groupName).map((name) => (/^(peak|shoulder|off-peak)$/i.test(name) ? name.toLowerCase() : middleCut(name, 14)));
  return [...entry.groups.map((group, i) => `${rate(group.rate)} ${names[i]}`), `${rate(entry.other)} other`].join(', ');
}
