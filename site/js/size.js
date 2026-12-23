// How much a home sends and buys in a day, to hold against the size of a battery. docs/METHOD.md, section 7.

import { findZone } from './plan.js';
import { DAY, labelParts } from './time.js';

const LEAST_DAYS = 7; // as for a month in results.js
const HOUR = 60;

const sum = (list) => list.reduce((total, value) => total + value, 0);

// { least, typical, most } of the days, where the typical one is the median.
function spread(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return { least: sorted[0], typical: (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2, most: sorted.at(-1) };
}

// The hours outside the solar hours, as { from, to } in hours after midnight, with `to` up to 24 and before `from` if
// they run past midnight. The solar hours are the shortest stretch, going round midnight if need be, with every hour in
// which more is sent than bought. Without any it is the whole day, and if there is nothing else it is null.
function hoursWithoutSolar(bought, sent) {
  const isSolar = bought.map((value, hour) => sent[hour] > value);
  if (!isSolar.includes(true)) return { from: 0, to: 24 };
  let longest = null;
  for (let from = 0; from < 24; from++) {
    if (isSolar[from] || !isSolar[(from + 23) % 24]) continue;
    let length = 1;
    while (!isSolar[(from + length) % 24]) length++;
    if (!longest || length > longest.length) longest = { from, length };
  }
  if (!longest) return null;
  const to = longest.from + longest.length;
  return { from: longest.from, to: to > 24 ? to - 24 : to };
}

const isIn = (hours, hour) => hours !== null && (hours.from < hours.to ? hour >= hours.from && hour < hours.to : hour >= hours.from || hour < hours.to);

// The spare solar and the power bought outside the solar hours, in a day of the months of summer and one of the months of
// winter: { summer, winter }, each { days, solar, hours, bought }, or null with too few whole days. solar and bought are
// { least, typical, most } in kWh.
export function typicalNeeds(readings, zoneName, { summer, winter }) {
  const zone = findZone(zoneName);
  const days = new Map(); // day number -> { month, minutes, import, export } with kWh for each local hour
  function dayOf(number) {
    if (!days.has(number)) {
      days.set(number, { month: labelParts(number * DAY).month, minutes: 0, import: new Float64Array(24), export: new Float64Array(24) });
    }
    return days.get(number);
  }
  for (let i = 0; i < readings.start.length; i++) {
    const length = readings.minutes[i];
    const end = readings.start[i] + length;
    // An interval that spans two hours is shared between them by time.
    for (let at = readings.start[i]; at < end;) {
      const label = zone.toLocal(at);
      const part = Math.min(end - at, HOUR - (label % HOUR));
      const day = dayOf(Math.floor(label / DAY));
      const hour = Math.floor((label % DAY) / HOUR);
      day.import[hour] += (readings.import[i] * part) / length;
      day.export[hour] += (readings.export[i] * part) / length;
      day.minutes += part;
      at += part;
    }
  }

  // Clocks that go forward at midnight skip the label itself.
  const midnight = (number) => zone.fromLocal(number * DAY)[0] ?? number * DAY - zone.offsetAt((number - 1) * DAY);
  const whole = [...days].filter(([number, { minutes }]) => minutes >= 23 * HOUR && minutes >= midnight(number + 1) - midnight(number)).map(([, day]) => day);

  function needsIn(months) {
    const some = whole.filter(({ month }) => months.includes(month));
    if (some.length < LEAST_DAYS) return null;
    const byHour = (flow) => Array.from({ length: 24 }, (_, hour) => sum(some.map((day) => day[flow][hour])));
    const hours = hoursWithoutSolar(byHour('import'), byHour('export'));
    return {
      days: some.length, hours, solar: spread(some.map((day) => sum(day.export))),
      bought: spread(some.map((day) => sum(day.import.filter((_, hour) => isIn(hours, hour)))))
    };
  }
  return { summer: needsIn(summer), winter: needsIn(winter) };
}
