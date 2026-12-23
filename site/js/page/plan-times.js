// The times that the labels in a file suggest for the plan (label-times.js): filling them in, putting them in place
// of what someone typed and back, and saying how the two differ. Times that someone typed are only ever replaced
// by useFileTimes(), and undoFileTimes() brings them back.

import { compareTimes, OFF_PEAK, PEAK, timesSuitZone, usualName } from '../label-times.js';
import { DAY } from '../time.js';
import { clockTime, duration, list } from './format.js';
import { monthsOf, partsOfDay } from './paint.js';
import { daylightSaving, hasDaylightSaving } from './places.js';
import { describeDays, hasHours, sameName, timeFrom, typeOf } from './plan-entry.js';

const thisYear = () => new Date().getFullYear();

// The times suggested by the file in use, or null if there are none or they do not hold at the chosen place.
export function timesInFile({ file, meter }, year = thisYear()) {
  const suggested = file?.data.suggestedTimes ?? null;
  return suggested && timesSuitZone(suggested, meter.zone, year) ? suggested : null;
}

// null, 'same', 'clock' or 'different'. `plan` is from checkPlanEntry(), so an unfinished one is not compared.
export const compareWithFile = (plan, suggested, year = thisYear()) => (plan && suggested ? compareTimes(plan, suggested, year) : null);

// ---- Changing the plan

// Call when someone changes days, hours, months or the clock, or adds or removes a time or a rate.
export function markTyped(plan) {
  plan.timesFrom = 'person';
}

// The hours as they are now, to come back to. `kept` has the last ones put aside at its end.
const timesOf = ({ groups, clock, timesFrom, filled }) => ({ groups, clock, timesFrom, filled });
const hoursOnly = ({ groups }) => JSON.stringify(groups.map(({ id, times, months, chosenMonths }) => [id, times.map(({ id: _, ...time }) => time), months, chosenMonths]));
const isSameTimes = (a, b) => hoursOnly(a) === hoursOnly(b);

// Puts aside the hours that a plan had before, as painting from one rate all day starts without any.
export function keepTimes(plan, before) {
  if (hasHours(before) && !isSameTimes(before, plan)) plan.kept = [...plan.kept.filter((one) => !isSameTimes(one, before)), timesOf(before)];
}

// What bringBackTimes() would bring back: the hours behind one rate all day, or the last ones put aside, or null.
const timesToBringBack = (plan) => (plan.type === 'flat' && hasHours(plan) ? plan : plan.kept.at(-1) ?? null);

// The hours in the plan now take their place, at the other end, so that using this again and again goes round all of
// them. Names and prices stay as they were last entered.
export function bringBackTimes(plan) {
  const earlier = timesToBringBack(plan);
  if (earlier !== plan) {
    const left = plan.kept.slice(0, -1);
    const groups = earlier.groups.map((group) => {
      const { name, rate } = plan.groups.find(({ id }) => id === group.id) ?? group;
      return { ...group, name, rate };
    });
    plan.kept = hasHours(plan) ? [timesOf(plan), ...left] : left;
    Object.assign(plan, { groups, clock: earlier.clock ?? plan.clock, timesFrom: earlier.timesFrom, filled: earlier.filled });
  }
  plan.type = 'times';
}

// The button for that, or null.
export function bringBackText(plan, suggested) {
  const earlier = timesToBringBack(plan);
  if (!earlier) return null;
  if (earlier.timesFrom === 'file') return `Bring back the times from ${suggested && earlier.filled.suggested === suggested ? 'my' : 'a'} file`;
  return earlier === plan ? 'Bring back my times' : 'Bring back my earlier times';
}

// Do two names mean the same rate? Yes if they are alike, or if both are a spelling of, say, "Off-peak" and `names`,
// all those in the file, have only one such rate.
function meansSame(name, inFile, names) {
  const usual = usualName(inFile);
  return sameName(name, inFile) || (usual !== null && usualName(name) === usual && names.filter((one) => usualName(one) === usual).length === 1);
}

// Which entered rate stands for each rate with times in the file, as { found, rest, left }: found has a rate or null
// for each, rest is one entered under a name for all other times, and left has every rate not in found. Only names
// decide, because a wrong guess would put a price at the wrong hours.
function pairRates({ groups }, { rates, rest }) {
  const names = [...rates.map(({ name }) => name), rest];
  const left = [...groups];
  const take = (group) => (group ? left.splice(left.indexOf(group), 1)[0] : null);
  const found = rates.map(({ name }) => take(left.find((group) => sameName(group.name, name))));
  // Of several other spellings, such as a summer and a winter peak, none is the one.
  const onlyOne = (isAlike) => {
    const alike = left.filter(({ name }) => isAlike(name));
    return alike.length === 1 ? alike[0] : null;
  };
  rates.forEach(({ name }, i) => { found[i] ??= take(onlyOne((entered) => meansSame(entered, name, names))); });
  // A file may have another word for off-peak, such as "Anytime".
  const isOffPeak = (entered) => usualName(entered) === OFF_PEAK && !names.some((name) => usualName(name) === OFF_PEAK);
  const atRest = left.find((group) => sameName(group.name, rest)) ?? onlyOne((entered) => meansSame(entered, rest, names) || isOffPeak(entered));
  return { found, rest: atRest, left };
}

// An answer about daylight saving that the person gave stays, unless `replaceClock` is true. Rates are made anew,
// so that the ones before can be put back.
function putTimes(plan, suggested, found, { clocksMove, replaceClock }) {
  const isClockOpen = replaceClock || plan.clock === null || (plan.timesFrom === 'file' && plan.filled.clock);
  plan.groups = suggested.rates.map(({ name, times }, i) => {
    const { id, name: entered, rate } = found[i] ?? { id: plan.next++, name, rate: '' };
    return { id, name: entered.trim() ? entered : name, rate, times: times.map((time) => timeFrom(plan.next++, time)), months: 'all', chosenMonths: [] };
  });
  // Without daylight saving a file cannot say how the times would move with it.
  if (isClockOpen) plan.clock = clocksMove ? suggested.clock : null;
  plan.filled = { suggested, clock: isClockOpen && clocksMove };
  plan.timesFrom = 'file';
}

const hasPrice = ({ rate }) => rate.trim() !== '';

// Fills in the file's times if nobody typed any and no price would be lost or end up at the wrong hours. Says
// whether it did. Call after a file is taken into use or the place changes.
export function fillInTimes(state, year = thisYear()) {
  const { plan, meter } = state;
  const suggested = timesInFile(state, year);
  if (!suggested || (plan.timesFrom === 'person' && hasHours(plan))) return false;
  if (plan.timesFrom === 'file' && plan.filled.suggested === suggested) return false; // they are there already
  const { found, left } = pairRates(plan, suggested);
  // With a rate that is not in the file, the price of all other times may belong to other hours there.
  if (left.some(hasPrice) || (left.length > 0 && plan.other.trim())) return false;
  putTimes(plan, suggested, found, { clocksMove: hasDaylightSaving(meter.zone, year), replaceClock: false });
  return true;
}

// Puts the file's times in place of the ones entered, whoever gave them.
export function useFileTimes(state, year = thisYear()) {
  const { plan, meter } = state;
  const suggested = timesInFile(state, year);
  const { type, groups, other, clock, timesFrom, filled, kept } = plan;
  const { found, rest, left } = pairRates(plan, suggested);
  putTimes(plan, suggested, found, { clocksMove: hasDaylightSaving(meter.zone, year), replaceClock: true });
  // Someone may have entered it the other way round, with the peak price at all other times.
  if (rest) {
    const unpriced = plan.groups.filter((group) => !hasPrice(group));
    if (unpriced.length === 1) unpriced[0].rate = other;
    plan.other = rest.rate;
  } else if (left.some(hasPrice) && plan.groups.some((group) => !hasPrice(group))) {
    plan.other = ''; // it is not clear which prices were for which hours, so ask for them again
  }
  plan.type = 'times';
  plan.kept = [];
  plan.undo = { type, groups, other, clock, timesFrom, filled, kept };
}

export function undoFileTimes(plan) {
  Object.assign(plan, plan.undo, { undo: null });
}

// ---- Words

// The hint for the question about how the plan charges.
export const labelsText = ({ rates, rest }) =>
  `Your file labels its readings ${list([...rates.map(({ name }) => name), rest])}. That usually means different rates at different times.`;

// Where filled-in times come from, or null if the person gave them or no file is loaded.
export function sourceText({ plan, file }, { suggested, clocksMove }) {
  if (plan.timesFrom !== 'file' || !file) return null;
  if (plan.filled.suggested !== suggested) return 'These days and times came from labels in a file, but those no longer apply. Check them against your plan.';
  return `These days and times${clocksMove && plan.filled.clock ? ', and the daylight saving answer,' : ''} come from the labels in your file. Check them against your plan. Files do not hold prices, so enter those from your bill.`;
}

const hoursText = ({ from, to }) => (from === 0 && to === DAY ? 'all day' : `${clockTime(from)} to ${clockTime(to)}`);

// "Monday to Friday, 6 am to 9 am and 3 pm to 8 pm; Sunday, 3 pm to 8 pm"
function describeTimes(times) {
  const byDays = new Map();
  for (const time of times) {
    const days = describeDays(time.days);
    byDays.set(days, [...(byDays.get(days) ?? []), hoursText(time)]);
  }
  return [...byDays].map(([days, hours]) => `${days}, ${list(hours)}`).join('; ');
}

export const isWarning = (difference) => difference === 'different' || difference === 'clock';

// The warning, or null if there is nothing to warn about: { title, text, rates, texts }, where rates is a list to
// show after the text, or null.
export function describeDifference({ difference, suggested, clocksMove }, zone, year = thisYear()) {
  if (!isWarning(difference)) return null;
  const isStandard = suggested.clock === 'standard';
  const texts = ['If you have changed plans or are trying another one, leave them as they are.'];
  if (clocksMove && isStandard) texts.unshift(`During daylight saving, the clock on the wall is ${duration(daylightSaving(zone, year))} ahead of standard time.`);
  if (difference === 'clock') {
    const clock = isStandard ? 'stay on standard time all year' : 'follow the clock on the wall';
    return { title: 'Check the daylight saving answer.', text: `Your hours match the labels in your file, but in the file they ${clock}.`, rates: null, texts };
  }
  const title = 'Check your times.';
  const clock = isStandard ? 'on standard time all year' : 'by the clock on the wall';
  const [first, ...others] = suggested.rates;
  if (others.length === 0) {
    return { title, text: `They differ from the labels in your file, which give ${first.name} as ${describeTimes(first.times)}${clocksMove ? `, ${clock}` : ''}.`, rates: null, texts };
  }
  if (clocksMove) texts.unshift(`All of these are ${clock}.`);
  return { title, text: 'They differ from the labels in your file, which give:', rates: suggested.rates.map(({ name, times }) => `${name}: ${describeTimes(times)}`), texts };
}

const DAYS = [1, 2, 3, 4, 5, 6, 0];
const MOST_DRAWN = 2; // rates

// The file's times as a plan, with the place of each rate as its id.
const asPlan = ({ rates }) => ({ type: 'times', groups: rates.map(({ times }, id) => ({ id, months: 'all', times: times.map((time) => timeFrom(0, time)) })) });

const hoursOf = (plan, day, id) => partsOfDay(plan, day, 1).filter(({ ids }) => ids.includes(id)).map(({ from, to }) => ({ from, to }));

// The days, in groups with the same hours: [{ days, hours }], where `days` is null for all of them.
function byHours(valueOf) {
  const groups = Map.groupBy(DAYS, (day) => JSON.stringify(valueOf(day)));
  return [...groups].map(([hours, days]) => ({ days: groups.size === 1 ? null : days, hours: JSON.parse(hours) }));
}

// The rates whose hours differ from the file's, to draw one above the other: [{ name, days, entered, inFile }], with a list of
// { from, to } of one day each. `days` are those that differ, or null for every day. It is null if two bars could not
// show all of the difference, or if it is not clear which rate stands for which.
export function comparedHours(plan, suggested) {
  if (typeOf(plan) !== 'times' || plan.groups.some((group) => monthsOf(group).length !== 12)) return null;
  const { found, left } = pairRates(plan, suggested);
  if (left.length > 0 || found.includes(null)) return null;
  const file = asPlan(suggested);
  const rates = [];
  for (const [i, group] of found.entries()) {
    const differing = byHours((day) => [hoursOf(plan, day, group.id), hoursOf(file, day, i)]).filter(({ hours: [ours, theirs] }) => JSON.stringify(ours) !== JSON.stringify(theirs));
    if (differing.length > 1) return null;
    for (const { days, hours: [entered, inFile] } of differing) rates.push({ name: suggested.rates[i].name, days, entered, inFile });
  }
  return rates.length > 0 && rates.length <= MOST_DRAWN ? rates : null;
}

// The times that came from the file, to draw: [{ name, days, hours }], with `days` as above. null if one bar for each rate
// could not show them, as those on other days are different.
export function hoursInPlace(plan) {
  const rates = plan.groups.map((group) => ({ name: group.name, found: byHours((day) => hoursOf(plan, day, group.id)).filter(({ hours }) => hours.length > 0) }));
  return rates.length <= MOST_DRAWN && rates.every(({ found }) => found.length === 1) ? rates.map(({ name, found: [one] }) => ({ name, ...one })) : null;
}

// The words that go with the two bars, for times of `rates` that differ: { title, text, clocks, texts }. `clocks` are what the
// hours of each are on, or null if both are on the same.
export function describeBars(rates, plan, { suggested, clocksMove }, zone, year = thisYear()) {
  const isPeak = rates.every(({ name }) => usualName(name) === PEAK);
  const nameOf = (clock) => (clock === 'standard' ? 'on standard time' : 'by the clock on the wall');
  const differs = clocksMove && plan.clock !== suggested.clock;
  const texts = ['If you have changed plans or are trying another one, leave them as they are.'];
  if (clocksMove && [plan.clock, suggested.clock].includes('standard')) texts.unshift(`During daylight saving, the clock on the wall is ${duration(daylightSaving(zone, year))} ahead of standard time.`);
  if (clocksMove && !differs) texts.unshift(`Both ${plan.clock === 'standard' ? 'are' : 'go'} ${nameOf(plan.clock)}${plan.clock === 'standard' ? ' all year' : ''}.`);
  return {
    title: isPeak ? 'Check your peak hours first' : 'Check your times first', text: 'They differ from the labels in your file, so this answer could be wrong.',
    clocks: differs ? { entered: nameOf(plan.clock), inFile: nameOf(suggested.clock) } : null, texts
  };
}

// Which clock the times put in place are on, or null where there is only one.
export function placedClock(plan, zone, year = thisYear()) {
  if (!hasDaylightSaving(zone, year)) return null;
  return plan.clock === 'standard' ? 'They are on standard time all year.' : 'They go by the clock on the wall.';
}

export const MATCH = 'These times match the labels in your file.';
export const REPLACED = 'The times from the file are in place of yours.';

// What to announce after an edit, or '' if there is no warning or `said`, the last one announced, was the same.
export function warningNews(difference, said) {
  if (!isWarning(difference) || difference === said) return '';
  return difference === 'clock' ? 'Check the daylight saving answer. It differs from your file.' : 'Check your times. They differ from your file.';
}
