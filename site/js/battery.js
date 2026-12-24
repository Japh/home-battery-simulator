// The battery simulation. docs/METHOD.md, section 6.

import { InputError } from './errors.js';
import { fillMinutes, STATUSES } from './plan.js';

// The rate statuses at which each strategy discharges, and what it fills up from the grid before, if anything: the next start of
// the highest rate, or of any rate that is dearer than the lowest.
const STRATEGIES = {
  any: { dischargesAt: ['flat', 'highest', 'between', 'lowest'], fillsBefore: null },
  highest: { dischargesAt: ['flat', 'highest'], fillsBefore: null },
  'above-lowest': { dischargesAt: ['flat', 'highest', 'between'], fillsBefore: null },
  grid: { dischargesAt: ['flat', 'highest'], fillsBefore: 'highest' },
  'grid-above-lowest': { dischargesAt: ['flat', 'highest', 'between'], fillsBefore: 'dearer' }
};

export const chargesFromGrid = (strategy) => STRATEGIES[strategy].fillsBefore !== null;

// How a strategy runs with what schedule.forReadings() gives: `discharges` for each status, and for a strategy that charges from
// the grid, by interval, the lowest-rate minutes `left` before the start it fills up for and the number of that start (`ahead`).
export function rulesOf(strategy, { lowestUntilHighest, highestAhead, lowestUntilDearer, dearerAhead }) {
  const { dischargesAt, fillsBefore } = STRATEGIES[strategy];
  const waits = { highest: { left: lowestUntilHighest, ahead: highestAhead }, dearer: { left: lowestUntilDearer, ahead: dearerAhead } };
  return { discharges: STATUSES.map((name) => dischargesAt.includes(name)), ...waits[fillsBefore] };
}

export function requireNumber(value, isAllowed, details) {
  if (!Number.isFinite(value) || !isAllowed(value)) throw new InputError('number-invalid', { ...details, value });
}

export const isNotNegative = (value) => value >= 0;

// The assumptions about every battery: its round-trip `efficiency`, the watts it uses to run itself (`ownUse`), and the
// share of its capacity that is kept for blackouts (`reserve`).
export function checkSettings({ efficiency, ownUse, reserve }) {
  requireNumber(efficiency, (value) => value > 0 && value <= 1, { field: 'efficiency' });
  requireNumber(ownUse, isNotNegative, { field: 'ownUse' });
  requireNumber(reserve, (value) => value >= 0 && value <= 1, { field: 'reserve' });
}

// What a battery can store and use from day to day, in kWh.
export const everydayCapacity = (capacity, reserve) => capacity * (1 - reserve);

// kWh that a battery uses itself in some minutes.
export const ownUseIn = (ownUse, minutes) => (ownUse * minutes) / 60000;

// `battery` is { capacity, power } in kWh and kW, and `settings` as in checkSettings(). `targets` has the level that the grid
// may fill the battery to in each interval, or is null to fill it up. The arrays returned are kWh per interval. What the battery
// uses itself is ownSolar + ownBought + ownStored, by where it comes from. `delivered` is only what the home gets.
export function runBattery(readings, schedule, battery, strategy, settings, targets = null) {
  requireNumber(battery.capacity, isNotNegative, { field: 'capacity' });
  requireNumber(battery.power, isNotNegative, { field: 'power' });
  checkSettings(settings);
  if (!Object.hasOwn(STRATEGIES, strategy)) throw new RangeError(`Unknown strategy: ${strategy}`);

  const { efficiency, ownUse } = settings;
  const { power } = battery;
  const capacity = everydayCapacity(battery.capacity, settings.reserve);
  const described = schedule.forReadings(readings);
  const { status } = described;
  const { discharges, left = null } = rulesOf(strategy, described);
  const count = readings.start.length;
  const flows = {
    import: new Float64Array(count),
    export: new Float64Array(count),
    solarCharge: new Float64Array(count),
    gridCharge: new Float64Array(count),
    delivered: new Float64Array(count),
    ownSolar: new Float64Array(count),
    ownBought: new Float64Array(count),
    ownStored: new Float64Array(count)
  };
  let stored = 0;
  let losses = 0;
  let minutes = 0;
  let limit = 0; // kWh the battery can move in one interval
  let own = 0; // kWh it uses itself in one interval
  let window = 0; // the last lowest-rate minutes before a start, in which to charge

  for (let i = 0; i < count; i++) {
    if (readings.minutes[i] !== minutes) {
      minutes = readings.minutes[i];
      limit = (power * minutes) / 60;
      window = left ? fillMinutes({ capacity, power }, minutes) : 0;
      own = ownUseIn(ownUse, minutes);
    }
    const ownSolar = Math.min(readings.export[i], own);
    const ownNeed = own - ownSolar;
    const spare = readings.export[i] - ownSolar;
    const need = readings.import[i] + ownNeed;
    // Rounding can leave the level a hair over full or under empty, hence the limits at 0.
    const solar = Math.min(spare, Math.max(capacity - stored, 0), limit);
    stored += solar;
    let grid = 0;
    let given = 0;
    if (left && left[i] <= window) {
      grid = Math.min(Math.max((targets ? Math.min(targets[i], capacity) : capacity) - stored, 0), limit - solar);
      stored += grid;
    } else if (discharges[status[i]]) {
      given = Math.min(stored * efficiency, limit - solar, need);
      const taken = given / efficiency;
      stored = Math.max(stored - taken, 0);
      losses += taken - given;
    }
    const ownStored = Math.min(given, ownNeed);
    flows.import[i] = need + grid - given;
    flows.export[i] = spare - solar;
    flows.solarCharge[i] = solar;
    flows.gridCharge[i] = grid;
    flows.delivered[i] = Math.min(given - ownStored, readings.import[i]);
    flows.ownSolar[i] = ownSolar;
    flows.ownBought[i] = ownNeed - ownStored;
    flows.ownStored[i] = ownStored;
  }
  return { ...flows, finalStored: stored, losses };
}
