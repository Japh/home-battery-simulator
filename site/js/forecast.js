// How far to fill the battery from the grid if later use and solar were known. docs/METHOD.md, section 6.
//
// The readings are first cut down to a few steps a day, as most of them come to the same thing. Working backwards then
// gives the lowest cost from each level on, and going forwards picks the target of every window.

import { everydayCapacity, ownUseIn, rulesOf } from './battery.js';
import { fillMinutes } from './plan.js';

const LEVELS = 50; // parts the battery is cut into, for the levels and the targets
const FINER = 40; // parts of those, to look closer around the best target
const SAME = 1e-9; // dollars; another target has to save more than this

// What happens to the battery, in order: { blocks, windows }. `blocks` has the steps before, between and after the windows,
// each one of
//   { solar }                        so much spare solar, as far as it fits
//   { need, rate }                   so much is wanted at that rate, as far as there is any
//   { solar, limit, need, rate }     both in one interval, sharing the power limit
// A window starts with the first interval in which the grid may charge, and ends before the battery gives anything back. It has
// running totals from its start: `most` by which the level can rise, `solar` of it, and what the rest `costs`.
function outline(readings, schedule, { capacity, power }, strategy, ownUse) {
  const described = schedule.forReadings(readings);
  const { rate, status } = described;
  const { discharges, left, ahead: startAhead } = rulesOf(strategy, described);
  const blocks = [[]];
  const windows = [];
  let open = null; // the window that is not over yet
  let ahead = null; // and the start that it is for
  let minutes = 0;
  let [limit, reach, own] = [0, 0, 0];
  for (let i = 0; i < rate.length; i++) {
    if (readings.minutes[i] !== minutes) {
      minutes = readings.minutes[i];
      limit = (power * minutes) / 60;
      reach = fillMinutes({ capacity, power }, minutes);
      own = ownUseIn(ownUse, minutes);
    }
    const solar = Math.min(Math.max(readings.export[i] - own, 0), limit);
    if (discharges[status[i]]) {
      open = null;
      const need = readings.import[i] + Math.max(own - readings.export[i], 0);
      if (solar > 0 && need > 0) blocks.at(-1).push({ solar, limit, need, rate: rate[i] });
      else if (solar > 0) addSolar(blocks.at(-1), solar);
      else if (need > 0) addNeed(blocks.at(-1), Math.min(need, limit), rate[i]);
      continue;
    }
    const isIn = left[i] <= reach;
    if (open && startAhead[i] !== ahead) open = null;
    if (isIn && !open) {
      open = { first: i, most: [0], solar: [0], costs: [0], rates: [] };
      ahead = startAhead[i];
      windows.push(open);
      blocks.push([]);
    }
    if (open) {
      const grid = isIn ? limit - solar : 0;
      open.most.push(open.most.at(-1) + solar + grid);
      open.solar.push(open.solar.at(-1) + solar);
      open.costs.push(open.costs.at(-1) + grid * rate[i]);
      open.rates.push(rate[i]);
    } else if (solar > 0) addSolar(blocks.at(-1), solar);
  }
  return { blocks, windows };
}

function addSolar(steps, solar) {
  const last = steps.at(-1);
  if (last && last.need === undefined) last.solar += solar;
  else steps.push({ solar });
}

function addNeed(steps, need, rate) {
  const last = steps.at(-1);
  if (last && last.solar === undefined && last.rate === rate) last.need += need;
  else steps.push({ need, rate });
}

// The target for each interval, for runBattery() with a strategy that charges from the grid. It means nothing outside the charging windows.
export function forecastTargets(readings, schedule, battery, strategy, { efficiency, ownUse, reserve }) {
  const capacity = everydayCapacity(battery.capacity, reserve);
  const targets = new Float64Array(readings.start.length);
  const { blocks, windows } = outline(readings, schedule, { capacity, power: battery.power }, strategy, ownUse);
  if (windows.length === 0) return targets; // as without any capacity or power
  const feedIn = schedule.exportRate;
  let level = 0; // after the last call of follow() or charge()

  // Both start from a level and give the cost: what is bought and the solar credit that is lost, less what need not be bought.
  function follow(steps, from) {
    let cost = 0;
    level = from;
    for (const { solar = 0, limit = Infinity, need = 0, rate = 0 } of steps) {
      const stored = Math.min(solar, capacity - level);
      level += stored;
      const given = Math.min(level * efficiency, limit - stored, need);
      level = Math.max(level - given / efficiency, 0);
      cost += stored * feedIn - given * rate;
    }
    return cost;
  }

  function charge(window, from, target) {
    const { most, solar, costs, rates } = window;
    const last = rates.length;
    let [taken, bought, at] = [0, 0, 0]; // solar and cost so far, and after how many intervals
    level = from;
    if (target > from) {
      if (from + most[last] < target) { // it charges all the time and does not get there
        level = from + most[last];
        return costs[last] + solar[last] * feedIn;
      }
      // Before the interval in which it gets there it takes all it can. After it there is only solar.
      let low = 1;
      at = last;
      while (low < at) {
        const middle = (low + at) >> 1;
        if (from + most[middle] >= target) at = middle; else low = middle + 1;
      }
      level = from + most[at - 1];
      const stored = Math.min(solar[at] - solar[at - 1], capacity - level);
      const grid = Math.max(target - level - stored, 0);
      level += stored + grid;
      taken = solar[at - 1] + stored;
      bought = costs[at - 1] + grid * rates[at - 1];
    }
    const rest = Math.min(solar[last] - solar[at], capacity - level);
    level += rest;
    return bought + (taken + rest) * feedIn;
  }

  const levelAt = (step) => (capacity * step) / LEVELS;
  // What a list with a value for each level has at a level in between.
  const read = (list, at) => {
    const place = (at / capacity) * LEVELS;
    const below = Math.max(Math.min(Math.floor(place), LEVELS - 1), 0);
    return list[below] + (list[below + 1] - list[below]) * (place - below);
  };
  const steps = Array.from({ length: LEVELS + 1 }, (_, step) => step);

  // The lowest cost from the start of each window to the end, by the level at that start.
  const ahead = [];
  ahead[windows.length] = new Float64Array(LEVELS + 1);
  for (let w = windows.length - 1; w >= 0; w--) {
    const after = steps.map((step) => follow(blocks[w + 1], levelAt(step)) + read(ahead[w + 1], level));
    ahead[w] = Float64Array.from(steps, (from) => {
      let least = Infinity;
      // A target at or under the level buys nothing, so one of them is enough.
      for (let step = from; step <= LEVELS; step++) {
        const cost = charge(windows[w], levelAt(from), levelAt(step));
        least = Math.min(least, cost + read(after, level));
      }
      return least;
    });
  }

  follow(blocks[0], 0);
  windows.forEach((window, w) => {
    const from = level;
    const costOf = (target) => {
      const cost = charge(window, from, target);
      return cost + follow(blocks[w + 1], level) + read(ahead[w + 1], level);
    };
    let best = 0;
    let least = costOf(0);
    const look = (target) => {
      const cost = costOf(target);
      if (cost < least - SAME) [best, least] = [target, cost];
    };
    for (let step = 1; step <= LEVELS; step++) look(levelAt(step));
    const near = Math.round((best / capacity) * LEVELS) * FINER;
    for (let step = Math.max(near - FINER, 0); step <= Math.min(near + FINER, LEVELS * FINER); step++) look((capacity * step) / (LEVELS * FINER));
    targets.fill(best, window.first, window.first + window.rates.length);
    costOf(best); // leaves the level at the start of the next window
  });
  return targets;
}
