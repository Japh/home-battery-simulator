// The last 12 or 24 months of a file, and how the last 12 differ from what came before. docs/METHOD.md, section 4.

import { findZone } from './plan.js';
import { readCalendar, THIN_DAYS } from './results.js';
import { DAY, labelParts, toLabel } from './time.js';

const EDGE = 120; // minutes: a file that starts no earlier than this before the months is not longer than them
const LEAST_MONTHS = 6; // to compare
const [LEAST_SHARE, LEAST_KWH] = [0.15, 1]; // of a difference worth telling, in kWh a day

const isIn = ({ start, minutes }, i, instant) => i >= 0 && start[i] < instant && start[i] + minutes[i] > instant;

// The last so many months of some readings, as { start, end }, or null if the readings are not longer than that. It ends with the
// last whole local day and starts on the same date in an earlier year. An interval that runs past either end is left out.
export function lastMonths({ readings, coverage }, zoneName, months) {
  const zone = findZone(zoneName);
  // Clocks that go forward at midnight skip the label itself.
  const instantOf = (label) => zone.fromLocal(label)[0] ?? label - zone.offsetAt(label - DAY);
  const last = Math.floor(zone.toLocal(coverage.end) / DAY) * DAY;
  const { year, month, day } = labelParts(last);
  let [start, end] = [toLabel(year, month - months, day), last].map(instantOf); // 29 February becomes 1 March
  if (start - coverage.start <= EDGE) return null;
  const at = readings.start.findLastIndex((instant) => instant < start);
  if (isIn(readings, at, start)) start = readings.start[at] + readings.minutes[at];
  const until = readings.start.findLastIndex((instant) => instant < end);
  if (isIn(readings, until, end)) end = readings.start[until];
  return readings.start.some((instant) => instant >= start && instant < end) ? { start, end } : null;
}

// What each calendar month holds of the readings from one instant up to another.
function monthsBetween(readings, zone, from, to) {
  const first = readings.start.findIndex((instant) => instant >= from);
  const after = readings.start.findIndex((instant) => instant >= to);
  const cut = Object.fromEntries(Object.entries(readings).map(([name, values]) => [name, values.subarray(first < 0 ? values.length : first, after < 0 ? values.length : after)]));
  const { monthIndex, daysOfData } = readCalendar(cut, zone);
  const totals = { import: new Array(12).fill(0), export: new Array(12).fill(0) };
  monthIndex.forEach((month, i) => {
    totals.import[month] += cut.import[i];
    totals.export[month] += cut.export[i];
  });
  return { daysOfData, totals };
}

// How the last 12 months, `period` from lastMonths(), differ from the readings before them, over the calendar months with
// enough data in both: { months, flows: { import: { recent, earlier }, ... } } in kWh a day, with only the flows that differ
// materially. null if there are none, or too few months to compare.
export function compareRecent(readings, period, zoneName) {
  const zone = findZone(zoneName);
  const [recent, earlier] = [[period.start, period.end], [-Infinity, period.start]].map(([from, to]) => monthsBetween(readings, zone, from, to));
  const months = recent.daysOfData.flatMap((days, m) => (days >= THIN_DAYS && earlier.daysOfData[m] >= THIN_DAYS ? [m] : []));
  if (months.length < LEAST_MONTHS) return null;
  const average = ({ daysOfData, totals }, flow) => months.reduce((sum, m) => sum + totals[flow][m] / daysOfData[m], 0) / months.length;
  const flows = {};
  for (const flow of ['import', 'export']) {
    const [now, before] = [recent, earlier].map((side) => average(side, flow));
    const change = Math.abs(now - before) + 1e-9; // so that rounding does not decide
    if (change >= LEAST_KWH && change >= before * LEAST_SHARE) flows[flow] = { recent: now, earlier: before };
  }
  return Object.keys(flows).length > 0 ? { months: months.map((m) => m + 1), flows } : null;
}
