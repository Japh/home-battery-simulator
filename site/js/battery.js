// The battery simulation. docs/METHOD.md, section 6.

import { InputError } from './errors.js';
import { fillMinutes, STATUSES } from './plan.js';

// The rate statuses at which each strategy discharges.
const DISCHARGES_AT = {
  any: ['flat', 'highest', 'between', 'lowest'],
  highest: ['flat', 'highest'],
  'above-lowest': ['flat', 'highest', 'between'],
  grid: ['flat', 'highest']
};

export function requireNumber(value, isAllowed, details) {
  if (!Number.isFinite(value) || !isAllowed(value)) throw new InputError('number-invalid', { ...details, value });
}

export const isNotNegative = (value) => value >= 0;

export function checkEfficiency(efficiency) {
  requireNumber(efficiency, (value) => value > 0 && value <= 1, { field: 'efficiency' });
}

// `battery` is { capacity, power } in kWh and kW. The arrays returned are kWh per interval.
export function runBattery(readings, schedule, battery, strategy, efficiency) {
  requireNumber(battery.capacity, isNotNegative, { field: 'capacity' });
  requireNumber(battery.power, isNotNegative, { field: 'power' });
  checkEfficiency(efficiency);
  if (!Object.hasOwn(DISCHARGES_AT, strategy)) throw new RangeError(`Unknown strategy: ${strategy}`);

  const { capacity, power } = battery;
  const { status, lowestUntilHighest } = schedule.forReadings(readings);
  const discharges = STATUSES.map((name) => DISCHARGES_AT[strategy].includes(name));
  const count = readings.start.length;
  const flows = {
    import: new Float64Array(count),
    export: new Float64Array(count),
    solarCharge: new Float64Array(count),
    gridCharge: new Float64Array(count),
    delivered: new Float64Array(count)
  };
  let stored = 0;
  let losses = 0;
  let minutes = 0;
  let limit = 0; // kWh the battery can move in one interval
  let window = 0; // lowest-rate minutes before a highest-rate start in which to charge

  for (let i = 0; i < count; i++) {
    if (readings.minutes[i] !== minutes) {
      minutes = readings.minutes[i];
      limit = (power * minutes) / 60;
      window = strategy === 'grid' ? fillMinutes(battery, minutes) : 0;
    }
    // Rounding can leave the level a hair over full or under empty, hence the limits at 0.
    const solar = Math.min(readings.export[i], Math.max(capacity - stored, 0), limit);
    stored += solar;
    let grid = 0;
    let delivered = 0;
    if (lowestUntilHighest[i] <= window) {
      grid = Math.min(Math.max(capacity - stored, 0), limit - solar);
      stored += grid;
    } else if (discharges[status[i]]) {
      delivered = Math.min(stored * efficiency, limit - solar, readings.import[i]);
      const taken = delivered / efficiency;
      stored = Math.max(stored - taken, 0);
      losses += taken - delivered;
    }
    flows.import[i] = readings.import[i] + grid - delivered;
    flows.export[i] = readings.export[i] - solar;
    flows.solarCharge[i] = solar;
    flows.gridCharge[i] = grid;
    flows.delivered[i] = delivered;
  }
  return { ...flows, finalStored: stored, losses };
}
