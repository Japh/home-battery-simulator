// The sentences beside the charts, checked against many invented homes and plans. Every claim is worked out again here from
// the readings, the rates and what the battery did. A sentence that is not known here fails, so that a new one gets a check.

import test from 'node:test';
import assert from 'node:assert/strict';
import { chargesFromGrid, everydayCapacity, runBattery } from '../site/js/battery.js';
import { daysTogether, examineBattery } from '../site/js/detail.js';
import { createSchedule, findZone } from '../site/js/plan.js';
import { annualTotal, calculate, readCalendar } from '../site/js/results.js';
import { DAY, labelParts, timeZone, toLabel } from '../site/js/time.js';
import { billTitle, dayStory, describeMonths, hourStory, weekStory } from '../site/js/page/answer-words.js';
import { describeBest, describeCycles, flowsByMonth, waysNote } from '../site/js/page/bill-parts.js';
import { MONTHS } from '../site/js/page/format.js';
import { peakQuarters } from '../site/js/page/one-week.js';
import { checkMeterEntry, newChoices } from '../site/js/page/meter-entry.js';
import { describeChange, describePeriod } from '../site/js/page/period-choice.js';
import { barParts, compareWeeks, costWords, monthsOf, viewsOf, weeksOf, weekViews } from '../site/js/page/periods.js';
import { forecastRange } from '../site/js/page/forecast-words.js';
import { answerAt } from '../site/js/page/price-range.js';
import { describeQuoteLines } from '../site/js/page/quotes-chart.js';
import { describeQuality, highestHours, monthlySavings } from '../site/js/page/report-data.js';
import { describeSavings, savingsLabel, savingsNote } from '../site/js/page/savings-chart.js';
import { seasonsOf } from '../site/js/page/seasons.js';
import { dayHours } from '../site/js/page/typical-day.js';
import { cardForecast, describeAnswer, describeBigger, describeCard, rankQuotes, WAYS } from '../site/js/page/verdict-words.js';
import { describeBars } from '../site/js/page/weeks-section.js';
import { describeChanges, gatherBlocks } from '../site/js/page/year-changes.js';
import { monthRows } from '../site/js/page/year-section.js';
import { fullCoverage, planOf } from './helpers.js';
import { inventHome, randomFrom } from './homes.js';
import { channelLine, dates, dayLine, parse } from './nem12-data.js';

const HOMES = Number(process.env.HOMES ?? 20);
const FIRST = Number(process.env.FIRST ?? 1);
const SETS = process.env.HOMES ? 5 : 2; // of quotes for each home. They take most of the time, so a usual run has fewer
const WEEKDAYS = [1, 2, 3, 4, 5];
const NEAR = 1e-6;

const plain = (text) => text.replaceAll('\u00A0', ' ');
const total = (list) => list.reduce((sum, value) => sum + value, 0);
const about = (a, b, room) => Math.abs(a - b) <= room;

// ---- Working the claims out again

// The rate and its name at a label on the clock of the plan.
function rateAt({ baseRate, periods }, label) {
  for (const { name, rate, days, from, to, months } of periods) {
    for (const start of [Math.floor(label / DAY) * DAY, Math.floor(label / DAY) * DAY - DAY]) { // today, or past midnight from yesterday
      const { weekday, month } = labelParts(start);
      const end = to < from ? to + DAY : to;
      if (days.includes(weekday) && (months === null || months.includes(month)) && label >= start + from && label < start + end) return { rate, name, month };
    }
  }
  return { rate: baseRate, name: null, month: labelParts(label).month };
}

// Whether a rate found is the highest of the month that it belongs to, in a plan with other rates in that month.
function isHighest(plan, { rate, month }) {
  const rates = Array.from({ length: 7 * 48 }, (_, i) => rateAt(plan, toLabel(2023, month, 8) + i * 30).rate);
  return rate === Math.max(...rates) && rate > Math.min(...rates);
}

function isLowest(plan, { rate, month }) {
  const rates = Array.from({ length: 7 * 48 }, (_, i) => rateAt(plan, toLabel(2023, month, 8) + i * 30).rate);
  return rate === Math.min(...rates) && rate < Math.max(...rates);
}

const every24 = Array.from({ length: 24 }, (_, hour) => hour);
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
  const { zone, step, readings, plan, battery, efficiency, ownUse, reserve, price } = home;
  const coverage = fullCoverage(readings);
  readings.start.forEach((start, i) => {
    const last = i === 0 ? coverage.start : readings.start[i - 1] + step;
    if (start > last) coverage.gaps.push({ start: last, end: start });
    coverage.missingMinutes += start - last;
  });
  const quotes = [{ id: '1', name: 'Quote 1', price, warrantyYears: 10, ...battery }];
  const result = calculate({ readings, coverage, plan, zone, quotes, efficiency, ownUse, reserve, wear: 0.02 });
  const strategy = result.quotes[0].best;
  const details = examineBattery({ readings, coverage, plan, zone, battery, strategy, efficiency, ownUse, reserve });
  const flows = runBattery(readings, createSchedule(plan, zone), battery, strategy, { efficiency, ownUse, reserve });
  const capacity = everydayCapacity(battery.capacity, reserve);
  const { toLocal, toStandard } = timeZone(zone);
  let held = 0;
  const each = Array.from(readings.start, (start, i) => {
    const label = toLocal(start);
    const planLabel = plan.clock === 'standard' ? toStandard(start) : label;
    const before = held;
    const top = held + flows.solarCharge[i] + flows.gridCharge[i];
    held = top - (flows.delivered[i] + flows.ownStored[i]) / efficiency;
    return {
      day: Math.floor(label / DAY), label, planLabel, parts: labelParts(planLabel), month: labelParts(label).month, rate: rateAt(plan, planLabel).rate, bought: readings.import[i], sent: readings.export[i], boughtWith: flows.import[i],
      sentWith: flows.export[i], delivered: flows.delivered[i], solar: flows.solarCharge[i], grid: flows.gridCharge[i], held, fills: before <= capacity - NEAR && top > capacity - NEAR,
      ownSolar: flows.ownSolar[i], ownBought: flows.ownBought[i], own: (ownUse * step) / 60000
    };
  });
  return { ...home, coverage, result, strategy, details, each, seasons: seasonsOf(zone) };
}

const add = (list, field) => list.reduce((sum, one) => sum + one[field], 0);

// What is pointed out in the pictures of a year, for every view of it.
function checkChanges({ details, each, plan, strategy, reserve }, note) {
  const { picture, months: hours } = details;
  const blocks = gatherBlocks(hours);
  const known = new Map(); // rate and month -> whether it is the highest
  const isDear = ({ planLabel }) => {
    const found = rateAt(plan, planLabel);
    const key = `${found.rate} ${found.month}`;
    if (!known.has(key)) known.set(key, isHighest(plan, found));
    return known.get(key);
  };
  const monthAt = ({ day }) => hours.list.findIndex(({ from, length }) => day - picture.first >= from && day - picture.first < from + length);
  const all = each.map((one) => ({ ...one, at: monthAt(one), hour: Math.floor(labelParts(one.label).minuteOfDay / 60), dear: isDear(one) })).filter(({ at }) => at >= 0);
  for (const view of viewsOf(hours.list.length)) {
    const inside = all.filter(({ at }) => at >= view.from && at < view.from + view.length);
    const [solar, grid, delivered, bought] = ['solar', 'grid', 'delivered', 'bought'].map((field) => add(inside, field));
    const dear = inside.filter((one) => one.dear);
    const isShort = ({ held, bought: wanted, delivered: given }) => held < 1e-6 && wanted - given > 0;
    const found = describeChanges(hours, blocks, view);
    const ids = found.map(({ id }) => id);
    assert.deepEqual([ids.includes('solar'), ids.includes('fill'), ids.includes('supply')], [solar >= 1, grid >= 1, delivered >= 1], `${note}: ${ids}, ${solar}, ${grid}, ${delivered}`);
    for (const { id, text, where, has } of found) {
      const isIn = ({ at, hour }) => has(at - view.from, hour);
      const power = (side, sign) => { // of one colour in the blocks outlined, on average
        const nets = new Map();
        for (const one of inside.filter(isIn)) {
          const key = one.at * 24 + one.hour;
          const net = side === 'with' ? one.boughtWith - one.sentWith : one.bought - one.sent;
          nets.set(key, [(nets.get(key)?.[0] ?? 0) + net, (nets.get(key)?.[1] ?? 0) + 1]);
        }
        return total([...nets.values()].map(([sum, count]) => Math.max((sign * sum) / count, 0)));
      };
      const share = (list, field) => add(list.filter(isIn), field) / add(list, field);
      check(text, [
        [/The yellow fades\./, () => power('with', -1) <= power('without', -1) * 0.9 + NEAR],
        [/([\d,]+) kWh of spare solar is stored, not sent\./, (kWh) => about(amountOf(kWh), solar, 0.51) && share(inside, 'solar') > 0.6],
        [/New purple appears\./, () => power('with', 1) > power('without', 1)],
        [/The purple gets stronger\./, () => power('with', 1) > power('without', 1)],
        [/The battery takes ([\d,]+) kWh from the grid at the lowest rate, for when power costs more\./, (kWh) => chargesFromGrid(strategy) && about(amountOf(kWh), grid, 0.51) && share(inside, 'grid') > 0.6],
        [/The purple fades\./, () => power('with', 1) <= power('without', 1) * 0.9 + NEAR],
        [/The battery supplies (\d+)% of what you bought at the highest rate\./, (percent) => about(Number(percent), (add(dear, 'delivered') / add(dear, 'bought')) * 100, percent === '99' ? 1 : 0.51) && dear.filter(isIn).length > dear.length * 0.9],
        [/The battery supplies less than 1% of what you bought at the highest rate\./, () => add(dear, 'delivered') < add(dear, 'bought') * 0.01],
        [/The battery supplies (?:(\d+)|less than 1)% of what you bought (?:between .+? and .+?|at any time of day)\./, (percent) => {
          const [given, wanted] = ['delivered', 'bought'].map((field) => add(inside.filter(isIn), field));
          return (add(dear, 'delivered') < 1.001 || dear.length === 0) && (percent === undefined ? given < wanted * 0.01 : about(Number(percent), (given / wanted) * 100, percent === '99' ? 1 : 0.51));
        }],
        [/Some purple stays\./, () => power('with', 1) > 0],
        [/The battery is (empty|down to what is kept for blackouts) while ([\d,]+) kWh is still bought( at the highest rate)?, mostly (?:between .+? and .+?(?:, (?:and )?between .+? and .+?)*|at any time of day)(?:, .+?)?\./, (what, kWh, isAtHighest) => {
          if ((what === 'empty') !== (reserve === 0)) return false;
          const short = (isAtHighest ? dear : inside).filter(isShort).map((one) => ({ ...one, left: one.bought - one.delivered }));
          return (isAtHighest !== undefined || add(dear, 'bought') < 1.001) && about(amountOf(kWh), add(short, 'left'), 0.6) && share(short, 'left') > 0.49 && delivered > 0.99;
        }]
      ], note);
      if (id === 'fill') { // the hours between two times of charging are not outlined
        const cheap = new Map(); // rate and month -> whether it is the lowest
        const isCheap = ({ planLabel }) => {
          const now = rateAt(plan, planLabel);
          const key = `${now.rate} ${now.month}`;
          if (!cheap.has(key)) cheap.set(key, isLowest(plan, now));
          return cheap.get(key);
        };
        const charging = new Set(inside.filter((one) => one.grid > 0 && isCheap(one)).map(({ at, hour }) => `${at} ${hour}`));
        const outlined = every24.filter((hour) => Array.from({ length: view.length }, (_, i) => i).some((i) => has(i, hour)));
        for (const hour of outlined) assert.ok(Array.from({ length: view.length }, (_, i) => i).some((i) => has(i, hour) && charging.has(`${i + view.from} ${hour}`)), `${note}: ${where}, hour ${hour}`);
      }
      const split = where.search(/, (?:in every month shown|[A-Z])/);
      const [hoursText, monthsText] = [where.slice(0, split), where.slice(split + 2)];
      const columns = Array.from({ length: view.length }, (_, i) => i).filter((i) => Array.from({ length: 24 }, (_, hour) => hour).some((hour) => has(i, hour)));
      if (view.length < 13) assert.equal(monthsText === 'in every month shown', columns.length === view.length, `${note}: ${where}`);
      if (hoursText.startsWith('the hours of')) continue;
      const ranges = hoursText === 'the whole day' ? [() => true] : plain(hoursText).split(/ and |, /).map((range) => inHours(...range.split(' to ')));
      for (const i of columns) for (let hour = 0; hour < 24; hour++) assert.equal(has(i, hour), ranges.some((range) => range(hour)), `${note}: ${where}, month ${i}, hour ${hour}`);
    }
  }
}

// The bars of the weeks and the months: every cost and every word about them.
function checkCosts({ details, each, plan }, note) {
  const { picture, days } = details;
  const months = monthsOf(details);
  const { weeks, before, after } = weeksOf(details);
  const costOf = ({ start, length }) => {
    const [first, last] = [days.first + start, days.first + start + length];
    const inside = each.filter(({ day }) => day >= first && day < last);
    return { without: total(inside.map((one) => one.bought * one.rate - one.sent * plan.exportRate)), with: total(inside.map((one) => one.boughtWith * one.rate - one.sentWith * plan.exportRate)) };
  };
  for (const [bars, unit] of [[weeks, 'week'], [months, 'month']]) {
    const costs = bars.map(costOf);
    bars.forEach((bar, i) => {
      const { without, with: withIt } = costs[i];
      assert.ok(about(bar.without.cost, without, 1e-6) && about(bar.with.cost, withIt, 1e-6), `${note}: ${unit} ${i}`);
      const said = costWords(bar, '$');
      const value = (text) => amountOf(text) * (text.endsWith('credit') ? -1 : 1);
      assert.ok(about(value(said.now), withIt, 0.0051) && about(value(said.was), without, 0.0051) && about(amountOf(said.saved), Math.abs(without - withIt), 0.0101), note);
      assert.ok(about(value(said.was) - value(said.now), amountOf(said.saved) * (said.isMore ? -1 : 1), 1e-6), `${note}: the amounts add up`);
      const parts = barParts(without, withIt);
      assert.ok(about(total(parts.filter(({ look: one }) => one === 'saved' || one === 'added').map(({ from, to }) => from - to)), without - withIt, 1e-9), note);
    });
    const shown = costs.filter((_, i) => bars[i].isKnown);
    check(describeBars(bars, unit).text, [
      [/(Above the line, (?:the|a)|The|A) full bar(?: with green in it)? is what your power cost in a (?:week|month), less any solar credit\./, (start) => !start.startsWith('Above') === shown.every(({ without, with: withIt }) => Math.min(without, withIt) >= -0.0051)],
      [/Green is the part the battery saves you\./, () => shown.some(({ without, with: withIt }) => withIt < without)],
      [/(?:Above the line, the|The|A) full bar(?: with orange in it)? is what it would cost with the battery(?:, in a (?:week|month), less any solar credit)?\./, () => shown.some(({ without, with: withIt }) => withIt > without)],
      [/Orange is the part the battery adds\./, () => shown.some(({ without, with: withIt }) => withIt > without)],
      [/Below the line is credit, where your solar earned more than your power cost\./, () => shown.some(({ without, with: withIt }) => Math.min(without, withIt) < 0)]
    ], note);
  }
  const inPicture = each.filter(({ day }) => day >= picture.first && day < picture.first + picture.count);
  assert.ok(about(total(months.map(({ saved }) => saved)), total(inPicture.map((one) => (one.bought - one.boughtWith) * one.rate - (one.sent - one.sentWith) * plan.exportRate)), 1e-6), note);
  assert.equal(before + total(weeks.map(({ length }) => length)) + (after ? 1 : 0), picture.count, note);
  assert.equal(total(weekViews(weeks, months, viewsOf(months.length)).map(({ length }) => length)), weeks.length, note);
  const { most, least } = compareWeeks(weeks);
  for (const { saved, missing, length } of weeks) if (missing === 0 && length === 7) assert.ok(saved <= weeks[most].saved && saved >= weeks[least].saved, note);
}

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];

function checkWeek({ details: { days }, each, coverage, strategy, plan, efficiency, zone, step }, start, note) {
  const week = daysTogether(days, start);
  const story = weekStory(week);
  const first = days.first + start;
  const inside = each.filter(({ day }) => day >= first && day < first + week.length);
  if (story === null) return assert.ok(inside.length * step <= 60, note);
  const at = each.indexOf(inside[0]);
  const gained = inside.at(-1).held - (each[at - 1]?.held ?? 0);
  const [bought, boughtWith, sent, sentWith, solar, grid, delivered, own, ownSolar] = ['bought', 'boughtWith', 'sent', 'sentWith', 'solar', 'grid', 'delivered', 'own', 'ownSolar'].map((field) => add(inside, field));
  const saved = inside.reduce((sum, one) => sum + (one.bought - one.boughtWith) * one.rate - (one.sent - one.sentWith) * plan.exportRate, 0);
  const wanted = (timeZone(zone).fromLocal((first + week.length) * DAY)[0] - timeZone(zone).fromLocal(first * DAY)[0]) / step;
  const isWhole = inside.length >= wanted - (coverage.start > timeZone(zone).fromLocal(first * DAY)[0] || coverage.end < timeZone(zone).fromLocal((first + week.length) * DAY)[0] ? 120 / step : 0);
  const filled = new Set(inside.filter(({ fills }) => fills).map(({ day }) => day)).size;
  assert.equal(story.startsWith('Some readings are missing'), !isWhole, note);
  check(story, [
    [/Some readings are missing, so these are not the whole amounts\./, () => !isWhole],
    [/There was no spare solar to store\./, () => sent < 0.05 && grid < 0.05],
    [/The battery took in almost nothing\./, () => solar + grid < 0.05 + NEAR],
    [/What the battery gave back was worth less than what went into it( and the power it used to run itself)?\./, (runs) => saved < 0 && (runs !== undefined) === own > 0 && delivered < solar + grid + own + Math.max(-gained, 0) * efficiency + NEAR],
    [/The power it used to run itself cost more than it saved\./, () => own > 0 && saved < 0 && solar + grid < 0.05 + NEAR],
    [/The battery ends with more stored than at the start, to use later\./, () => gained > 0.049],
    [/The battery took ([\d,]+) kWh from the grid at the lowest rate, to use when power costs more\./, (kWh) => chargesFromGrid(strategy) && about(amountOf(kWh), grid, 0.51)],
    [/The battery supplies nearly everything the home would have bought\./, () => boughtWith < bought * 0.1501],
    [/Nearly all the spare solar goes into the battery\./, () => solar > sent * 0.8499 && about(solar + ownSolar, sent - sentWith, NEAR)],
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

function checkTypicalDay({ details, plan, each, strategy, step }, months, days, note) {
  const chosen = ({ month, weekday }) => (months === null || months.includes(month)) && (days === 'all' || WEEKDAYS.includes(weekday) === (days === 'weekdays'));
  const inside = each.filter(({ parts }) => chosen(parts));
  const hours = dayHours(details.typical, { months, days });
  if (inside.length === 0) return assert.ok(hours.home.every((value) => value === null), note);
  if (hours.home.some((value) => value === null)) return undefined; // the page says there is no data for those hours
  const size = Math.max(step, 30);
  const parts = Array.from({ length: 60 / size }, (_, i) => i);
  const slots = Array.from({ length: DAY / size }, () => []); // by half hour if the readings allow it, as gaps can be in one of them
  for (const one of inside) slots[Math.floor(one.parts.minuteOfDay / size)].push(one);
  const slotsOf = (hour) => parts.map((i) => slots[hour * parts.length + i]);
  const average = (field) => Array.from({ length: 24 }, (_, hour) => total(slotsOf(hour).map((list) => (add(list, field) / list.length) * (size / step))));
  const [supplied, solar, grid, own] = ['delivered', 'solar', 'grid', 'own'].map(average);
  if (hours.own) assert.ok(hours.own.every((value, hour) => about(value, own[hour], 1e-6)), `${note}: what it uses itself`);
  const hoursOf = (text) => {
    const ranges = [...text.matchAll(/between (.+?) and (.+?)(?=, |$)/g)].map(([, from, to]) => inHours(from, to));
    return every24.filter((hour) => ranges.some((isIn) => isIn(hour)));
  };
  const most = (list) => (text) => total(hoursOf(text).map((hour) => list[hour])) >= total(list) * 0.7 - 1e-3;
  check(dayStory(hours), [
    [/Most of the spare solar that is stored goes into the battery (between .+?)\./, most(solar)],
    [/Most of what it takes from the grid goes in (between .+?)\./, (text) => chargesFromGrid(strategy) && most(grid)(text) && hoursOf(text).every((hour) => grid[hour] > 0)],
    [/Most of what the battery supplies is used (between .+?)\./, most(supplied)],
    [/The battery charges, but gives almost nothing back on a day like this\./, () => total(supplied) < 0.101 && total(solar) + total(grid) > 0.099],
    [/The battery does almost nothing on a day like this(, apart from using power to run itself)?\./, (runs) => Math.max(...[supplied, solar, grid].map(total)) < 0.101 && (runs === undefined ? total(own) < 0.101 : total(own) > 0.099)]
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
    const rates = new Set(slotsOf(hour).flat().map((one) => one.rate));
    const only = rates.size === 1 ? [...rates][0] : null;
    check(hourStory({ supplied: hours.supplied[hour], stored: hours.stored[hour], charged: hours.charged[hour], own: hours.own[hour], rate: only, feedIn: plan.exportRate, currency: { id: 'dollar', symbol: '$' } }), [
      [/The battery avoids about (.+?) of bought power in this hour\./, (text) => about(amountOf(text) / (text.endsWith('c') ? 100 : 1), supplied[hour] * only, 0.0052)],
      [/The battery supplies power that would have been bought\./, () => supplied[hour] > 0.049],
      [/The battery charges from the grid\./, () => grid[hour] > 0.049],
      [/Solar that would earn (.+?)c a kWh is kept for later\./, (cents) => solar[hour] > 0.049 && about(Number(cents), plan.exportRate * 100, NEAR)],
      [/Solar that would earn nothing is kept for later\./, () => solar[hour] > 0.049 && plan.exportRate === 0],
      [/The battery makes little difference in this hour\./, () => supplied[hour] * (only ?? 1) < 0.051 && solar[hour] < 0.051 && grid[hour] < 0.051 && own[hour] < 0.051],
      [/The battery saves little or nothing in this hour, and uses power to run itself\./, () => supplied[hour] * (only ?? 1) < 0.051 && solar[hour] < 0.051 && grid[hour] < 0.051 && own[hour] > 0.049]
    ], `${note}, hour ${hour}`);
  }
}

function checkBill({ result, details, each, seasons, plan, step }, note) {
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
        return inside.length < (DAY / step) * 7 ? null : (add(inside, field) * (DAY / step)) / inside.length;
      };
      check(reason, [[/There is less spare solar to store then, so the battery has less to give back\./, () => ['sent', 'solar', 'delivered'].every((field) => compare(when, aDay(field)))]], note);
    }
  }
}

// ---- The verdict on one quote and on several

function inventQuotes({ pick, chance, between, whole }) {
  const [price, capacity] = [between(300, 15000), between(1, 20)];
  const isAlike = chance(0.3); // nearly equal quotes
  const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'];
  return names.slice(0, whole(2, 6)).map((name, i) => ({
    id: String(i + 1), name,
    price: isAlike ? Math.round(price) + pick([0, 0, 1, 40]) : pick([Math.round(between(200, 25000)), Math.round(between(100, 4000)), Math.round(between(100, 4000) * 100) / 100]),
    capacity: isAlike ? Math.round(capacity) + pick([0, 0, 0.1]) : pick([Math.round(between(1, 25)), 5, 10]),
    power: isAlike ? 5 : pick([3, 5, 7.4]), warrantyYears: isAlike ? 10 : pick([2, 10, 10, 10, 15, 30]), warrantyEnergy: chance(0.5) ? null : Math.round(between(0.3, chance(0.5) ? 15 : 60) * 10) * 100
  }));
}

const inText = (name) => `“${name}”`;
const namesIn = (text) => [...text.matchAll(/“(.+?)”/g)].map(([, name]) => name);

function checkVerdicts({ readings, coverage, plan: usual, zone, efficiency, ownUse, reserve }, random, note) {
  const plan = random.chance(0.2) ? { ...usual, exportRate: 1 } : usual; // so that a battery can add to the bills
  const wear = random.pick([0, 0.025, 0.15]);
  const resultOf = (quotes) => calculate({ readings, coverage, plan, zone, quotes, efficiency, ownUse, reserve, wear });
  let result = resultOf(inventQuotes(random));
  if (random.chance(0.6)) { // prices that are about what each saves, or as far from it, where the verdicts are mixed
    const [least, left] = [random.pick([0.9, 0.99, 1.001]), random.chance(0.5) ? random.pick([60, 150, -60, -150]) : null];
    result = resultOf(result.quotes.map(({ strategies, best, ...quote }) => {
      const worth = strategies[best].breakEvenPrice;
      if (worth === null || worth < 1) return quote;
      return { ...quote, price: Math.max(1, Math.round(left === null ? worth * random.between(least, 1.09) : worth - left + random.pick([0, 0, 1, 40]))) };
    }));
  }
  // What a battery takes off the bills in each year, from a run with what is left of its capacity. After 45 years only every
  // tenth is run, and those in between are on a line by the capacity.
  const schedule = createSchedule(plan, zone);
  const { monthIndex, daysOfData } = readCalendar(readings, findZone(zone));
  const { rate } = schedule.forReadings(readings);
  const inYear = (amountAt) => {
    const months = new Array(12).fill(0);
    rate.forEach((one, i) => { months[monthIndex[i]] += amountAt(i, one); });
    return annualTotal(months, daysOfData);
  };
  const costOf = (flows) => inYear((i, one) => flows.import[i] * one - flows.export[i] * plan.exportRate);
  const before = costOf(readings);
  const yearsOf = ({ capacity, power, best }) => {
    const [known, given] = [new Map(), new Map()];
    const left = (year) => (1 - wear) ** (year - 1);
    const run = (year) => {
      if (!known.has(year)) {
        const flows = runBattery(readings, schedule, { capacity: capacity * left(year), power }, best, { efficiency, ownUse, reserve });
        known.set(year, before - costOf(flows));
        given.set(year, inYear((i) => flows.delivered[i] + flows.ownStored[i]));
      }
      return known.get(year);
    };
    const yearly = (year) => {
      if (wear === 0) return run(1);
      const from = year - ((year - 45) % 10);
      if (year <= 45 || year === from) return run(year);
      return run(from) + ((run(from + 10) - run(from)) * (left(from) - left(year))) / (left(from) - left(from + 10));
    };
    yearly.given = (year) => { run(wear === 0 ? 1 : year); return given.get(wear === 0 ? 1 : year); }; // for up to 45 years
    return yearly;
  };
  const listOf = ({ savingsByYear, givenByYear }) => Object.assign((year) => savingsByYear[year - 1] ?? 0, { given: (year) => givenByYear[year - 1] });
  // When a warranty ends, after its years or once the battery has given out the energy that it covers.
  const endOf = ({ warrantyYears, warrantyEnergy }, yearly) => {
    for (let [year, sum] = [1, 0]; warrantyEnergy !== null && year <= warrantyYears; year++) {
      const given = yearly.given(year);
      if (sum + given >= warrantyEnergy) return year - 1 + (warrantyEnergy - sum) / given;
      sum += given;
    }
    return warrantyYears;
  };
  const savedBy = (yearly, years) => {
    let sum = 0;
    for (let year = 1; year <= Math.floor(years); year++) sum += yearly(year);
    return sum + (years % 1 === 0 ? 0 : yearly(Math.floor(years) + 1) * (years % 1));
  };
  const paidAfter = (yearly, price) => { // in years, or null for never
    if (wear === 0) return yearly(1) <= NEAR ? null : price / yearly(1);
    let sum = 0;
    for (let year = 1; year <= 400; year++) {
      const saved = yearly(year);
      if (saved > 0 && sum + saved >= price) return year - 1 + (price - sum) / saved;
      sum += saved;
    }
    return null;
  };
  const worth = (quote, yearly) => {
    const end = endOf(quote, yearly);
    const saved = savedBy(yearly, end);
    // Ways that save nothing are compared over all the quoted years, so that none looks better for ending its warranty sooner.
    const compared = saved > 0 ? saved : Math.min(saved, savedBy(yearly, quote.warrantyYears));
    return { yearly, end, compared, isEarly: end < quote.warrantyYears - 1e-6, annual: Math.abs(yearly(1)) < NEAR ? 0 : yearly(1), saved, paid: paidAfter(yearly, quote.price), gain: saved - quote.price, left: Math.floor(saved + NEAR) - Math.round(quote.price) };
  };
  const facts = new Map(result.quotes.map((quote) => {
    // With a perfect forecast, by the way of those that charge from the grid that saves the most over the warranty.
    const comparedOf = (figures) => worth(quote, listOf(figures)).compared;
    const smart = Object.values(quote.strategies).reduce((most, { forecast }) => (forecast && (most === null || comparedOf(forecast) > comparedOf(most)) ? forecast : most), null);
    const own = worth(quote, yearsOf(quote));
    const { savingsByYear } = quote.strategies[quote.best];
    for (let year = 1; year <= 28; year++) assert.ok(about(savingsByYear[year - 1], own.yearly(year), 1e-5), `${note}: ${quote.name} saves ${own.yearly(year)} in year ${year}, not ${savingsByYear[year - 1]}`);
    for (const way of result.strategies) {
      assert.ok(worth(quote, yearsOf({ ...quote, best: way })).compared <= own.compared + 1e-4, `${note}: ${way} saves more than ${quote.best}`);
    }
    return [quote.name, { quote, smart, ...own }];
  }));
  const all = [...facts.values()];
  const doubtful = rankQuotes(result)[0].verdict.doubtful;
  const isClose = ({ gain, quote }) => Math.abs(gain) <= 0.05 * quote.price;
  const clearlyPays = (one) => one.gain > 0 && !isClose(one);
  const saves = ({ annual }) => annual > 0;
  const fallsBack = ({ paid, gain, end }) => gain < 0 && paid !== null && paid <= end; // paid off, and then behind again
  const savesEver = ({ yearly, end }) => Array.from({ length: Math.ceil(end) }, (_, i) => yearly(i + 1)).some((saved) => saved > NEAR);
  // The same quote as if it saved what it does with a perfect forecast.
  const smarter = (one) => (one.smart === null ? one : { ...one, ...worth(one.quote, listOf(one.smart)) });
  const kindOf = (one) => (one.annual <= 0 ? 'none' : isClose(one) ? 'close' : one.gain > 0 ? 'pays' : 'short');
  const isLess = (a, b) => (a ?? Infinity) < (b ?? Infinity) - 1e-6;
  const hasRange = (one) => {
    if (one.smart === null) return false;
    const best = smarter(one);
    if (best.compared < one.compared - NEAR || isLess(one.paid, best.paid)) return false;
    return (kindOf(one) !== kindOf(best) && Math.round(best.annual) > Math.round(one.annual)) || best.annual - one.annual >= Math.max(10, Math.abs(one.annual) * 0.02);
  };
  const nearly = (a, b) => Math.abs(a - b) <= 1;
  const isMost = (one, list) => list.every((other) => one.gain >= other.gain - 0.01);
  const isTime = ({ paid }, text) => {
    if (/more than 25/.test(text)) return paid === null || paid > 24.99;
    return paid !== null && (/less than a year/.test(text) ? paid < 0.96 : about(Number(text.match(/[\d.]+/)[0]), paid, 0.071));
  };
  // The years are only named if the warranty lasts for them, and otherwise a length says about when it ends.
  const isTerm = ({ quote, isEarly }, years) => (years === undefined ? isEarly : !isEarly && quote.warrantyYears === Number(years));
  const LASTS = '(about [\\d.]+ years?|less than a year|just under [\\d.]+ years|[\\d.]+ years)';
  const isLength = ({ quote, end, isEarly }, text) => {
    const years = Number(text.match(/[\d.]+/)?.[0]);
    if (/^less/.test(text)) return isEarly && end < 1;
    if (/^just/.test(text)) return isEarly && years === quote.warrantyYears && end > years - 0.06;
    return /^about/.test(text) ? isEarly && about(years, end, 0.051) : !isEarly && years === quote.warrantyYears;
  };
  const isEnergy = ({ quote }, text) => about(Number(text) * 1000, quote.warrantyEnergy, 1e-6);
  const EARLY = `would end after ${LASTS}, when the battery has given out the (\\S+) MWh that the warranty covers\\.`;
  const isLeft = ({ left }, amount, way) => about(amountOf(amount), Math.abs(left), 0.01) && (way === 'short') === (left < 0);
  const would = doubtful ? 'would probably' : 'would';
  const TIME = '((?:about )?[\\d.]+ years?|less than a year|more than 25 years)';
  const pattern = (text) => new RegExp(text.replaceAll('WOULD', would).replaceAll('TIME', TIME));
  const said = (one) => [
    [pattern('When its(?: (\\S+)-year)? warranty ends, you WOULD be about (\\S+) short\\.'), (years, amount) => isTerm(one, years) && isLeft(one, amount, 'short')],
    [pattern('That is before its(?: (\\S+)-year)? warranty ends, leaving you about (\\S+) ahead\\.'), (years, amount) => isTerm(one, years) && one.paid < one.end && isLeft(one, amount, 'ahead')],
    [pattern('It WOULD roughly break even over its(?: (\\S+)-year)? warranty\\.'), (years) => isTerm(one, years) && isClose(one)],
    [new RegExp(`Its warranty ${EARLY}`), (length, energy) => one.isEarly && isLength(one, length) && isEnergy(one, energy)],
    [pattern('It would take TIME\\.'), (time) => isTime(one, time) && one.paid > one.end],
    [/As it wears it saves less, and its savings would never add up to its price\./, () => wear > 0 && one.paid === null && one.annual > 0 && one.yearly(400) < one.annual],
    [pattern('Its savings would reach its price in TIME, but it would add to your bills later on as it wears\\.'), (time) => isTime(one, time) && one.paid <= one.end && one.gain < 0 && one.yearly(Math.ceil(one.end)) < 0],
    // Why nothing is saved.
    [/(?:Your plan has one rate|Your rates change with the season but not within a day), and your home sends no spare solar to the grid\. That leaves nothing for a battery to save\./, () => result.strategies.length === 1 && result.baseline.energy.export === 0 && all.every(({ annual }) => annual <= 0)],
    [/You are paid as much for spare solar as you pay for power, so storing it does not help\./, () => plan.exportRate >= Math.max(plan.baseRate, ...plan.periods.map(({ rate }) => rate)) && result.baseline.energy.export > 0],
    [/What the battery gives back is worth no more than what goes into it( and the power it uses to run itself)?\./, (runs) => one.annual <= 0 && (runs !== undefined) === ownUse > 0],
    // How it is run.
    [/That is the same whichever way (it is|they are) run(, unless it is run by a forecast of your use and solar)?\./, (who, unless) => (who === 'it is' ? [one] : all).every(({ quote }) => Object.values(quote.strategies).every(({ annualSavings }) => annualSavings <= 0))
      && (unless !== undefined) === (who === 'it is' ? [one] : all).some(({ smart }) => smart?.annualSavings > 0)],
    [/This is with (?:the battery|“\w+”) (set to .+?)\./, (how) => { const [way] = Object.entries(WAYS).find(([, words]) => words.how === how); return way === one.quote.best; }],
    [/Ask the installer whether (?:this battery|“\w+”) and your plan allow charging from the grid\./, () => chargesFromGrid(one.quote.best)]
  ];
  const headlines = (one) => [
    [pattern('This battery WOULD pay for itself in TIME\\.'), (time) => clearlyPays(one) && isTime(one, time)], [/Too close to call\./, () => isClose(one)],
    [pattern('This battery WOULD not pay for itself before its warranty ends\\.'), () => one.gain < 0 && !isClose(one) && !fallsBack(one)],
    [pattern('This battery WOULD not leave you ahead when its warranty ends\\.'), () => one.gain < 0 && !isClose(one) && fallsBack(one)],
    [pattern('This battery WOULD not lower your bills\\.'), () => !savesEver(one)], [pattern('This battery WOULD not lower your bills in the first year\\.'), () => !saves(one) && savesEver(one)]
  ];

  // What a perfect forecast would do. `list` has the quotes that are spoken of.
  const KIND = { pays: `WOULD${doubtful ? '' : ' clearly'} pay for itself before its warranty ends`, close: 'would be too close to call', short: 'WOULD lower your bills, but not by enough to pay for itself before its warranty ends' };
  const MANY = { pays: `WOULD${doubtful ? '' : ' clearly'} pay for themselves before their warranties end`, close: 'would be too close to call', short: 'WOULD lower your bills, but not by enough to pay for themselves before their warranties end' };
  const then = (words) => words.replace(/WOULD|would/, (one) => (one === 'WOULD' ? would.replace('would', 'would then') : 'would then'));
  const others = (one, list) => list.filter((other) => other !== one && hasRange(other));
  const isSame = (a, b) => a.length === b.length && a.every((one) => b.includes(one));
  // The quotes put first, as { names, why }, from quotes in ranked order.
  const putFirst = (list) => {
    const pool = list.some(clearlyPays) ? list.filter(clearlyPays) : list.filter(saves);
    if (pool.length === 0) return { names: [], why: null };
    const top = pool.find((one) => pool.every((other) => one.gain >= other.gain));
    const level = pool.filter((one) => nearly(one.left, top.left));
    const name = (some) => some.map(({ quote }) => quote.name);
    if (clearlyPays(top)) return { names: name(level), why: list.some((one) => isClose(one) && (one.gain > top.gain || one.left >= top.left - 1)) ? 'clear' : level.length > 1 ? 'joint' : 'ahead' };
    const isClosest = list.every((one) => one.gain <= top.gain && (saves(one) || !nearly(one.left, top.left)));
    return { names: name(isClosest ? level : [top]), why: isClosest ? 'closest' : 'saver' };
  };
  const NAMES = '((?:“\\w+”(?:, | and )?)+)';
  const checkForecast = (text, one, list, first = null) => {
    const best = smarter(one);
    const it = '(?:[Ii]t|[Tt]his battery|“\\w+”)';
    const isPaid = (time, isLate = false) => isTime(isLate ? one : best, time);
    const years = (soon, late) => (/^[\d.]+$/.test(soon) ? `${soon} years` : soon) && isPaid(/^[\d.]+$/.test(soon) ? `${soon} years` : soon) && isPaid(late, true);
    const PAYS = `(?:, and pay for itself in (?:TIME at best|([\\d.]+|less than a year) to TIME))?`;
    const paysRight = (only, soon, late) => (only !== undefined ? one.paid === null && isPaid(only) : soon !== undefined ? years(soon, late) : best.paid === null || one.paid === null || Math.abs(best.paid - one.paid) < 0.11 || best.paid > 24.9 || one.paid < 0.96);
    check(text, [
      ...Object.entries(KIND).map(([kind, words]) => [pattern(`With a perfect forecast, ${it} ${words}\\.`), () => kindOf(best) === kind && kindOf(one) !== kind]),
      [pattern(`${it} WOULD save (\\S+) to (\\S+) in the first year${PAYS}\\.`), (low, high, ...paid) => about(amountOf(low), one.annual, 0.51) && about(amountOf(high), best.annual, 0.51) && one.annual > -0.51 && paysRight(...paid)],
      [pattern(`${it} WOULD do anything from adding (\\S+) to your bills to saving (\\S+) in the first year${PAYS}\\.`), (low, high, ...paid) => about(-amountOf(low), one.annual, 0.51) && about(amountOf(high), best.annual, 0.51) && best.annual > 0 && paysRight(...paid)],
      [pattern(`${it} WOULD add (\\S+) to (\\S+) to your bills in the first year\\.`), (high, low) => about(-amountOf(low), one.annual, 0.51) && about(-amountOf(high), best.annual, 0.51) && best.annual < 0.51],
      [/The better figures? (?:is|are) about the most that grid charging could save with a perfect forecast of your use and solar, if stored power is (kept for the highest rate|used at every rate above the lowest)\./, (use) => best.annual > one.annual
        && one.quote.strategies[use.startsWith('kept') ? 'grid' : 'grid-above-lowest'].forecast === one.smart],
      [new RegExp(`With the better figures, the warranty ${EARLY}`), (length, energy) => best.isEarly && isLength(best, length) && isEnergy(best, energy) && !about(best.end, one.end, 0.0001)],
      [new RegExp(`With the better figures, the warranty would last its ${LASTS}\\.`), (length) => !best.isEarly && one.isEarly && isLength(best, length)],
      [/The better figures? needs? grid charging and a perfect forecast\./, () => best.annual > one.annual],
      [/((?:“\w+”(?:, | and )?)+) could (?:also )?save more, with grid charging and a perfect forecast\. (?:Its card says|Their cards say) how much\./, (names) => {
        return isSame(namesIn(names).map((name) => facts.get(name)), others(one, list));
      }],
      // The other quotes with another verdict, all of those with the same one together.
      ...Object.keys(KIND).flatMap((kind) => [KIND, MANY].map((words) => [pattern(`${NAMES} ${then(words[kind])}\\.`), (names) => {
        const changed = others(one, list).filter((other) => kindOf(smarter(other)) === kind && kindOf(other) !== kind);
        return isSame(namesIn(names), changed.map(({ quote }) => quote.name)) && (kind === 'close' || (words === MANY) === changed.length > 1);
      }])),
      ...Object.entries({
        ahead: 'come out furthest ahead', joint: 'come out furthest ahead, with almost nothing between them',
        clear: 'be the furthest ahead that clearly (?:pays for itself|pay for themselves)', closest: 'come closest to clearly paying for (?:itself|themselves)', saver: 'be the closest that lowers your bills'
      }).map(([why, words]) => [pattern(`With a perfect forecast for each quote, ${NAMES} would ${words}\\.`), (names) => first !== null && first.why === why && isSame(namesIn(names), first.names)])
    ], note);
    assert.equal(/The better figure/.test(text), hasRange(one), note);
    assert.equal(/for each quote/.test(text), first !== null, note);
    for (const other of others(one, list)) {
      const isOther = kindOf(smarter(other)) !== kindOf(other) && Math.round(other.smart.annualSavings) > Math.round(other.annual) && hasRange(other);
      assert.equal((text.match(/“[^.]* would then [^.]*\./g) ?? []).some((sentence) => namesIn(sentence).includes(other.quote.name)), isOther, note);
    }
  };

  // Each on its own, at its price and at another.
  const answer = { result, currency: 'dollar' };
  for (const { quote } of all) {
    const [own, tried] = [null, random.pick([1, 700, 5000, 40000])].map((price) => answerAt(answer, { plan, wear, ownUse }, price, quote));
    const one = facts.get(quote.name);
    check(own.words.headline, headlines(one), note);
    check(own.words.lead, said(one), note);
    assert.equal(/that the warranty covers/.test(own.words.lead), one.isEarly && one.annual > 0, note);
    checkForecast(own.words.forecast?.texts.join(' ') ?? '', one, [one]);
    assert.equal(/set to|whichever/.test(own.words.lead), result.strategies.length > 1, note);
    const { price } = tried.quotes[0];
    const other = { ...one, ...worth({ ...quote, price }, one.yearly), quote: { ...quote, price } };
    const [, at, rest] = tried.words.headline.match(/^At (\S+), (.+)$/);
    assert.equal(amountOf(at), price, note);
    check(rest.replace(/^./, (first) => first.toUpperCase()).replace('It is too', 'Too'), headlines(other), note);
    check(tried.words.lead, said(other), note);
    checkForecast(tried.words.forecast?.texts.join(' ') ?? '', other, [other]);

    // Beside the chart of its savings.
    const lasts = Array.from({ length: Math.ceil(one.end) }, (_, i) => one.yearly(i + 1));
    const isSaid = (amount, way, value) => about(amountOf(amount), Math.abs(value), 0.51) && (way === 'in' ? value > -0.51 : value < 0);
    check(savingsNote(quote, '$'), [
      [/(\S+) (in|added to your bills in) the first year\./, (amount, way) => isSaid(amount, way, one.annual) && lasts.length === 1],
      [/(\S+) (in|added to your bills in) the first year, and the same in every other year\./, (amount, way) => isSaid(amount, way, one.annual) && lasts.every((saved) => about(saved, one.annual, NEAR))],
      [/(\S+) (in|added to your bills in) the first year, and about the same in every year of the warranty\./, (amount, way) => isSaid(amount, way, one.annual) && lasts.every((saved) => about(saved, one.annual, Math.max(1, Math.abs(one.annual) * 0.01) + 0.01))],
      [/(\S+) (in|added to your bills in) the first year and (\S+) (in|added to your bills in) year (\d+), as the battery wears\./, (first, way, last, then, year) => isSaid(first, way, one.annual) && Number(year) === lasts.length && isSaid(last, then, lasts.at(-1)) && wear > 0]
    ], note);
    check(savingsLabel(describeSavings(quote, '$'), quote.strategies[quote.best].payback, '$'), [
      [/What the battery saves, added up year by year\./, () => true],
      [pattern('They reach the price of (\\S+) after TIME\\.'), (amount, time) => about(amountOf(amount), quote.price, 0.51) && isTime(one, time)],
      [pattern('They would take TIME to reach the price of (\\S+)\\.'), (time) => isTime(one, time) && one.paid > one.end],
      [/They never reach the price of (\S+)\./, () => one.paid === null],
      [new RegExp(`When the warranty ends after ${LASTS}, you are (\\S+) (ahead|short)\\.`), (length, amount, way) => isLength(one, length) && isLeft(one, amount, way)]
    ], note);

    // Below the ways to run it.
    const ways = result.strategies.filter(chargesFromGrid);
    const ranged = ways.filter((way) => forecastRange(quote, way) !== null);
    // Above them, where "without a forecast" is for a table in which something saves more with one.
    const { text } = describeBest(quote, result.strategies);
    const shownWith = (way) => {
      const { annual, compared } = worth(quote, listOf(ranged.includes(way) ? quote.strategies[way].forecast : quote.strategies[way]));
      return text.startsWith('None') ? annual : compared;
    };
    const isAnyEarly = result.strategies.some((way) => worth(quote, listOf(quote.strategies[way])).isEarly);
    if (!text.startsWith('None')) assert.equal(plain(text).includes(`costs you the least over ${quote.warrantyYears} years`) && /as if the warranty had no energy limit/.test(text), one.saved <= 0 && isAnyEarly, `${note}: ${text}`);
    if (!text.startsWith('None')) assert.equal(/saves the most over the warranty/.test(text), one.saved > 0, `${note}: ${text}`);
    if (text.startsWith('None')) assert.ok(result.strategies.every((way) => quote.strategies[way].annualSavings <= 0) && text.includes('without') === ranged.some((way) => shownWith(way) > 0), note);
    else assert.equal(text.includes('without'), ranged.some((way) => Math.round(shownWith(way)) > Math.round(shownWith(quote.best))), `${note}: ${text}`);
    const says = ways.length > 0 ? waysNote(ways, ranged) : '';
    const isAlike = (way) => {
      const { annualSavings: rule, forecast: better } = quote.strategies[way];
      return !better || Math.round(better.annualSavings) === Math.round(rule) || better.annualSavings - rule < Math.max(10, Math.abs(rule) * 0.02);
    };
    if (ways.length > 0) assert.match(says, /A smarter schedule could save more/, note);
    if (/would save about the same/.test(says)) {
      const named = Object.keys(WAYS).filter((way) => says.includes(`For “${WAYS[way].name}” a forecast`));
      assert.ok((named.length > 0 ? named : ways).every(isAlike), `${note}: ${says}`);
    }
    for (const way of ranged) assert.ok(quote.strategies[way].forecast.annualSavings > quote.strategies[way].annualSavings, note);

    // Its card.
    checkForecast(cardForecast(rankQuotes(result).find(({ id }) => id === quote.id), '$') ?? '', one, [one]);
    const card = describeCard(quote, '$');
    if (card.time === 'Never') assert.ok(one.paid === null && card.toDo === 'pays for itself', note);
    else assert.ok(isTime(one, plain(card.time).toLowerCase()), `${note}: ${card.time} for ${one.paid}`);
    check(`${card.left} ${card.after}. ${card.about}`, [
      [new RegExp(`(\\S+) (ahead|short) after ${LASTS}\\.`), (amount, way, length) => isLength(one, length) && isLeft(one, amount, way)],
      [/(\S+) kWh, (\S+) kW\./, (size, power) => Number(size) === quote.capacity && Number(power) === quote.power],
      [/(\S+), (saving|adding|changing) (.+?) in the first year\./, (price, way, amount) => about(amountOf(price), quote.price, 0.51)
        && (way === 'changing' ? Math.abs(one.annual) < 1 : about(amountOf(amount), Math.abs(one.annual), 0.51) && (way === 'saving') === (one.annual > 0))]
    ], note);
  }

  // How much each is used.
  const { about: aboutCycles, rows } = describeCycles(result, ownUse);
  assert.equal(/and to run itself/.test(aboutCycles), ownUse > 0, note);
  for (const [name, cycles, energy, limit] of rows) {
    const one = facts.get(name);
    const given = one.yearly.given(1);
    const count_ = one.quote.capacity * efficiency;
    assert.ok(cycles === 'Less than 1' ? given > 0 && given < count_ : about(amountOf(cycles), given / count_, 0.51), `${note}: ${cycles}`);
    const whole = Math.floor(one.end);
    const all_ = total(Array.from({ length: whole }, (_, i) => one.yearly.given(i + 1))) + (one.end > whole ? (one.end - whole) * one.yearly.given(whole + 1) : 0);
    const isMwh = energy.endsWith('MWh');
    assert.ok(about(amountOf(energy) * (isMwh ? 1000 : 1), all_, isMwh ? (all_ < 10000 ? 5.1 : 51) : 0.51), `${note}: ${energy} for ${all_}`);
    assert.equal(limit === undefined, all.every(({ quote }) => quote.warrantyEnergy === null), note);
    if (limit === undefined) continue;
    if (one.quote.warrantyEnergy === null) { assert.equal(limit, 'None entered', note); continue; }
    const [, size, word, length] = plain(limit).match(/^(\S+) MWh, (reached after|not reached within) (.+)$/);
    assert.ok(isEnergy(one, size) && (word === 'reached after') === one.isEarly && isLength(one, length), `${note}: ${limit}`);
  }

  // Together.
  const quotes = rankQuotes(result);
  const { headline, lead, forecast, featured, mark, marked } = describeAnswer(quotes, result, { plan, wear, ownUse }, 'dollar');
  const first = facts.get(featured.name);
  const inOrder = quotes.map(({ name }) => facts.get(name));
  const now = marked.length > 0 ? marked.map(({ name }) => name) : [featured.name];
  const withIt = putFirst(inOrder.map((one) => (one.smart !== null && smarter(one).compared > one.compared + NEAR ? smarter(one) : one)));
  const otherFirst = !all.some(hasRange) || withIt.names.length === 0 || isSame(withIt.names, now) ? null : withIt;
  checkForecast(forecast?.texts.join(' ') ?? '', first, all, otherFirst);
  assert.equal(forecast === null, !all.some(hasRange), note);
  const count = ['', '', 'two', 'three', 'four', 'five', 'six'][all.length];
  const none = all.length === 2 ? 'Neither of your two quotes' : `None of your ${count} quotes`;
  const areLevel = (text, list) => { const some = namesIn(text).map((name) => facts.get(name)); return some.includes(first) && some.every((one) => list.includes(one) && nearly(one.left, first.left)) && list.every((one) => some.includes(one) || !nearly(one.left, first.left)); };
  // The quotes that save and would be ahead of the first one when their own, shorter warranties end.
  const outlasted = !saves(first) ? [] : all.filter((one) => {
    const years = one.end;
    return saves(one) && one.gain <= first.gain && one !== first && years < first.end && one.gain - (savedBy(first.yearly, years) - first.quote.price) > 1;
  });
  const closest = [/((?:“\w+”(?:, | and )?)+) comes? closest\./, (names) => isMost(first, all) && areLevel(names, all)];
  const closestSaver = [/“(\w+)” is the closest that lowers your bills( in the first year)?\./, (name, early) => (early !== undefined) === all.some((one) => !saves(one) && savesEver(one)) && name === featured.name && isMost(first, all.filter(saves)) && all.some((one) => !saves(one) && one.gain >= first.gain - 1.01)];
  const payText = [pattern('“(\\w+)” WOULD pay for itself in TIME, before its(?: (\\S+)-year)? warranty ends\\.'), (name, time, years) => name === featured.name && clearlyPays(first) && isTime(first, time) && isTerm(first, years)];
  check(headline, [
    [/Of your (\w+) quotes, “(\w+)” comes out furthest ahead\./, (many, name) => many === count && name === featured.name && all.every((one) => one === first || (first.gain > one.gain && !nearly(first.left, one.left)))],
    [/((?:“\w+”(?:, | and )?)+) come out furthest ahead, with almost nothing between them\./, (names) => isMost(first, all) && areLevel(names, all.filter(clearlyPays)) && namesIn(names).length > 1 && all.every((one) => clearlyPays(one) || one.left < first.left - 1)],
    payText,
    [new RegExp(`${none} clearly pays for itself\\.`), () => !all.some(clearlyPays) && all.some(isClose)], closest, closestSaver,
    [pattern(`${none} WOULD lower your bills\\.`), () => !all.some(savesEver)], [pattern(`${none} WOULD lower your bills in the first year\\.`), () => !all.some(saves) && all.some(savesEver)],
    [pattern(`${none} WOULD pay for itself before its warranty ends\\.`), () => all.every((one) => one.gain < 0 && !isClose(one) && !fallsBack(one))],
    [pattern(`${none} WOULD leave you ahead when its warranty ends\\.`), () => all.every((one) => one.gain < 0 && !isClose(one)) && all.some(fallsBack)]
  ], note);
  const it = `(?:It|${inText(featured.name)})`;
  check(lead, [
    [pattern(`${it} WOULD pay for itself in TIME, before its(?: (\\S+)-year)? warranty ends, leaving you about (\\S+) ahead\\.`), (time, years, amount) => clearlyPays(first) && isTime(first, time) && isTerm(first, years) && isLeft(first, amount, 'ahead')],
    [/((?:“\w+”(?:, | and )?)+) comes? out (further|at least about as far) ahead in dollars, but (?:it is|they are) too close to call\./, (names, how) => {
      const above = namesIn(names).map((name) => facts.get(name));
      return above.every((one) => isClose(one) && one.left >= first.left - 1 && (how !== 'further' || one.left > first.left + 1)) && all.every((one) => above.includes(one) || one.gain <= first.gain + 0.01);
    }],
    [pattern(`${it} WOULD roughly break even over its(?: (\\S+)-year)? warranty\\.`), (years) => isClose(first) && isTerm(first, years)],
    [new RegExp(`The warranty of “(\\w+)” ${EARLY}`), (name, length, energy) => name === featured.name && first.isEarly && isLength(first, length) && isEnergy(first, energy)],
    closest, closestSaver,
    [pattern('((?:“\\w+”(?:, | and )?)+) WOULD be further short in dollars, but (?:it is|they are) too close to call\\.'), (names) => namesIn(names).every((name) => isClose(facts.get(name)) && facts.get(name).left < first.left - 1)],
    [/More years of savings are counted for “(\w+)”, because its warranty (is longer|would last longer)\. When (?:the (?:(\S+)-year )?warranty of “(\w+)” ends, “(\w+)”|the warranties of (.+) end, each) would leave you better off than “(\w+)”\./, (name, how, years, one, same, names, than) => {
      const listed = namesIn(names ?? `“${one}”`).map((some) => facts.get(some));
      return name === featured.name && than === name && one === same && (how === 'is longer') === ![first, ...listed].some(({ isEarly }) => isEarly) && (names === undefined ? isTerm(listed[0], years) : listed.length > 1)
        && listed.length === outlasted.length && listed.every((some) => outlasted.includes(some) && some.annual > 0);
    }],
    [pattern(`${it} WOULD be (\\S+) short after ${LASTS}\\.`), (amount, length) => isLeft(first, amount, 'short') && isLength(first, length)],
    ...said(first)
  ], note);
  assert.equal(/that the warranty covers/.test(lead), first.isEarly && saves(first), note);
  assert.equal(lead.includes('More years of savings are counted'), outlasted.length > 0, `${note}: ${headline} ${lead}`);
  // The headline, the mark on the cards and their order agree: whatever is above has another verdict that is named.
  for (const one of all) if (one.gain > first.gain + 0.01 && first.annual > 0) assert.ok(clearlyPays(first) ? isClose(one) && lead.includes(`“${one.quote.name}”`) : !saves(one), note);
  if (clearlyPays(first)) assert.ok(marked.every(({ name }) => clearlyPays(facts.get(name))), note);
  assert.ok(marked.every(({ name }) => nearly(facts.get(name).left, first.left)) && (marked.includes(featured) || mark === null), note);
  assert.equal(mark === null, !all.some(saves), note);

  // On one chart, and one size against the next.
  const lines = describeQuoteLines(result.quotes, '$');
  assert.equal(lines.shared !== null, new Set(all.map(({ end }) => end)).size === 1, note);
  for (const { name, words, left, paid } of lines.lines) {
    const one = facts.get(name);
    check(`${words}.`, [
      [pattern('Pays for itself in TIME\\.'), (time) => isTime(one, time) && one.paid <= one.end + 0.01], [pattern('Would take TIME\\.'), (time) => isTime(one, time) && one.paid > one.end - 0.01],
      [/Never pays for itself\./, () => one.paid === null]
    ], note);
    assert.equal(paid !== null, one.paid !== null && one.paid <= lines.years, note); // every crossing that is drawn has its circle
    assert.ok(about(left(one.end), one.gain, 0.01) && (paid === null || about(left(paid), 0, 0.01)), note);
  }
  const bigger = describeBigger(quotes, '$');
  assert.equal(bigger === null, new Set(all.map(({ quote }) => quote.capacity)).size === 1, note);
  for (const { title, text, costs, adds, addsLabel, isBills, notes } of bigger?.steps ?? []) {
    const [from, to] = namesIn(text).map((name) => facts.get(name));
    assert.ok(from.quote.capacity < to.quote.capacity && all.every(({ quote: { capacity } }) => capacity <= from.quote.capacity || capacity >= to.quote.capacity), note);
    assert.equal(plain(title), `From ${from.quote.capacity} to ${to.quote.capacity} kWh`, note);
    assert.ok(about(costs, to.quote.price - from.quote.price, 1.01), note);
    assert.equal(isBills, [from, to].some(({ annual, saved }) => annual < 0 || saved < 0), note); // nothing that costs money is called a saving
    assert.ok(about(isBills ? -adds : adds, to.gain + to.quote.price - from.gain - from.quote.price, 1.01), note);
    const isEarly = from.isEarly || to.isEarly;
    const isSame = !isEarly && from.quote.warrantyYears === to.quote.warrantyYears;
    assert.equal(plain(addsLabel), `${isBills ? 'Bills' : 'Saves'} over ${isSame ? `${to.quote.warrantyYears} years` : 'its own warranty'}`, note);
    const [price, year] = [to.quote.price - from.quote.price, to.annual - from.annual];
    const up = (amount, change) => change > 0 && about(amountOf(amount), change, 1.01);
    const none_ = (change) => Math.abs(change) < 1.01;
    assert.equal(/savings/.test(text), !isBills, note);
    check(text.replace(/^Going from “\w+” to “\w+” /, ''), [
      [/adds (\S+) to the price and takes about (\S+) off the first year’s bills\./, (x, y) => up(x, price) && up(y, year)], [/adds (\S+) to the price and about (\S+) to the first year’s bills\./, (x, y) => up(x, price) && up(y, -year)],
      [/takes (\S+) off the price and about (\S+) off the first year’s bills\./, (x, y) => up(x, -price) && up(y, year)], [/takes (\S+) off the price and adds about (\S+) to the first year’s bills\./, (x, y) => up(x, -price) && up(y, -year)],
      [/leaves the price the same and takes about (\S+) off the first year’s bills\./, (y) => none_(price) && up(y, year)], [/leaves the price the same and adds about (\S+) to the first year’s bills\./, (y) => none_(price) && up(y, -year)],
      [/adds (\S+) to the price and leaves the first year’s bills the same\./, (x) => up(x, price) && none_(year)], [/takes (\S+) off the price and leaves the first year’s bills the same\./, (x) => up(x, -price) && none_(year)],
      [/changes neither the price nor the first year’s bills\./, () => none_(price) && none_(year)],
      [/adds (\S+) to the price and about (\S+) to the first year’s savings\./, (x, y) => up(x, price) && up(y, year)], [/adds (\S+) to the price and nothing to the first year’s savings\./, (x) => up(x, price) && none_(year)],
      [/adds (\S+) to the price and takes about (\S+) off the first year’s savings\./, (x, y) => up(x, price) && up(y, -year)], [/takes (\S+) off the price and adds about (\S+) to the first year’s savings\./, (x, y) => up(x, -price) && up(y, year)],
      [/takes (\S+) off the price and leaves the first year’s savings the same\./, (x) => up(x, -price) && none_(year)], [/takes (\S+) off the price and about (\S+) off the first year’s savings\./, (x, y) => up(x, -price) && up(y, -year)],
      [/leaves the price the same and adds about (\S+) to the first year’s savings\./, (y) => none_(price) && up(y, year)], [/changes neither the price nor the first year’s savings\./, () => none_(price) && none_(year)],
      [/leaves the price the same and takes about (\S+) off the first year’s savings\./, (y) => none_(price) && up(y, -year)]
    ], note);
    check(notes.join(' '), [
      [/When (the (\S+)-year|each) warranty ends, that leaves you (.+?) off (?:than|as) with “(\w+)”\./, (which, years, how, name) => {
        const change = to.left - from.left;
        return name === from.quote.name && (which === 'each') === !isSame && (which === 'each' || isTerm(to, years))
          && (how === 'as well' ? change === 0 : how.endsWith('better') === (change > 0) && amountOf(how) === Math.abs(change));
      }],
      [/Its power limit is also (higher|lower): (\S+) kW, not (\S+) kW\./, (way, now, was) => Number(now) === to.quote.power && Number(was) === from.quote.power && (way === 'higher') === (to.quote.power > from.quote.power)],
      [/Its warranty is also (longer|shorter): (\S+) years, not (\S+) years\./, (way, now, was) => isTerm(to, now) && isTerm(from, was) && !isEarly && (way === 'longer') === (Number(now) > Number(was))],
      [new RegExp(`Its warranty would also last (longer|less time): ${LASTS}, not ${LASTS}\\.`), (way, now, was) => isEarly && isLength(to, now) && isLength(from, was) && (way === 'longer') === (to.end > from.end)]
    ], note);
    assert.ok(isEarly || notes.length === 1 + (from.quote.power !== to.quote.power) + !isSame, note);
  }
}

// A month is marked in the table unless all its hours have readings, but for up to two where the file starts or ends.
function checkMonthTable({ details, readings, zone, coverage, step }, note) {
  const { toLocal, fromLocal } = timeZone(zone);
  const counts = new Map();
  for (const start of readings.start) { const { year, month } = labelParts(toLocal(start)); const key = `${MONTHS[month - 1]} ${year}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
  for (const [name] of monthRows(monthsOf(details))) {
    const [, key, , mark] = name.match(/^(\w+ \d+)( \((.+)\))?$/);
    const [word, year] = key.split(' ');
    const month = MONTHS.indexOf(word) + 1;
    const [from, to] = [fromLocal(toLabel(Number(year), month, 1))[0], fromLocal(toLabel(Number(year), month + 1, 1))[0]];
    const [inPeriod, whole] = [(Math.min(to, coverage.end) - Math.max(from, coverage.start)) / step, (to - from) / step];
    assert.equal(mark, counts.get(key) < inPeriod ? 'part missing' : inPeriod < whole - 120 / step ? 'part' : undefined, `${note}: ${name}`);
  }
}

test('what is said beside the charts is true of any home', () => {
  for (let seed = FIRST; seed < FIRST + HOMES; seed++) {
    const home = look(inventHome(seed));
    const { details: { days }, seasons } = home;
    const note = `home ${seed}`;
    checkChanges(home, note);
    checkCosts(home, note);
    checkBill(home, note);
    if (home.result && rankQuotes(home.result)[0].verdict.kind !== 'cannot-say') for (let set = 1; set <= SETS; set++) checkVerdicts(home, randomFrom(seed * 7919 + set), `${note}, quotes ${set}`);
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

// ---- The period that an answer uses

const yearsBefore = (date, years) => { // on the same date, or on 1 March for 29 February
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year - years, month - 1, day)).toISOString().slice(0, 10);
};
const nextDay = (date, days = 1) => new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);
const inWords = (date) => { const [year, month, day] = date.split('-').map(Number); return [day, MONTHS[month - 1], year]; };

test('what is said of the readings used is true of any file', () => {
  let [steps, steady, cuts] = [0, 0, 0];
  for (let seed = FIRST; seed < FIRST + HOMES; seed++) {
    const { between, whole, chance } = randomFrom(seed * 104729);
    // Two flows with a season, and a step in each at some day, or none. Some days are missing.
    const days = dates(`202${whole(0, 2)}${String(whole(1, 12)).padStart(2, '0')}${String(whole(1, 28)).padStart(2, '0')}`, whole(200, 1300));
    const season = (day) => Math.cos(((Number(day.slice(4, 6)) - 7) / 6) * Math.PI);
    const flowOf = (sign) => {
      const [middle, swing, step, at] = [between(0, 30), between(0, 0.8), chance(0.5) ? between(0.5, 1.7) : 1, days[Math.max(days.length - whole(200, 500), 0)]];
      return new Map(days.map((day) => [day, ((middle * (1 + sign * swing * season(day)) * (day >= at ? step : 1) * between(0.9, 1.1)) / 48).toFixed(3)]));
    };
    const [bought, sent] = [flowOf(1), flowOf(-1)];
    const lost = chance(0.5) ? whole(1, days.length - 30) : days.length;
    const kept = days.filter((_, i) => i < lost || i > lost + 12);
    // Each day of a flow is measured, estimated or has no quality; in some files all have the same.
    const { whole: pick } = randomFrom(seed * 7919);
    const letters = [['A'], [''], ['A', 'E'], ['A', ''], ['', 'E'], ['A', 'A', 'E', '']][seed % 6];
    const [qualityBought, qualitySent] = [0, 1].map(() => new Map(kept.map((day) => [day, letters[pick(0, letters.length - 1)]])));
    const data = parse(...[['E1', bought, qualityBought], ['B1', sent, qualitySent]].flatMap(([suffix, flow, quality]) =>
      [channelLine(suffix), ...kept.map((day) => dayLine(day, [], { fill: flow.get(day), quality: quality.get(day) }))]));
    const file = { data };
    const iso = kept.map((day) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`);
    const [first, after] = [iso[0], nextDay(iso.at(-1))];
    const from = { all: first, 24: yearsBefore(after, 2), 12: yearsBefore(after, 1) };
    const offered = [24, 12].filter((months) => from[months] > first);
    const meter = { ...newChoices(), zone: 'Australia/Brisbane' };
    assert.deepEqual(checkMeterEntry(file, meter).periods, offered, `file ${seed}`);

    // Average kWh a day over the calendar months with a week or more on both sides.
    const totals = new Map();
    iso.forEach((date, i) => {
      const key = `${date >= from[12]} ${date.slice(5, 7)}`;
      const sum = totals.get(key) ?? { days: 0, bought: 0, sent: 0 };
      totals.set(key, { days: sum.days + 1, bought: sum.bought + bought.get(kept[i]) * 48, sent: sum.sent + sent.get(kept[i]) * 48 });
    });
    const shared = MONTHS.map((_, m) => ['true', 'false'].map((side) => totals.get(`${side} ${String(m + 1).padStart(2, '0')}`))).filter((sides) => sides.every((side) => side?.days >= 7));
    const average = (side, flow) => total(shared.map((sides) => sides[side][flow] / sides[side].days)) / shared.length;
    const isMore = (flow) => { const [now, was] = [average(0, flow), average(1, flow)]; return Math.abs(now - was) >= 1 && Math.abs(now - was) >= 0.15 * was; };
    const flows = offered.includes(12) && shared.length >= 6 ? ['bought', 'sent'].filter(isMore) : [];

    for (const period of ['all', ...offered]) {
      const note = `file ${seed}, ${period}`;
      const found = checkMeterEntry(file, { ...meter, period });
      const inside = iso.filter((date) => date >= from[period]);
      const [[day, month, year], [lastDay, lastMonth, lastYear]] = [from[period], nextDay(after, -1)].map(inWords);
      const range = `${day} ${month}${year === lastYear ? '' : ` ${year}`} to ${lastDay} ${lastMonth} ${lastYear}`;
      assert.equal(describePeriod(found), `${range}, ${period === 'all' ? 'your whole file' : `the last ${period} months of your file`}.`, note);
      const quality = describeQuality(found.used);
      assert.ok(quality.includes(range), note);
      const each = kept.filter((_, i) => iso[i] >= from[period]).map((day) => `${qualityBought.get(day) || '?'}${qualitySent.get(day) || '?'}`);
      const share = (test) => each.filter(test).length / each.length;
      const [estimated, notSaid] = [share((both) => both.includes('E')), share((both) => both.includes('?') && !both.includes('E'))];
      const isShare = (text, value) => (/less than/i.test(text) ? value > 0 && value < 0.01 : about(parseFloat(text), value * 100, 1));
      check(quality.replace(/^.*? (present|missing)\.( Missing readings are left out, not counted as zero\.)? /, ''), [
        [/None are estimates\./, () => estimated === 0 && notSaid === 0],
        [/The file does not show whether any of the readings used are estimates\./, () => notSaid === 1],
        [/(\d+%|Less than 1%) are estimates or substitutes made by the meter company\./, (text) => isShare(text, estimated) && estimated > 0],
        [/For (\d+%|less than 1%) of the readings, the file does not show whether they are estimates\./, (text) => isShare(text, notSaid) && notSaid > 0 && notSaid < 1],
        [/None of the others are\./, () => estimated === 0]
      ], note);
      assert.equal(/the file does not show/i.test(quality), notSaid > 0, note);
      assert.equal(quality.includes('made by the meter company'), estimated > 0, note);
      assert.equal(found.used.readings.start.length, inside.length * 48, note);
      if (period !== 'all') cuts++;

      const text = describeChange(found);
      assert.equal(text === null, flows.length === 0, `${note}: ${text}`);
      if (text === null) continue;
      const isRight = (flow) => (now, was) => flows.includes(flow) && about(amountOf(now), average(0, flow), 0.051) && about(amountOf(was), average(1, flow), 0.051);
      const start = /Comparing (?:the same months|the (\w+) months) of the year(?: with enough readings in both)?, /;
      const [opening, count] = text.match(start);
      assert.ok(count === undefined ? shared.length === 12 : count === (NUMBERS[shared.length] ?? { 8: 'eight', 9: 'nine' }[shared.length] ?? String(shared.length)), `${note}: ${opening}`);
      check(text.slice(opening.length), [
        [/[Yy]ou bought an average of (\S+ kWh) a day from the grid in the last 12 months of your file, and (\S+ kWh) a day before that\./, isRight('bought')],
        [/[Yy]ou sent an average of (\S+ kWh) a day of solar to the grid in (?:the last 12 months of your file|those 12 months), and (\S+ kWh) a day before that\./, isRight('sent')]
      ], note);
      assert.equal((text.match(/an average of/g) ?? []).length, flows.length, note);
    }
    if (offered.includes(12)) flows.length > 0 ? steps++ : steady++;
  }
  if (HOMES >= 20) assert.ok(steps > 3 && steady > 3 && cuts > 15, `${steps} ${steady} ${cuts}`);
});
