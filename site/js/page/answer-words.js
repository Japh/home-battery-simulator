// The sentences beside the charts of an answer. Each is only said when the figures it is about make it true.

import { DAY, labelParts } from '../time.js';
import { clockTime, dateRange, duration, groupDigits, MONTHS, money, numberWord, percent, shortMonth, shownDollars } from './format.js';
import { busiestHours, hoursText } from './meter-entry.js';
import { daylightSaving } from './places.js';
import { centsText } from './plan-entry.js';

const sum = (list) => list.reduce((total, value) => total + value, 0);

// Dollars and cents, with any minus sign before the symbol.
export function exactMoney(value, symbol = '$') {
  const digits = groupDigits(value, 2);
  return digits.startsWith('−') ? `−${symbol}${digits.slice(1)}` : symbol + digits;
}

// ---- The whole period

// What to call the period: "Your whole year at the meter", "Your three years at the meter" or with its months.
export function periodTitle(first, count) {
  const years = count / 365.25;
  const whole = Math.round(years);
  if (whole >= 1 && Math.abs(count - whole * 365.25) < 2) return whole === 1 ? 'Your whole year at the meter' : `Your ${numberWord(whole)} years at the meter`;
  const [from, to] = [labelParts(first * DAY), labelParts((first + count - 1) * DAY)];
  const start = `${shortMonth(from.month)}${from.year === to.year ? '' : ` ${from.year}`}`;
  return `${from.year === to.year && from.month === to.month ? '' : `${start} to `}${shortMonth(to.month)} ${to.year} at the meter`;
}

// Totals by calendar month of a list with a value for each day from day number `first`.
export function byMonth(first, list) {
  const months = new Array(12).fill(0);
  list.forEach((value, i) => { months[labelParts((first + i) * DAY).month - 1] += value; });
  return months;
}

// kWh bought by hour of the day on the home's own clock, from the picture of the period. The hour that comes twice as clocks
// go back counts in full.
export function boughtByHour({ import: bought, slots, slotMinutes }) {
  const hours = new Array(24).fill(0);
  bought.forEach((value, cell) => { hours[Math.floor(((cell % slots) * slotMinutes) / 60)] += value; });
  return hours;
}

const change = (without, withIt) => (without === 0 ? 0 : 1 - withIt / without);

// What to say about the power bought. `hours` is what is bought without the battery in each hour, and `left` with it in
// each month.
export function boughtNote({ side, without, withIt, hours, left, seasons }) {
  if (side === 'without') {
    if (without === 0) return 'No power was bought from the grid.';
    const busiest = busiestHours(hours, 0.505); // a little over half, as a first or last hour of the period may not be in the picture
    return busiest.length <= 12 ? `At least half of it was between ${hoursText(busiest)}.` : 'It was spread through the day.';
  }
  if (without === 0) return 'No power was bought without the battery either.';
  const less = change(without, withIt);
  const than = Math.abs(less) < 0.005 ? 'About the same as without the battery.' : `${percent(Math.abs(less))} ${less > 0 ? 'less' : 'more'} than without the battery.`;
  const season = seasons.find(({ months }) => sum(months.map((month) => left[month - 1])) > withIt / 2);
  return less > 0.05 && season && withIt > 0 ? `${than} More than half of what is left is bought ${season.when}.` : than;
}

export function sentNote({ side, without, withIt, feedIn }) {
  if (without === 0) return 'This home sends no solar to the grid.';
  if (side === 'without') return `Spare solar, earning ${feedIn} a kWh.`;
  return change(without, withIt) < 0.005 ? 'About the same as without the battery.' : 'The rest went into the battery.';
}

// ---- One week

// "17 to 23 April 2025"
export function weekName(first, length) {
  const [from, to] = [labelParts(first * DAY), labelParts((first + length - 1) * DAY)];
  if (length === 1 || from.month !== to.month) return dateRange(first * DAY, (first + length) * DAY);
  return `${from.day} to ${to.day} ${MONTHS[to.month - 1]} ${to.year}`;
}

const inDays = (length) => (length === 1 ? 'this day' : `these ${numberWord(length)} days`);

// The amount and what it is, for some days in a row from daysTogether(): { amount, about, story }.
export function describeWeek(week, symbol) {
  const { saved, length, without, with: withIt, gridCharge, fullDays, known, missing, gained } = week;
  const cents = Math.round(saved * 100);
  const isEmpty = known <= 60; // an hour can be left where the days of the file are on another clock
  if (isEmpty) return { amount: 'No readings', about: `in ${inDays(length)}`, story: 'There is nothing to work out here.' };
  const amount = exactMoney(Math.abs(cents) / 100, symbol);
  const when = missing > 0 ? `in the readings there are for ${inDays(length)}` : `in ${inDays(length)}`;
  const texts = [];
  if (missing > 0) texts.push('Some readings are missing, so this is not the whole amount.');
  const stored = without.export - withIt.export;
  const kWh = (value) => `${groupDigits(value)} kWh`;
  if (stored + gridCharge < 0.05) texts.push(without.export < 0.05 ? 'There was no spare solar to store.' : 'The battery took in almost nothing.');
  else if (cents < 0) texts.push(`What the battery gave back was worth less than what went into it.${gained >= 0.05 ? ' The battery ends with more stored than at the start, to use later.' : ''}`);
  else if (gridCharge >= 0.5) texts.push(`The battery took ${kWh(gridCharge)} from the grid at the lowest rate, to use when power costs more.`);
  else if (withIt.import < without.import * 0.15) texts.push('The battery supplies nearly everything the home would have bought.');
  else if (withIt.export < without.export * 0.15) texts.push('Nearly all the spare solar goes into the battery.');
  else if (fullDays === length) texts.push(length === 1 ? 'The battery fills up.' : 'The battery fills up every day.');
  else if (fullDays > 0) texts.push(`The battery fills up on ${numberWord(fullDays)} of ${inDays(length)}.`);
  else texts.push('The battery does not fill up on any of these days.');
  return { amount, about: cents < 0 ? `more than without the battery ${when}` : `saved ${when}`, story: texts.join(' ') };
}

// ---- A typical day

// A typical day is on the plan's clock, so that its hours line up with the rates. Where the clocks move and the plan stays on
// standard time, `ahead` is how many minutes the clock on the wall is ahead in daylight saving, and the rest is what to say
// about it, or '' and null where there is nothing to say.
export function standardTime({ clock }, zone, year) {
  const ahead = clock === 'standard' ? daylightSaving(zone, year) : 0;
  if (ahead === 0) return { note: null, about: '', label: '', hourHead: 'Hour', nameOf: hourText, onWall: () => null };
  const note = ['Hours are in standard time, like your plan.', `During daylight saving, the clock on the wall is ${duration(ahead)} ahead.`];
  return {
    note, about: ' These hours are in standard time.', label: `${note[0]} `, hourHead: 'Hour, standard time', nameOf: (hour) => `${hourText(hour)}, standard time`,
    onWall: (hour) => `During daylight saving, this is ${hourText(hour, ahead)} on the clock on the wall.`
  };
}

const MUCH = 0.05; // kWh in an hour, or it is not worth a sentence

// How a day goes, from the kWh in each hour of dayHours().
export function dayStory({ supplied, stored, charged }) {
  const busy = (hours) => (sum(hours) < 0.1 ? null : busiestHours(hours, 0.7));
  const between = (found) => (found.length === 24 ? 'through the whole day' : `between ${hoursText(found)}`);
  const [used, solar, grid] = [supplied, stored, charged].map(busy);
  if (!used) return solar || grid ? 'The battery charges, but gives almost nothing back on a day like this.' : 'The battery does almost nothing on a day like this.';
  return [
    solar && `Most of the spare solar that is stored goes into the battery ${between(solar)}.`, grid && `Most of what it takes from the grid goes in ${between(grid)}.`,
    `Most of what the battery supplies is used ${between(used)}.`
  ].filter(Boolean).join(' ');
}

// What the battery does in one hour. `rate` is the price of a kWh then, or null if it is not always the same.
export function hourStory({ supplied, stored, charged, rate, feedIn, currency }) {
  const costs = rate === null ? null : Math.round(supplied * rate * 100);
  if (supplied >= MUCH && costs !== 0) {
    return costs === null ? 'The battery supplies power that would have been bought.' : `The battery avoids about ${costs < 100 ? centsText(costs / 100, currency.id) : exactMoney(costs / 100, currency.symbol)} of bought power in this hour.`;
  }
  if (charged >= MUCH) return 'The battery charges from the grid.';
  if (stored >= MUCH) return feedIn > 0 ? `Solar that would earn ${centsText(feedIn, currency.id)} a kWh is kept for later.` : 'Solar that would earn nothing is kept for later.';
  return 'The battery makes little difference in this hour.';
}

// ---- The bill

// "Your bill falls from $1,679 to $892 a year". A bill below zero is a credit, which grows as the bill falls.
export function billTitle(without, withIt, symbol) {
  const [before, after] = [without, withIt].map(shownDollars);
  const [was, now] = [before, after].map((value) => money(Math.abs(value), symbol));
  if (before < 0 && after < 0) return before === after ? `Your credit stays at ${was} a year` : `Your credit ${after < before ? 'grows' : 'shrinks'} from ${was} to ${now} a year`;
  if (before < 0) return `Your yearly credit of ${was} becomes a bill of ${now}`;
  if (after < 0) return `Your yearly bill of ${was} becomes a credit of ${now}`;
  return before === after ? `Your bill stays at ${was} a year` : `Your bill ${after < before ? 'falls' : 'rises'} from ${was} to ${now} a year`;
}

// Do the whole dollars shown for the parts add up to those shown for the bill?
export const addsUp = (parts, bills) => ['without', 'with'].every((side) => sum(parts.map((part) => shownDollars(part[side]))) === shownDollars(bills[side]));

export function partName({ kind, name }, isOnly) {
  if (kind === 'supply') return 'Daily supply charge';
  if (kind === 'credit') return 'Solar credit you earn';
  if (kind === 'other') return isOnly ? 'Power' : 'Power at other times';
  return /^(peak|off-peak|shoulder)$/i.test(name) ? `${name} power` : name;
}

// ---- Month by month

const ENOUGH = { season: 2, others: 6 }; // months with data, to say how a season differs from the rest
const average = (list) => (list.length === 0 ? null : sum(list) / list.length);

// A heading for the savings in each month that fits them, and a reason if the data shows one: { title, reason }. `months` are
// from monthlySavings(). `flows` has kWh on an average day of each month, null where there is too little data: `spare` solar,
// what is `stored` of it, and what the battery `gives`.
export function describeMonths(months, seasons, flows, symbol) {
  const saved = months.map((month) => month.saved);
  const whole = saved.map(shownDollars);
  if (whole.every((amount) => amount === 0)) {
    return { title: saved.every((amount) => Math.abs(amount) < 0.005) ? 'It saves you nothing in any month' : `It changes your bill by less than ${money(1, symbol)} in every month`, reason: null };
  }
  const yearly = sum(saved) / 12;
  if (yearly <= 0) return { title: 'What it does to your bill each month', reason: null };
  const plain = { title: 'What it saves you each month', reason: null };
  // An estimated month is worked out from its neighbours, so it is no ground for saying anything.
  const isKnown = (m) => !months[m].estimated;
  const split = (list, season) => {
    const known = list.map((value, m) => [value, m]).filter(([value, m]) => value !== null && isKnown(m));
    const [inside, others] = [true, false].map((isIn) => known.filter(([, m]) => season.months.includes(m + 1) === isIn).map(([value]) => value));
    return { inside, others, all: average([...inside, ...others]), isEnough: inside.length >= ENOUGH.season && others.length >= ENOUGH.others };
  };
  const parts = seasons.map((season) => ({ season, ...split(saved, season) }));
  if (parts.some(({ isEnough }) => !isEnough)) return plain;
  const shown = whole.filter((_, m) => isKnown(m));
  if (shown.length === 12 && Math.max(...shown) - Math.min(...shown) <= yearly * 0.15) return { title: 'It saves you about the same every month', reason: null };
  const [low] = parts.sort((a, b) => average(a.inside) - average(b.inside));
  // Less than in the year as a whole, and than in every month outside those three.
  if (average(low.inside) > low.all * 0.85 || average(low.inside) > Math.min(...low.others)) return plain;
  const isShort = (list) => {
    const { inside, all, isEnough } = split(list, low.season);
    return isEnough && average(inside) < 0.85 * all;
  };
  return {
    title: `It saves you less ${low.season.when}`,
    reason: [flows.spare, flows.stored, flows.gives].every(isShort) ? 'There is less spare solar to store then, so the battery has less to give back.' : null
  };
}

// An hour from 0 to 23, as "6 pm to 7 pm", or as it is `later` by some minutes.
export const hourText = (hour, later = 0) => [hour, hour + 1].map((at) => clockTime(at * 60 + later)).join(' to ');
