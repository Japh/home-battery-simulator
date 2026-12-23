// The sentences beside the charts, checked against many invented homes and plans. Every claim is worked out again here from
// the readings, the rates and what the battery did. A sentence that is not known here fails, so that a new one gets a check.

import test from 'node:test';
import assert from 'node:assert/strict';
import { runBattery } from '../site/js/battery.js';
import { daysTogether, examineBattery } from '../site/js/detail.js';
import { createSchedule } from '../site/js/plan.js';
import { calculate } from '../site/js/results.js';
import { DAY, labelParts, timeZone, toLabel } from '../site/js/time.js';
import { billTitle, dayStory, describeMonths, describeWeek, hourStory } from '../site/js/page/answer-words.js';
import { flowsByMonth } from '../site/js/page/bill-parts.js';
import { MONTHS } from '../site/js/page/format.js';
import { highestHours, monthlySavings } from '../site/js/page/report-data.js';
import { seasonsOf } from '../site/js/page/seasons.js';
import { dayHours } from '../site/js/page/typical-day.js';
import { describeAnswer, rankQuotes, WAYS } from '../site/js/page/verdict-words.js';
import { describePeriod, monthRows, peakQuarters } from '../site/js/page/whole-period.js';
import { fullCoverage, period, planOf, readingsFrom } from './helpers.js';

const HOMES = Number(process.env.HOMES ?? 40);
const FIRST = Number(process.env.FIRST ?? 1);
const STEP = 30; // minutes; every zone below is a whole number of these from UTC
const ZONES = ['Australia/Sydney', 'Australia/Hobart', 'Australia/Brisbane', 'Australia/Lord_Howe', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'UTC'];
const WEEKDAYS = [1, 2, 3, 4, 5];
const NEAR = 1e-6;

const plain = (text) => text.replaceAll('\u00A0', ' ');
const total = (list) => list.reduce((sum, value) => sum + value, 0);
const about = (a, b, room) => Math.abs(a - b) <= room;

function randomFrom(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (low, high) => low + next() * (high - low);
  return { next, between, whole: (low, high) => Math.floor(between(low, high + 1)), pick: (list) => list[Math.floor(next() * list.length)], chance: (odds) => next() < odds };
}

// ---- Inventing a home

function inventPlan({ pick, chance, between }) {
  const cents = (low, high) => Math.round(between(low, high)) / 100;
  const rest = { clock: pick(['local', 'standard']), exportRate: chance(0.2) ? 0 : chance(0.15) ? 0.35 : cents(2, 12) };
  const [low, middle, high] = [cents(8, 18), cents(19, 30), cents(31, 60)];
  const kinds = {
    flat: () => planOf(middle, [], rest),
    peak: () => planOf(low, [period(high, 15, 21, { name: 'Peak' })], rest),
    seasons: () => planOf(low, [period(high, 15, 21, { name: 'Peak', months: [12, 1, 2] }), period(middle, 16, 20, { name: 'Shoulder', months: [6, 7, 8] })], rest),
    night: () => planOf(high, [period(low, 22, 6, { name: 'Night' })], rest),
    twoNames: () => planOf(low, [period(high, 6, 9, { name: 'Morning peak' }), period(high, 17, 21, { name: 'Evening peak' })], rest),
    weekdays: () => planOf(middle, [period(high, 14, 20, { name: 'Peak', days: WEEKDAYS }), period(low, 0, 6, { name: 'Off-peak' })], rest),
    late: () => planOf(low, [period(high, 20, 2, { name: 'Peak', days: [5, 6] })], rest),
    onlySeason: () => planOf(low, [period(high, 0, 24, { name: 'Winter', months: [6, 7, 8] })], rest)
  };
  return kinds[pick(Object.keys(kinds))]();
}

function inventHome(seed) {
  const random = randomFrom(seed);
  const { pick, chance, between, whole } = random;
  const zone = pick(ZONES);
  const clock = timeZone(zone);
  const start = clock.fromLocal(toLabel(2023, whole(1, 12), whole(1, 28)))[0];
  const count = (chance(0.6) ? 365 : whole(20, 430)) * (DAY / STEP);
  const [base, evening, morning, winterUse] = [between(0, 0.4), between(0, 3), between(0, 1.5), between(0, 2)];
  const [sun, tilt] = [chance(0.2) ? 0 : between(0.2, 6), between(0, 0.9)];
  const isSouth = zone.startsWith('Australia');
  const away = chance(0.3) ? whole(0, 300) : -1; // a fortnight with nothing used
  const [imports, exports] = [[], []];
  for (let i = 0; i < count; i++) {
    const { month, minuteOfDay } = labelParts(clock.toLocal(start + i * STEP));
    const hour = minuteOfDay / 60;
    const summer = Math.cos(((month - 1) / 6) * Math.PI) * (isSouth ? 1 : -1); // 1 in the middle of summer, -1 in winter
    const day = Math.floor((i * STEP) / DAY);
    const isAway = away >= 0 && day >= away && day < away + 14;
    const need = isAway ? 0 : (base + (hour >= 17 && hour < 22 ? evening : 0) + (hour >= 6 && hour < 9 ? morning : 0)) * (1 + winterUse * (1 - summer) / 2) * between(0.6, 1.4);
    const made = hour > 7 && hour < 17 ? sun * Math.sin(((hour - 7) / 10) * Math.PI) * (1 + tilt * summer) * between(0.1, 1) : 0;
    imports.push(Math.max(need - made, 0) / 2);
    exports.push(Math.max(made - need, 0) / 2);
  }
  let readings = readingsFrom(start, STEP, imports, exports);
  if (chance(0.35)) {
    const holes = Array.from({ length: whole(1, 3) }, () => { const from = start + whole(0, count - 1) * STEP; return [from, from + whole(1, 48 * 30) * STEP]; });
    const wanted = (_, i) => i === 0 || i === count - 1 || !holes.some(([from, to]) => readings.start[i] >= from && readings.start[i] < to);
    readings = Object.fromEntries(Object.entries(readings).map(([name, values]) => [name, values.filter(wanted)]));
  }
  return {
    zone, readings, plan: inventPlan(random), battery: { capacity: pick([0.3, 4, 10, 15, 60]), power: pick([0.5, 3, 8]) },
    efficiency: pick([0.75, 0.9, 1]), price: pick([500, 6000, 15000])
  };
}

// ---- Working the claims out again

// The rate and its name at a label on the clock of the plan.
function rateAt({ baseRate, periods }, label) {
  for (const { name, rate, days, from, to, months } of periods) {
    for (const start of [Math.floor(label / DAY) * DAY, Math.floor(label / DAY) * DAY - DAY]) { // today, or past midnight from yesterday
      const { weekday, month } = labelParts(start);
      const end = to < from ? to + DAY : to;
      if (days.includes(weekday) && (months === null || months.includes(month)) && label >= start + from && label < start + end) return { rate, name };
    }
  }
  return { rate: baseRate, name: null };
}

const clockOf = (text) => { const [, hour, half] = text.match(/^(\d+) ([ap]m)$/); return (Number(hour) % 12) + (half === 'pm' ? 12 : 0); };
const inHours = (from, to) => { const [a, b] = [clockOf(from), clockOf(to)]; return (hour) => (a < b ? hour >= a && hour < b : a === b || hour >= a || hour < b); };

// Checks a text one sentence at a time. `checks` has a pattern and what makes it true, given what the pattern found.
function check(text, checks, note) {
  let rest = plain(text);
  while (rest !== '') {
    const found = checks.map(([pattern, isTrue]) => [rest.match(new RegExp(`^(?:${pattern.source})(?: |$)`)), isTrue]).find(([match]) => match);
    assert.ok(found, `${note}: a sentence without a check: ${rest}`);
    const [match, isTrue] = found;
    assert.ok(isTrue(...match.slice(1)), `${note}: not true: ${match[0]}`);
    rest = rest.slice(match[0].length);
  }
}

const amountOf = (text) => Number(text.replace(/[^0-9.]/g, ''));

function look(home) {
  const { zone, readings, plan, battery, efficiency, price } = home;
  const coverage = fullCoverage(readings);
  readings.start.forEach((start, i) => {
    const last = i === 0 ? coverage.start : readings.start[i - 1] + STEP;
    if (start > last) coverage.gaps.push({ start: last, end: start });
    coverage.missingMinutes += start - last;
  });
  const quotes = [{ id: '1', name: 'Quote 1', price, warrantyYears: 10, ...battery }];
  const result = calculate({ readings, coverage, plan, zone, quotes, efficiency, wear: 0.02 });
  const strategy = result.quotes[0].best;
  const details = examineBattery({ readings, coverage, plan, zone, battery, strategy, efficiency });
  const flows = runBattery(readings, createSchedule(plan, zone), battery, strategy, efficiency);
  const { toLocal, toStandard } = timeZone(zone);
  let held = 0;
  const each = Array.from(readings.start, (start, i) => {
    const label = toLocal(start);
    const planLabel = plan.clock === 'standard' ? toStandard(start) : label;
    const before = held;
    const top = held + flows.solarCharge[i] + flows.gridCharge[i];
    held = top - flows.delivered[i] / efficiency;
    return {
      day: Math.floor(label / DAY), label, planLabel, parts: labelParts(planLabel), month: labelParts(label).month, rate: rateAt(plan, planLabel).rate, bought: readings.import[i], sent: readings.export[i], boughtWith: flows.import[i],
      sentWith: flows.export[i], delivered: flows.delivered[i], solar: flows.solarCharge[i], grid: flows.gridCharge[i], held, fills: before <= battery.capacity - NEAR && top > battery.capacity - NEAR
    };
  });
  return { ...home, coverage, result, strategy, details, each, seasons: seasonsOf(zone) };
}

const add = (list, field) => list.reduce((sum, one) => sum + one[field], 0);

function checkPeriod({ details, each, seasons }, note) {
  const [bought, boughtWith, sent, sentWith] = ['bought', 'boughtWith', 'sent', 'sentWith'].map((field) => add(each, field));
  const hours = new Array(24).fill(0);
  for (const { label, bought: value } of each) hours[labelParts(label).minuteOfDay / 60 | 0] += value;
  const without = describePeriod(details, 'without', { seasons, feedIn: '5c' });
  const withIt = describePeriod(details, 'with', { seasons, feedIn: '5c' });
  const same = /About the same as without the battery\./;
  check(without.bought, [
    [/At least half of it was between (.+?) and (.+?)\./, (from, to) => total(hours.filter((_, hour) => inHours(from, to)(hour))) >= bought / 2 - NEAR],
    [/It was spread through the day\./, () => hours.every((_, from) => total(hours.filter((_, hour) => (hour - from + 24) % 24 < 12)) < bought * 0.53)],
    [/No power was bought from the grid\./, () => bought === 0]
  ], note);
  check(withIt.bought, [
    [/(\d+)% (less|more) than without the battery\./, (percent, way) => about(Number(percent), (way === 'less' ? 1 : -1) * (1 - boughtWith / bought) * 100, percent === '99' ? 1 : 0.51)], // just short of all is not all
    [/(less|more) than (\d+)% (less|more) than without the battery\./, (side, percent, way) => {
      const change = (way === 'less' ? 1 : -1) * (1 - boughtWith / bought) * 100;
      return change > 0 && (side === 'less' ? change < Number(percent) : change > Number(percent));
    }],
    [same, () => about(boughtWith, bought, bought * 0.0051)],
    [/More than half of what is left is bought (.+?)\./, (when) => {
      const { months } = seasons.find((season) => season.when === when);
      return add(each.filter(({ month }) => months.includes(month)), 'boughtWith') > boughtWith / 2 - NEAR;
    }],
    [/No power was bought without the battery either\./, () => bought === 0]
  ], note);
  check(without.sent, [[/Spare solar, earning 5c a kWh\./, () => sent > 0], [/This home sends no solar to the grid\./, () => sent === 0]], note);
  check(withIt.sent, [[/The rest went into the battery\./, () => sentWith < sent], [same, () => about(sent, sentWith, sent * 0.0051)], [/This home sends no solar to the grid\./, () => sent === 0]], note);
}

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];

function checkWeek({ details: { days }, each, coverage, strategy, plan, efficiency, zone }, start, note) {
  const week = daysTogether(days, start);
  const said = describeWeek(week, '$');
  const first = days.first + start;
  const inside = each.filter(({ day }) => day >= first && day < first + week.length);
  if (inside.length === 0) return assert.equal(said.amount, 'No readings', note);
  if (said.amount === 'No readings') return assert.ok(inside.length <= 2, note);
  const at = each.indexOf(inside[0]);
  const gained = inside.at(-1).held - (each[at - 1]?.held ?? 0);
  const [bought, boughtWith, sent, sentWith, solar, grid, delivered] = ['bought', 'boughtWith', 'sent', 'sentWith', 'solar', 'grid', 'delivered'].map((field) => add(inside, field));
  const saved = inside.reduce((sum, one) => sum + (one.bought - one.boughtWith) * one.rate - (one.sent - one.sentWith) * plan.exportRate, 0);
  assert.ok(about(amountOf(said.amount), Math.abs(saved), 0.0051), `${note}: ${said.amount} is not ${saved}`);
  if (said.about.startsWith('more than')) assert.ok(saved < 0, note);
  else assert.ok(saved > -0.0051, note);
  const wanted = (timeZone(zone).fromLocal((first + week.length) * DAY)[0] - timeZone(zone).fromLocal(first * DAY)[0]) / STEP;
  const isWhole = inside.length >= wanted - (coverage.start > timeZone(zone).fromLocal(first * DAY)[0] || coverage.end < timeZone(zone).fromLocal((first + week.length) * DAY)[0] ? 4 : 0);
  assert.equal(said.about.includes('in the readings there are'), !isWhole, note);
  const filled = new Set(inside.filter(({ fills }) => fills).map(({ day }) => day)).size;
  check(said.story, [
    [/Some readings are missing, so this is not the whole amount\./, () => !isWhole],
    [/There was no spare solar to store\./, () => sent < 0.05 && grid < 0.05],
    [/The battery took in almost nothing\./, () => solar + grid < 0.05 + NEAR],
    [/What the battery gave back was worth less than what went into it\./, () => saved < 0 && delivered < (solar + grid) + Math.max(-gained, 0) * efficiency + NEAR],
    [/The battery ends with more stored than at the start, to use later\./, () => gained > 0.049],
    [/The battery took ([\d,]+) kWh from the grid at the lowest rate, to use when power costs more\./, (kWh) => strategy === 'grid' && about(amountOf(kWh), grid, 0.51)],
    [/The battery supplies nearly everything the home would have bought\./, () => boughtWith < bought * 0.1501],
    [/Nearly all the spare solar goes into the battery\./, () => sentWith < sent * 0.1501 && about(solar, sent - sentWith, NEAR)],
    [/The battery fills up\./, () => week.length === 1 && filled === 1],
    [/The battery fills up every day\./, () => filled === week.length],
    [/The battery fills up on (\w+) of these (\w+) days\./, (some, of) => NUMBERS[filled] === some && NUMBERS[week.length] === of],
    [/The battery does not fill up on any of these days\./, () => filled === 0]
  ], note);
}

// The hours marked in a week, and what they are called.
function checkPeaks({ plan, zone }, first, note) {
  const ratesIn = new Map(); // month -> its lowest and highest rate
  const { bands, name } = peakQuarters(createSchedule(plan, zone), zone, first, 7);
  const { toLocal, toStandard, fromLocal } = timeZone(zone);
  const marked = new Set(bands.flatMap(([at, length]) => Array.from({ length }, (_, i) => at + i)));
  const names = new Set();
  for (let quarter = 0; quarter < 7 * 96; quarter++) {
    const [instant] = fromLocal(first * DAY + quarter * 15);
    if (instant === undefined) continue;
    const label = plan.clock === 'standard' ? toStandard(instant) : toLocal(instant);
    const { year, month, day } = labelParts(label);
    const found = rateAt(plan, label);
    if (marked.has(quarter)) names.add(found.name);
    if (day === 1) continue; // may have hours of the month before
    if (!ratesIn.has(month)) {
      const inMonth = Array.from({ length: 7 * 48 }, (_, i) => rateAt(plan, toLabel(year, month, 8) + i * 30).rate);
      ratesIn.set(month, [Math.min(...inMonth), Math.max(...inMonth)]);
    }
    const [lowest, highest] = ratesIn.get(month);
    const isHighest = found.rate === highest && lowest < highest;
    assert.equal(marked.has(quarter), isHighest, `${note}: quarter ${quarter} of the week`);
  }
  if (name === 'Peak hours') assert.ok(names.size === 1 && /peak/i.test([...names][0]) && !/off/i.test([...names][0]), `${note}: ${[...names]}`);
  else assert.equal(name, 'Highest rate');
}

function checkTypicalDay({ details, plan, each, strategy }, months, days, note) {
  const chosen = ({ month, weekday }) => (months === null || months.includes(month)) && (days === 'all' || WEEKDAYS.includes(weekday) === (days === 'weekdays'));
  const inside = each.filter(({ parts }) => chosen(parts));
  const hours = dayHours(details.typical, { months, days });
  if (inside.length === 0) return assert.ok(hours.home.every((value) => value === null), note);
  if (hours.home.some((value) => value === null)) return undefined; // the page says there is no data for those hours
  const slots = Array.from({ length: 48 }, () => []); // by half hour, as gaps can be in one of them
  for (const one of inside) slots[one.parts.minuteOfDay / STEP].push(one);
  const average = (field) => Array.from({ length: 24 }, (_, hour) => total([0, 1].map((half) => add(slots[hour * 2 + half], field) / slots[hour * 2 + half].length)));
  const [supplied, solar, grid] = ['delivered', 'solar', 'grid'].map(average);
  const most = (list) => (from, to) => total(list.filter((_, hour) => inHours(from, to)(hour))) >= total(list) * 0.7 - 1e-3;
  check(dayStory(hours), [
    [/Most of the spare solar that is stored goes into the battery between (.+?) and (.+?)\./, most(solar)],
    [/Most of what it takes from the grid goes in between (.+?) and (.+?)\./, (from, to) => strategy === 'grid' && most(grid)(from, to)],
    [/Most of what the battery supplies is used between (.+?) and (.+?)\./, most(supplied)],
    [/The battery charges, but gives almost nothing back on a day like this\./, () => total(supplied) < 0.101 && total(solar) + total(grid) > 0.099],
    [/The battery does almost nothing on a day like this\./, () => Math.max(...[supplied, solar, grid].map(total)) < 0.101]
  ], note);

  const { bands, rate, name } = highestHours(plan, months, days);
  const names = new Set();
  for (const month of months ?? MONTHS.map((_, m) => m + 1)) {
    for (let day = 8; day < 15; day++) {
      const midnight = toLabel(2023, month, day);
      if (!chosen(labelParts(midnight))) continue;
      for (let minute = 0; minute < DAY && bands.length > 0; minute += 30) {
        const found = rateAt(plan, midnight + minute);
        const isIn = bands.some(([from, to]) => minute >= from && minute < to);
        assert.ok(isIn ? found.rate === rate : found.rate < rate, `${note}: the hours marked, month ${month}, ${minute}`);
        if (isIn) names.add(found.name);
      }
    }
  }
  if (bands.length > 0 && name !== 'Highest rate') assert.deepEqual([...names], [name], note);

  for (let hour = 0; hour < 24; hour++) {
    const rates = new Set([...slots[hour * 2], ...slots[hour * 2 + 1]].map((one) => one.rate));
    const only = rates.size === 1 ? [...rates][0] : null;
    check(hourStory({ supplied: hours.supplied[hour], stored: hours.stored[hour], charged: hours.charged[hour], rate: only, feedIn: plan.exportRate, currency: { id: 'dollar', symbol: '$' } }), [
      [/The battery avoids about (.+?) of bought power in this hour\./, (text) => about(amountOf(text) / (text.endsWith('c') ? 100 : 1), supplied[hour] * only, 0.0052)],
      [/The battery supplies power that would have been bought\./, () => supplied[hour] > 0.049],
      [/The battery charges from the grid\./, () => grid[hour] > 0.049],
      [/Solar that would earn (.+?)c a kWh is kept for later\./, (cents) => solar[hour] > 0.049 && about(Number(cents), plan.exportRate * 100, NEAR)],
      [/Solar that would earn nothing is kept for later\./, () => solar[hour] > 0.049 && plan.exportRate === 0],
      [/The battery makes little difference in this hour\./, () => supplied[hour] * (only ?? 1) < 0.051 && solar[hour] < 0.051 && grid[hour] < 0.051]
    ], `${note}, hour ${hour}`);
  }
}

function checkBill({ result, details, each, seasons, plan }, note) {
  const [quote] = rankQuotes(result);
  const figures = quote.strategies[quote.best];
  const [without, withIt] = [result.baseline.annualBill, figures.annualBill];
  const near = (text, value) => about(amountOf(text), value, 0.51);
  check(billTitle(without, withIt, '$'), [
    [/Your bill (falls|rises) from (.+?) to (.+?) a year/, (way, from, to) => (withIt < without) === (way === 'falls') && near(from, without) && near(to, withIt)],
    [/Your credit (grows|shrinks) from (.+?) to (.+?) a year/, (way, from, to) => (withIt < without) === (way === 'grows') && near(from, -without) && near(to, -withIt)],
    [/Your (bill|credit) stays at (.+?) a year/, (kind, at) => about(without, withIt, 1) && near(at, kind === 'bill' ? without : -without)],
    [/Your yearly bill of (.+?) becomes a credit of (.+?)/, (from, to) => near(from, without) && near(to, -withIt)],
    [/Your yearly credit of (.+?) becomes a bill of (.+?)/, (from, to) => near(from, -without) && near(to, withIt)]
  ], note);

  const months = monthlySavings(result, figures);
  if (months[0].without !== null) {
    const { title, reason } = describeMonths(months, seasons, flowsByMonth(details.days), '$');
    const known = months.filter(({ estimated }) => !estimated);
    const mean = (list) => total(list) / list.length;
    const compare = (when, valueOf) => {
      const season = seasons.find((one) => one.when === when);
      const of = (isIn) => known.filter(({ month }) => season.months.includes(month) === isIn).map(valueOf).filter((value) => value !== null);
      return of(true).length > 1 && of(false).length > 5 && mean(of(true)) < mean(of(false)) - NEAR;
    };
    check(title, [
      [/It saves you nothing in any month/, () => months.every(({ saved }) => Math.abs(saved) < 0.0051)],
      [/It changes your bill by less than \$1 in every month/, () => months.every(({ saved }) => Math.abs(saved) < 1)],
      [/What (?:it saves you|it does to your bill) each month/, () => true],
      [/It saves you about the same every month/, () => Math.max(...months.map(({ saved }) => saved)) - Math.min(...months.map(({ saved }) => saved)) < mean(months.map(({ saved }) => saved)) * 0.15 + 1],
      [/It saves you less (.+?)/, (when) => compare(when, ({ saved }) => saved)]
    ].map(([pattern, isTrue]) => [new RegExp(`${pattern.source}$`), isTrue]), note);
    if (reason) {
      const when = title.replace('It saves you less ', '');
      const aDay = (field) => ({ month }) => {
        const inside = each.filter((one) => one.month === month);
        return inside.length < 48 * 7 ? null : (add(inside, field) * 48) / inside.length;
      };
      check(reason, [[/There is less spare solar to store then, so the battery has less to give back\./, () => ['sent', 'solar', 'delivered'].every((field) => compare(when, aDay(field)))]], note);
    }
  }

  if (quote.verdict.kind === 'cannot-say') return;
  const { lead } = describeAnswer([quote], result, plan, 'dollar');
  const all = Object.entries(quote.strategies);
  if (all.length === 1) return assert.doesNotMatch(lead, /set to|whichever/, note);
  if (quote.verdict.kind === 'does-not-save') {
    assert.match(lead, /That is the same whichever way it is run\.$/, note);
    return assert.ok(all.every(([, { annualSavings }]) => annualSavings <= 0), note);
  }
  const named = Object.keys(WAYS).filter((way) => lead.includes(`This is with the battery ${WAYS[way].how}.`));
  assert.equal(named.length, 1, note);
  assert.equal(quote.strategies[named[0]].annualSavings, Math.max(...all.map(([, one]) => one.annualSavings)), note);
}

// A month is marked in the table unless all its hours have readings, but for up to two where the file starts or ends.
function checkMonthTable({ details, readings, zone, coverage }, note) {
  const { toLocal, fromLocal } = timeZone(zone);
  const counts = new Map();
  for (const start of readings.start) { const { year, month } = labelParts(toLocal(start)); const key = `${MONTHS[month - 1]} ${year}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
  for (const [name] of monthRows(details)) {
    const [, key, , mark] = name.match(/^(\w+ \d+)( \((.+)\))?$/);
    const [word, year] = key.split(' ');
    const month = MONTHS.indexOf(word) + 1;
    const [from, to] = [fromLocal(toLabel(Number(year), month, 1))[0], fromLocal(toLabel(Number(year), month + 1, 1))[0]];
    const [inPeriod, whole] = [(Math.min(to, coverage.end) - Math.max(from, coverage.start)) / STEP, (to - from) / STEP];
    assert.equal(mark, counts.get(key) < inPeriod ? 'part missing' : inPeriod < whole - 4 ? 'part' : undefined, `${note}: ${name}`);
  }
}

test('what is said beside the charts is true of any home', () => {
  for (let seed = FIRST; seed < FIRST + HOMES; seed++) {
    const home = look(inventHome(seed));
    const { details: { days }, seasons } = home;
    const note = `home ${seed}`;
    checkPeriod(home, note);
    checkBill(home, note);
    checkMonthTable(home, note);
    for (let start = 0; start < days.count; start += 11) {
      checkWeek(home, start, `${note}, day ${start}`);
      checkPeaks(home, days.first + start, `${note}, day ${start}`);
    }
    for (const months of [null, ...seasons.map((season) => season.months), [10]]) {
      for (const kind of ['all', 'weekdays', 'weekends']) checkTypicalDay(home, months, kind, `${note}, months ${months}, ${kind}`);
    }
  }
});
