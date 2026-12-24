// How far to fill the battery from the grid if later use and solar were known. docs/METHOD.md, section 6.
//
// Working backwards over the readings, cut down to steps, gives the lowest cost from each level on, and going forwards picks the
// target of every window.

import { everydayCapacity } from './battery.js';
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
// running totals from its start: `most` by which the level can rise, `solar` of it, and what the rest `costs`. `after` is the
// interval after its last. Most windows have no solar until the grid is done: `rate` is then their one rate, `grid` the most that is
// bought and `late` the solar that follows. `rate` is null for all others.
function outline(steps, { capacity, power }) {
  const { limit: limits, left, rate, minutes: lengths, first, ahead: startAhead } = steps;
  const blocks = [[]];
  const windows = [];
  let open = null; // the window that is not over yet
  let ahead = null; // and the start that it is for
  let minutes = 0;
  let reach = 0;
  for (let k = 0; k < first.length; k++) {
    if (lengths[k] !== minutes) {
      minutes = lengths[k];
      reach = fillMinutes({ capacity, power }, minutes);
    }
    const [solar, need, limit] = [steps.solar[k], steps.need[k], limits[k]];
    if (need > 0) {
      open = null;
      if (solar > 0) blocks.at(-1).push({ solar, limit, need, rate: rate[k] });
      else addNeed(blocks.at(-1), need, rate[k]);
      continue;
    }
    const isIn = left[k] <= reach;
    if (open && startAhead[k] !== ahead) open = null;
    if (isIn && !open) {
      open = { first: first[k], after: 0, filling: 0, most: [0], solar: [0], costs: [0], rates: [] };
      ahead = startAhead[k];
      windows.push(open);
      blocks.push([]);
    }
    if (open) {
      const grid = isIn ? limit - solar : 0;
      open.most.push(open.most.at(-1) + solar + grid);
      open.solar.push(open.solar.at(-1) + solar);
      open.costs.push(open.costs.at(-1) + grid * rate[k]);
      open.rates.push(rate[k]);
      open.after = first[k] + 1;
      if (isIn) open.filling = open.rates.length;
    } else if (solar > 0) addSolar(blocks.at(-1), solar);
  }
  for (const window of windows) {
    const { solar, most, rates, filling } = window;
    window.rate = solar[filling] === 0 && rates.every((one, i) => i >= filling || one === rates[0]) ? rates[0] : null;
    window.grid = most[filling];
    window.late = solar.at(-1) - solar[filling];
  }
  // All steps alike are faster to go through.
  return { blocks: blocks.map((list) => list.map(({ solar = 0, limit = Infinity, need = 0, rate: at = 0 }) => ({ solar, limit, need, rate: at }))), windows };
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

// The target for each interval, for runBattery() with a strategy that charges from the grid, as a function of the capacity up to
// that of the battery whose `steps` they are, from stepsOf(). It means nothing outside the charging windows.
export function createForecast(readings, schedule, { power }, steps, { efficiency, reserve }) {
  const outlines = new Map(); // by the minutes it takes to fill the battery
  const lengths = [...new Set(steps.minutes)];
  return (full) => {
    const capacity = everydayCapacity(full, reserve);
    const key = lengths.map((minutes) => fillMinutes({ capacity, power }, minutes)).join();
    if (!outlines.has(key)) outlines.set(key, outline(steps, { capacity, power }));
    return targetsFor(outlines.get(key), readings.start.length, capacity, efficiency, schedule.exportRate);
  };
}

function targetsFor({ blocks, windows }, count, capacity, efficiency, feedIn) {
  const targets = new Float64Array(count);
  if (windows.length === 0) return targets; // as without any capacity or power
  const state = new Float64Array(1); // the level after the last call of follow() or charge(), in an array for speed

  // Both start from a level and give the cost: what is bought and the solar credit that is lost, less what need not be bought.
  function follow(steps, from) {
    let cost = 0;
    let level = from;
    for (const { solar, limit, need, rate } of steps) {
      const stored = Math.min(solar, capacity - level);
      level += stored;
      const given = Math.min(level * efficiency, limit - stored, need);
      level = Math.max(level - given / efficiency, 0);
      cost += stored * feedIn - given * rate;
    }
    state[0] = level;
    return cost;
  }

  // `reachedIn` is how many intervals it takes to get to the target.
  function charge({ most, solar, costs, rates, rate, grid: enough, late }, from, target, reachedIn) {
    if (rate !== null) {
      const grid = Math.min(Math.max(target - from, 0), enough);
      const rest = Math.min(late, capacity - from - grid);
      state[0] = from + grid + rest;
      return grid * rate + rest * feedIn;
    }
    const last = rates.length;
    let [taken, bought, at, level] = [0, 0, 0, from]; // solar and cost so far, and after how many intervals
    if (target > from) {
      if (reachedIn > last) { // it charges all the time and does not get there
        state[0] = from + most[last];
        return costs[last] + solar[last] * feedIn;
      }
      // Before the interval in which it gets there it takes all it can. After it there is only solar.
      at = reachedIn;
      level = from + most[at - 1];
      const stored = Math.min(solar[at] - solar[at - 1], capacity - level);
      const grid = Math.max(target - level - stored, 0);
      level += stored + grid;
      taken = solar[at - 1] + stored;
      bought = costs[at - 1] + grid * rates[at - 1];
    }
    const rest = Math.min(solar[last] - solar[at], capacity - level);
    state[0] = level + rest;
    return bought + (taken + rest) * feedIn;
  }

  // The first interval in which a target is reached, looking on from an interval in which a lower one is.
  function reachIn({ most, rate, grid }, from, target, at = 1) {
    if (rate !== null) return from + grid < target ? most.length : 1; // it does not matter which one
    while (at < most.length && from + most[at] < target) at++;
    return at;
  }

  const levels = Float64Array.from({ length: LEVELS + 1 }, (_, step) => (capacity * step) / LEVELS);
  // What a list with a value for each level has at a level in between.
  const read = (list, at) => {
    const place = (at / capacity) * LEVELS;
    const below = Math.max(Math.min(Math.floor(place), LEVELS - 1), 0);
    return list[below] + (list[below + 1] - list[below]) * (place - below);
  };

  // The lowest cost from the start of each window to the end, by the level at that start.
  const ahead = [];
  ahead[windows.length] = new Float64Array(LEVELS + 1);
  const after = new Float64Array(LEVELS + 1); // and from the end of one
  const costs = new Float64Array(LEVELS + 1); // and from the start of a window of one rate, if all that is stored by then had been bought in it
  for (let w = windows.length - 1; w >= 0; w--) {
    const window = windows[w];
    const { rate, late, most } = window;
    const top = rate !== null ? window.grid : most.at(-1);
    for (let step = 0; step <= LEVELS; step++) {
      const cost = follow(blocks[w + 1], levels[step]);
      after[step] = cost + read(ahead[w + 1], state[0]);
    }
    for (let step = 0; rate !== null && step <= LEVELS; step++) {
      const rest = Math.min(late, capacity - levels[step]);
      costs[step] = levels[step] * rate + rest * feedIn + read(after, levels[step] + rest);
    }
    ahead[w] = new Float64Array(LEVELS + 1);
    for (let step = 0; step <= LEVELS; step++) {
      const from = levels[step];
      // A target at or under the level buys nothing, so one of them is enough. All that are too high come to the same.
      const cost = charge(window, from, from, 0);
      let least = cost + read(after, state[0]);
      let next = step + 1;
      if (rate !== null) {
        let lowest = Infinity;
        for (; next <= LEVELS && from + top >= levels[next]; next++) lowest = Math.min(lowest, costs[next]);
        least = Math.min(least, lowest - from * rate);
      } else {
        for (let at = 1; next <= LEVELS && from + top >= levels[next]; next++) {
          at = reachIn(window, from, levels[next], at);
          const now = charge(window, from, levels[next], at);
          least = Math.min(least, now + read(after, state[0]));
        }
      }
      if (next <= LEVELS) {
        const full = charge(window, from, levels[next], Infinity);
        least = Math.min(least, full + read(after, state[0]));
      }
      ahead[w][step] = least;
    }
  }

  let start = 0; // the level at the start of a window
  for (let w = 0; w < windows.length; w++) {
    follow(blocks[w], start);
    const from = state[0];
    const window = windows[w];
    const costOf = (target, at) => {
      const cost = charge(window, from, target, at);
      return cost + follow(blocks[w + 1], state[0]) + read(ahead[w + 1], state[0]);
    };
    let best = 0;
    let least = costOf(0, 0);
    // The best of some targets in rising order.
    const look = (first, last, targetAt) => {
      let at = 1;
      for (let step = first; step <= last; step++) {
        const target = targetAt(step);
        if (target <= from) continue; // the same as 0
        at = reachIn(window, from, target, at);
        const cost = costOf(target, at);
        if (cost < least - SAME) [best, least] = [target, cost];
        if (at > window.rates.length) return; // the same for all higher ones
      }
    };
    look(1, LEVELS, (step) => levels[step]);
    const near = Math.round((best / capacity) * LEVELS) * FINER;
    look(Math.max(near - FINER, 0), Math.min(near + FINER, LEVELS * FINER), (step) => (capacity * step) / (LEVELS * FINER));
    targets.fill(best, window.first, window.after);
    charge(window, from, best, reachIn(window, from, best));
    start = state[0];
  }
  return targets;
}
