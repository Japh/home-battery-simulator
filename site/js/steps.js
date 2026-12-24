// The readings cut down to a few steps a day, as most of them come to the same thing whatever a battery holds.

import { everydayCapacity, ownUseIn, rulesOf } from './battery.js';
import { fillMinutes } from './plan.js';

// For one way of running a battery at any capacity up to its own. Each step stores its `solar` as far as it fits. If no more
// than the time that it takes to fill the battery is `left`, it then fills up from the grid, and if not, it gives back what is in `need`,
// both with what the power `limit` leaves. Only steps in which the grid may charge the battery, and those with both solar and need, have
// a limit. They are one interval each. All others are as many as come to the same as one, in one calendar month at one rate, with the limit
// taken off already. `first` is the first interval of each step, and `ahead` the
// start that is waited for, or -1 while the battery gives back.
export function stepsOf(readings, schedule, { capacity, power }, strategy, { ownUse, reserve }, monthIndex) {
  const described = schedule.forReadings(readings);
  const { rate, status } = described;
  const { discharges, left = null, ahead = null } = rulesOf(strategy, described);
  const steps = { solar: [], need: [], limit: [], left: [], rate: [], minutes: [], first: [], ahead: [] };
  let minutes = 0;
  let [limit, reach, own] = [0, 0, 0];
  let last = -1;
  for (let i = 0; i < rate.length; i++) {
    if (readings.minutes[i] !== minutes) {
      minutes = readings.minutes[i];
      limit = (power * minutes) / 60;
      reach = fillMinutes({ capacity: everydayCapacity(capacity, reserve), power }, minutes);
      own = ownUseIn(ownUse, minutes);
    }
    const solar = Math.min(Math.max(readings.export[i] - own, 0), limit);
    const gives = discharges[status[i]] === true;
    const need = gives ? Math.min(readings.import[i] + Math.max(own - readings.export[i], 0), limit) : 0;
    const mayFill = left !== null && left[i] <= reach;
    if (!mayFill && solar === 0 && need === 0) continue;
    const start = gives || ahead === null ? -1 : ahead[i];
    if (!mayFill && (solar === 0 || need === 0) && last >= 0 && steps.limit[last] === Infinity && steps.ahead[last] === start && monthIndex[steps.first[last]] === monthIndex[i]
      && (need === 0 ? steps.need[last] === 0 : steps.solar[last] === 0 && steps.rate[last] === rate[i])) {
      steps.solar[last] += solar;
      steps.need[last] += need;
      continue;
    }
    last++;
    steps.solar.push(solar);
    steps.need.push(need);
    steps.limit.push(mayFill || (solar > 0 && need > 0) ? limit : Infinity);
    steps.left.push(mayFill ? left[i] : Infinity);
    steps.rate.push(rate[i]);
    steps.minutes.push(minutes);
    steps.first.push(i);
    steps.ahead.push(start);
  }
  return Object.fromEntries(Object.entries(steps).map(([name, list]) => [name, Float64Array.from(list)]));
}
