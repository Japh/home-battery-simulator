// The sentences beside the charts of an answer. Each is only said when the figures it is about make it true.

import { DAY, labelParts } from '../time.js';
import { clockTime, dateRange, groupDigits, MONTHS, money, numberWord, percent, shortMonth, shownDollars } from './format.js';
import { busiestHours, hoursText } from './meter-entry.js';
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

// kWh by calendar month and by hour of the day, from the typical days of examineBattery(). `amount` picks from the sums.
export function spread({ slotMinutes, sums }, amount) {
  const slots = DAY / slotMinutes;
  const [months, hours] = [new Array(12).fill(0), new Array(24).fill(0)];
  for (let i = 0; i < sums.import.length; i++) {
    const value = amount(sums, i);
    months[Math.floor(i / slots / 2)] += value;
    hours[Math.floor(((i % slots) * slotMinutes) / 60)] += value;
  }
  return { months, hours };
}

const change = (without, withIt) => (without === 0 ? 0 : 1 - withIt / without);

// What to say about the power bought. `left` is the spread of what is bought with the battery, and `bought` without it.
export function boughtNote({ side, without, withIt, bought, left, seasons }) {
  if (side === 'without') {
    if (without === 0) return 'No power was bought from the grid.';
    const busiest = busiestHours(bought.hours, 0.5);
    return busiest.length <= 12 ? `At least half of it was between ${hoursText(busiest)}.` : 'It was spread through the day.';
  }
  if (without === 0) return 'No power was bought without the battery either.';
  const less = change(without, withIt);
  const than = Math.abs(less) < 0.005 ? 'About the same as without the battery.' : `${percent(Math.abs(less))} ${less > 0 ? 'less' : 'more'} than without the battery.`;
  const season = seasons.find(({ months }) => sum(months.map((month) => left.months[month - 1])) > withIt / 2);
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
  const { saved, length, without, with: withIt, gridCharge, fullDays, missing } = week;
  const cents = Math.round(saved * 100);
  const isEmpty = missing >= length * DAY - 60;
  if (isEmpty) return { amount: 'No readings', about: `in ${inDays(length)}`, story: 'There is nothing to work out here.' };
  const amount = exactMoney(Math.abs(cents) / 100, symbol);
  const when = missing > 0 ? `in the readings there are for ${inDays(length)}` : `in ${inDays(length)}`;
  const texts = [];
  if (missing > 0) texts.push('Some readings are missing, so this is not the whole amount.');
  const stored = without.export - withIt.export;
  const kWh = (value) => `${groupDigits(value)} kWh`;
  if (stored + gridCharge < 0.05) texts.push(without.export < 0.05 ? 'There was no spare solar to store.' : 'The battery took in almost nothing.');
  else if (cents < 0) texts.push('The battery cost more to run than it saved.');
  else if (gridCharge >= 0.5) texts.push(`The battery took ${kWh(gridCharge)} from the grid at the lowest rate, to use when power costs more.`);
  else if (withIt.import < without.import * 0.15) texts.push('The battery supplies nearly everything the home would have bought.');
  else if (withIt.export < without.export * 0.15) texts.push('Nearly all the spare solar is stored, but there is not enough of it to replace all the power bought.');
  else if (fullDays === length) texts.push(length === 1 ? 'The battery fills up.' : 'The battery fills up every day.');
  else if (fullDays > 0) texts.push(`The battery fills up on ${numberWord(fullDays)} of ${inDays(length)}.`);
  else texts.push('The battery does not fill up on any of these days.');
  return { amount, about: cents < 0 ? `more than without the battery ${when}` : `saved ${when}`, story: texts.join(' ') };
}

// ---- A typical day

const MUCH = 0.05; // kWh in an hour, or it is not worth a sentence

// How a day goes, from the kWh in each hour of dayHours().
export function dayStory({ supplied, stored, charged }) {
  const busy = (hours) => (sum(hours) < 0.1 ? null : busiestHours(hours, 0.7));
  const between = (found) => (found.length === 24 ? 'through the whole day' : `between ${hoursText(found)}`);
  const [used, solar, grid] = [supplied, stored, charged].map(busy);
  if (!used) return solar || grid ? 'The battery fills up but gives almost nothing back on a day like this.' : 'The battery does almost nothing on a day like this.';
  return [
    solar && `Most of the spare solar that is stored goes into the battery ${between(solar)}.`, grid && `It fills up from the grid mostly ${between(grid)}.`,
    `Most of what the battery supplies is used ${between(used)}.`
  ].filter(Boolean).join(' ');
}

// What the battery does in one hour. `rate` is the price of a kWh then, or null if it is not always the same.
export function hourStory({ supplied, stored, charged, rate, feedIn, currency }) {
  const costs = rate === null ? null : Math.round(supplied * rate * 100);
  if (supplied >= MUCH && costs !== 0) {
    return costs === null ? 'The battery supplies power that would have been bought.' : `The battery avoids about ${costs < 100 ? centsText(costs / 100, currency.id) : exactMoney(costs / 100, currency.symbol)} of bought power in this hour.`;
  }
  if (charged >= MUCH) return 'The battery fills up from the grid.';
  if (stored >= MUCH) return feedIn > 0 ? `Solar that would earn ${centsText(feedIn, currency.id)} a kWh is kept for later.` : 'Solar that would earn nothing is kept for later.';
  return 'The battery makes little difference in this hour.';
}

// ---- The bill

const billAmount = (value, symbol) => (shownDollars(value) < 0 ? `a credit of ${money(-value, symbol)}` : money(value, symbol));

export function billTitle(without, withIt, symbol) {
  const difference = shownDollars(withIt) - shownDollars(without);
  if (difference === 0) return `Your bill stays at ${billAmount(without, symbol)} a year`;
  return `Your bill ${difference < 0 ? 'falls' : 'rises'} from ${billAmount(without, symbol)} to ${billAmount(withIt, symbol)} a year`;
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

const average = (list, months) => sum(months.map((month) => list[month - 1])) / months.length;

// A heading for the savings in each month that fits them, and a reason if the data shows one: { title, reason }.
// `spare` and `stored` have the kWh of spare solar and of stored solar on an average day of each month.
export function describeMonths(months, seasons, { spare, stored }) {
  const saved = months.map((month) => month.saved);
  const whole = saved.map(shownDollars);
  const mean = sum(saved) / 12;
  if (whole.every((amount) => amount === 0)) return { title: 'It saves you nothing in any month', reason: null };
  if (mean <= 0) return { title: 'What it does to your bill each month', reason: null };
  if (Math.max(...whole) - Math.min(...whole) <= mean * 0.15) return { title: 'It saves you about the same every month', reason: null };
  const [low] = seasons.map((season) => ({ season, value: average(saved, season.months) })).sort((a, b) => a.value - b.value);
  // Less than in the year as a whole, and than in every month outside those three.
  const others = saved.filter((_, m) => !low.season.months.includes(m + 1));
  if (low.value > mean * 0.85 || low.value > Math.min(...others)) return { title: 'What it saves you each month', reason: null };
  const short = (list) => average(list, low.season.months) < 0.85 * (sum(list) / 12);
  return {
    title: `It saves you less ${low.season.when}`,
    reason: short(spare) && short(stored) ? 'There is less spare solar to store then, so the battery has less to give back.' : null
  };
}

// An hour from 0 to 23, as "6 pm to 7 pm".
export const hourText = (hour) => `${clockTime(hour * 60)} to ${clockTime((hour + 1) * 60)}`;
