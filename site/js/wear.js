// What a battery saves in each year as it wears. docs/METHOD.md, section 8.
//
// A worn battery holds less, so every year is a run of its own over the same readings, cut down to steps to be quick. A forecast takes far longer, so
// what one adds is worked out for some of the years, and read off a curve for those in between.

import { everydayCapacity, ownUseIn } from './battery.js';
import { fillMinutes } from './plan.js';

const LEFT = 1 / 32; // of the capacity; years are listed until a battery holds this much, as so little is used up every day
const MOST_YEARS = 1000; // unless that takes longer than this
const OFF = 0.25; // dollars a year that a curve may be off by in the years it is checked with, which it then goes through
const OFF_ENERGY = 5; // kWh a year, the same

// How many years to list, at least up to `needed`.
export function yearsToList(wear, needed) {
  if (wear === 0) return needed;
  const worn = wear === 1 ? 2 : Math.ceil(Math.log(LEFT) / Math.log1p(-wear)) + 1;
  return Math.max(needed, Math.min(worn, MOST_YEARS));
}

// Runs one way of running a battery at any capacity up to its own: run(capacity, targets) gives { savings, given }, the dollars
// a year that the bills come down by and the kWh a year that the battery gives out, to the home and to itself. `steps` come from
// stepsOf(), and `weights` has what a kWh in each calendar month counts for in a year. It comes to the same as runBattery() and the bills.
export function createRun(readings, schedule, { power }, steps, { efficiency, ownUse, reserve }, { monthIndex, weights }) {
  const { rate } = schedule.forReadings(readings);
  const feedIn = schedule.exportRate;
  let ownCost = 0; // of what the battery uses itself, if all of it is bought or taken from spare solar
  for (let i = 0; i < rate.length; i++) {
    const own = ownUseIn(ownUse, readings.minutes[i]);
    const ownSolar = Math.min(readings.export[i], own);
    ownCost += (ownSolar * feedIn + (own - ownSolar) * rate[i]) * weights[monthIndex[i]];
  }
  const { solar: solars, need: needs, limit: limits, left: lefts, rate: rates, minutes: lengths, first } = steps;
  const counts = Float64Array.from(first, (i) => weights[monthIndex[i]]);

  return function run(worn, targets = null) {
    const holds = everydayCapacity(worn, reserve);
    let stored = 0;
    let saved = 0;
    let total = 0;
    let length = 0;
    let window = 0;
    for (let k = 0; k < solars.length; k++) {
      if (lengths[k] !== length) {
        length = lengths[k];
        window = fillMinutes({ capacity: holds, power }, length);
      }
      const solar = Math.min(solars[k], Math.max(holds - stored, 0));
      stored += solar;
      let worth = -solar * feedIn;
      if (lefts[k] <= window) {
        const target = targets ? Math.min(targets[first[k]], holds) : holds;
        const grid = Math.min(Math.max(target - stored, 0), limits[k] - solar);
        stored += grid;
        worth -= grid * rates[k];
      } else if (needs[k] > 0) {
        const given = Math.min(stored * efficiency, limits[k] - solar, needs[k]);
        stored = Math.max(stored - given / efficiency, 0);
        worth += given * rates[k];
        total += given * counts[k];
      }
      saved += worth * counts[k];
    }
    return { savings: saved - ownCost, given: total };
  };
}

// What a battery saves and gives out in each year: `listed` items of { savings, given }, of which the first is `first`. The charts
// show the first `charted`, and each of those is run.
export function yearsOf(run, capacity, first, { wear, charted, listed }) {
  if (wear === 0) return new Array(listed).fill(first);
  const yearly = (year) => run(capacity * leftIn(year, wear));
  const known = [first];
  for (let year = 2; year <= charted; year++) known.push(yearly(year));
  if (listed > charted) {
    known[listed - 1] = yearly(listed);
    fill(known, charted, listed, yearly, wear);
  }
  return known;
}

// The same with a forecast, given the years of the same way without one, `rule`. targetsFor(capacity) has the forecast. No year is worse
// than without it, as the battery can still fill up as it would then. Nor does it give out more, as without a forecast it is at least as
// full before each use: years that are estimated from others can come out a little higher, and are held to that. After the charts what
// a forecast adds goes down to nothing with the capacity.
export function yearsWithForecast(run, targetsFor, capacity, first, rule, { wear, charted, listed }) {
  if (wear === 0) return new Array(listed).fill(first);
  const yearly = (year) => {
    const worn = capacity * leftIn(year, wear);
    return run(worn, targetsFor(worn));
  };
  const known = [first];
  known[charted - 1] = yearly(charted);
  fill(known, 1, charted, yearly, wear);
  const last = rule[charted - 1];
  const added = { savings: known[charted - 1].savings - last.savings, given: known[charted - 1].given - last.given };
  for (let year = charted + 1; year <= listed; year++) {
    const part = leftIn(year, wear) / leftIn(charted, wear);
    known.push({ savings: rule[year - 1].savings + added.savings * part, given: rule[year - 1].given + added.given * part });
  }
  return known.map((one, i) => (one.savings > rule[i].savings ? { savings: one.savings, given: Math.min(one.given, rule[i].given) } : rule[i]));
}

const leftIn = (year, wear) => (1 - wear) ** (year - 1);

// Fills in the years between two that are known, as far apart as they can be. A curve through the first, the middle and the last
// has to run through the years a quarter of the way from either end too. If it does, each half has a curve of its own, and if not,
// the same is done for each half.
function fill(known, from, to, yearly, wear) {
  const run = (year) => (known[year - 1] ??= yearly(year));
  if (to - from < 5) {
    for (let year = from + 1; year < to; year++) run(year);
    return;
  }
  const middle = (from + to) >> 1;
  const [first, last] = [(from + middle) >> 1, (middle + to) >> 1];
  run(middle);
  const isOn = [first, last].map((year) => {
    const expected = onCurve(known, [from, middle, to], year, wear);
    const { savings, given } = run(year);
    return Math.abs(savings - expected.savings) <= OFF && Math.abs(given - expected.given) <= OFF_ENERGY;
  });
  for (const [a, b, c] of [[from, first, middle], [middle, last, to]]) {
    if (isOn.includes(false)) fill(known, a, c, yearly, wear);
    else for (let year = a + 1; year < c; year++) known[year - 1] ??= onCurve(known, [a, b, c], year, wear);
  }
}

// What a year comes to on the parabola through three others, by the capacity.
function onCurve(known, years, year, wear) {
  const at = leftIn(year, wear);
  const places = years.map((one) => leftIn(one, wear));
  const shares = places.map((place, i) => places.reduce((share, other, j) => (j === i ? share : (share * (at - other)) / (place - other)), 1));
  const sum = (name) => shares.reduce((all, share, i) => all + share * known[years[i] - 1][name], 0);
  return { savings: sum('savings'), given: sum('given') };
}
