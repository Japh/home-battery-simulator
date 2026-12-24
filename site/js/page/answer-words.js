// The sentences beside the charts of an answer. Each is only said when the figures it is about make it true.

import { DAY, labelParts } from '../time.js';
import { clockTime, dateRange, duration, groupDigits, MONTHS, money, numberWord, shownDollars } from './format.js';
import { busiestStretches, stretchesText } from './meter-entry.js';
import { daylightSaving } from './places.js';
import { centsText } from './plan-entry.js';

const sum = (list) => list.reduce((total, value) => total + value, 0);

// Dollars and cents, with any minus sign before the symbol.
export function exactMoney(value, symbol = '$') {
  const digits = groupDigits(value, 2);
  return digits.startsWith('−') ? `−${symbol}${digits.slice(1)}` : symbol + digits;
}

// Totals by calendar month of a list with a value for each day from day number `first`.
export function byMonth(first, list) {
  const months = new Array(12).fill(0);
  list.forEach((value, i) => { months[labelParts((first + i) * DAY).month - 1] += value; });
  return months;
}

// ---- One week

// "17 to 23 April 2025"
export function weekName(first, length) {
  const [from, to] = [labelParts(first * DAY), labelParts((first + length - 1) * DAY)];
  if (length === 1 || from.month !== to.month) return dateRange(first * DAY, (first + length) * DAY);
  return `${from.day} to ${to.day} ${MONTHS[to.month - 1]} ${to.year}`;
}

const inDays = (length) => (length === 1 ? 'this day' : `these ${numberWord(length)} days`);

// What the battery did in some days in a row from daysTogether(), or null if there are hardly any readings.
export function weekStory({ saved, length, without, with: withIt, gridCharge, ownSolar, own, fullDays, known, missing, gained }) {
  if (known <= 60) return null; // an hour can be left where the days of the file are on another clock
  const texts = [];
  if (missing > 0) texts.push('Some readings are missing, so these are not the whole amounts.');
  const stored = without.export - withIt.export - ownSolar;
  const costsMore = Math.round(saved * 100) < 0;
  const kWh = (value) => `${groupDigits(value)} kWh`;
  if (stored + gridCharge < 0.05) texts.push(without.export < 0.05 ? 'There was no spare solar to store.' : 'The battery took in almost nothing.', costsMore && own > 0 ? 'The power it used to run itself cost more than it saved.' : '');
  else if (costsMore) texts.push(`What the battery gave back was worth less than what went into it${own > 0 ? ' and the power it used to run itself' : ''}.${gained >= 0.05 ? ' The battery ends with more stored than at the start, to use later.' : ''}`);
  else if (gridCharge >= 0.5) texts.push(`The battery took ${kWh(gridCharge)} from the grid at the lowest rate, to use when power costs more.`);
  else if (withIt.import < without.import * 0.15) texts.push('The battery supplies nearly everything the home would have bought.');
  else if (withIt.export + ownSolar < without.export * 0.15) texts.push('Nearly all the spare solar goes into the battery.');
  else if (fullDays === length) texts.push(length === 1 ? 'The battery fills up.' : 'The battery fills up every day.');
  else if (fullDays > 0) texts.push(`The battery fills up on ${numberWord(fullDays)} of ${inDays(length)}.`);
  else texts.push('The battery does not fill up on any of these days.');
  return texts.filter(Boolean).join(' ');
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
export function dayStory({ supplied, stored, charged, own }) {
  const busy = (hours) => (sum(hours) < 0.1 ? null : busiestStretches(hours, 0.7));
  const between = (found) => (found[0].length === 24 ? 'through the whole day' : stretchesText(found));
  const [used, solar, grid] = [supplied, stored, charged].map(busy);
  if (!used) {
    return solar || grid ? 'The battery charges, but gives almost nothing back on a day like this.'
      : `The battery does almost nothing on a day like this${sum(own) < 0.1 ? '' : ', apart from using power to run itself'}.`;
  }
  return [
    solar && `Most of the spare solar that is stored goes into the battery ${between(solar)}.`, grid && `Most of what it takes from the grid goes in ${between(grid)}.`,
    `Most of what the battery supplies is used ${between(used)}.`
  ].filter(Boolean).join(' ');
}

// What the battery does in one hour. `rate` is the price of a kWh then, or null if it is not always the same.
export function hourStory({ supplied, stored, charged, own, rate, feedIn, currency }) {
  const costs = rate === null ? null : Math.round(supplied * rate * 100);
  if (supplied >= MUCH && costs !== 0) {
    return costs === null ? 'The battery supplies power that would have been bought.' : `The battery avoids about ${costs < 100 ? centsText(costs / 100, currency.id) : exactMoney(costs / 100, currency.symbol)} of bought power in this hour.`;
  }
  if (charged >= MUCH) return 'The battery charges from the grid.';
  if (stored >= MUCH) return feedIn > 0 ? `Solar that would earn ${centsText(feedIn, currency.id)} a kWh is kept for later.` : 'Solar that would earn nothing is kept for later.';
  if (own >= MUCH) return 'The battery saves little or nothing in this hour, and uses power to run itself.';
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
