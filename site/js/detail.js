// One battery over the whole period, for the charts of an answer. docs/METHOD.md, section 7.

import { everydayCapacity, runBattery } from './battery.js';
import { createSchedule, findZone, STATUSES } from './plan.js';
import { annualTotal, dayTable, DAYS_IN_YEAR, readCalendar } from './results.js';
import { DAY, labelParts } from './time.js';

const WEEK = 7;
// A file's days may be on another clock than the home's, so its first and last day can lack an hour or two.
export const EDGE = 120; // minutes
const FULL = 1e-6; // kWh; a battery this close to full is full, and to empty is empty

// Why a cell of the picture has no value.
export const [KNOWN, NO_READINGS, OUTSIDE, SKIPPED] = [0, 1, 2, 3];

// What the battery changes, from runBattery().
export const BATTERY_FLOWS = ['delivered', 'gridCharge', 'solarCharge', 'ownSolar', 'ownBought', 'ownStored'];

// Everything the charts of one battery need: { picture, months, days, typical, parts }.
export function examineBattery({ readings, coverage, plan, zone, battery, strategy, efficiency, ownUse, reserve }) {
  const schedule = createSchedule(plan, zone);
  const flows = runBattery(readings, schedule, battery, strategy, { efficiency, ownUse, reserve });
  const series = { import: readings.import, export: readings.export, ...only(flows, BATTERY_FLOWS) };
  const { dear, dearSupplied, dearMinutes, empty, dearEmpty, ...picture } = drawnDays(readings, { ...series, ...closely(readings, flows, schedule, efficiency) }, coverage, zone);
  return {
    picture, months: { ...monthHours(picture, { dear, dearSupplied, dearMinutes, empty, dearEmpty }), hasReserve: reserve > 0 },
    days: eachDay(readings, coverage, zone, { schedule, flows, capacity: everydayCapacity(battery.capacity, reserve), efficiency }),
    typical: dayTable(readings, series, zone, plan.clock),
    parts: billParts(readings, flows, schedule, zone)
  };
}

const only = (from, names) => Object.fromEntries(names.map((name) => [name, from[name]]));

// What happens at the highest rate of the month (`dear`) and while the battery is empty, for each reading: kWh the home would buy
// at that rate, how much of it the battery supplies, and its minutes; and kWh that is still bought though the battery is empty,
// at any rate and at the highest.
function closely(readings, flows, schedule, efficiency) {
  const { status } = schedule.forReadings(readings);
  const highest = STATUSES.indexOf('highest');
  const only = (values) => values.map((value, i) => (status[i] === highest ? value : 0));
  let stored = 0;
  const empty = Float64Array.from(readings.import, (bought, i) => {
    stored = Math.max(stored + flows.solarCharge[i] + flows.gridCharge[i] - (flows.delivered[i] + flows.ownStored[i]) / efficiency, 0);
    return stored < FULL ? Math.max(bought - flows.delivered[i], 0) : 0;
  });
  return { dear: only(readings.import), dearSupplied: only(flows.delivered), dearMinutes: only(Float64Array.from(readings.minutes)), empty, dearEmpty: only(empty) };
}

// The hours of the day of every calendar month of the picture: { list, known, isMissing, import, ... }. `list` has { year, month,
// from, length }, with the days of the picture that are in it. The others have a value for each hour, at (index * 24 + hour): kWh
// in each series, the minutes with readings, and whether some of the period has none then.
function monthHours(picture, more) {
  const { first, count, slots, minutes, why } = picture;
  const list = [];
  for (let day = 0; day < count; day++) {
    const { year, month } = labelParts((first + day) * DAY);
    if (list.at(-1)?.month === month && list.at(-1).year === year) list.at(-1).length++;
    else list.push({ year, month, from: day, length: 1 });
  }
  const series = { ...only(picture, ['import', 'export', ...BATTERY_FLOWS]), ...more };
  const hours = () => new Float64Array(list.length * 24);
  const found = { list, known: hours(), isMissing: new Uint8Array(list.length * 24), ...Object.fromEntries(Object.keys(series).map((name) => [name, hours()])) };
  list.forEach(({ from, length }, index) => {
    for (let cell = from * slots; cell < (from + length) * slots; cell++) {
      const at = index * 24 + Math.floor(((cell % slots) * 24) / slots);
      found.known[at] += minutes[cell];
      if (why[cell] === NO_READINGS) found.isMissing[at] = 1;
      for (const [name, values] of Object.entries(series)) found[name][at] += values[cell];
    }
  });
  return found;
}

// The days on the home's own calendar that have any of the period in them, as day numbers since 1970-01-01.
function daysOf({ start, end }, { toLocal }) {
  const first = Math.floor(toLocal(start) / DAY);
  return { first, count: Math.floor(toLocal(end - 1) / DAY) - first + 1 };
}

// The instant a local day starts. Clocks that go forward at midnight skip the label itself.
const dayStart = (zone, day) => zone.fromLocal(day * DAY)[0] ?? day * DAY - zone.offsetAt((day - 1) * DAY);

// Every day of the period with its times of day, on local clocks, as { first, count, slots, slotMinutes, minutes, why, strong, hour, ... }.
// The cell of a slot is at (day * slots + slot). It has its kWh in each series, the minutes with readings and, if there are
// none, why. When clocks go back an hour, a cell has the readings of two. A first or last day with no more than an hour or
// two of the period is left out, as that is only the file's days being on another clock. `series` has at least import and
// export.
export function drawnDays(readings, series, coverage, zoneName) {
  const zone = findZone(zoneName);
  const all = daysOf(coverage, zone);
  const isScrap = all.count > 1 && [dayStart(zone, all.first + 1) - coverage.start <= EDGE, coverage.end - dayStart(zone, all.first + all.count - 1) <= EDGE];
  const first = all.first + (isScrap[0] ? 1 : 0);
  const count = Math.max(all.first + all.count - (isScrap[1] ? 1 : 0) - first, 1);
  const slotMinutes = readings.minutes.reduce((longest, minutes) => Math.max(longest, minutes), 30);
  const slots = DAY / slotMinutes;
  const minutes = new Uint8Array(count * slots);
  const names = Object.keys(series);
  const cells = Object.fromEntries(names.map((name) => [name, new Float32Array(minutes.length)]));
  for (let i = 0; i < readings.start.length; i++) {
    const length = readings.minutes[i];
    const end = readings.start[i] + length;
    for (let at = readings.start[i]; at < end;) {
      const label = zone.toLocal(at) - first * DAY;
      const part = Math.min(end - at, slotMinutes - ((label + DAY) % slotMinutes));
      const cell = Math.floor(label / slotMinutes);
      at += part;
      if (cell < 0 || cell >= minutes.length) continue;
      for (const name of names) cells[name][cell] += (series[name][i] * part) / length;
      minutes[cell] += part;
    }
  }
  const why = new Uint8Array(minutes.length);
  for (let cell = 0; cell < why.length; cell++) {
    if (minutes[cell] > 0) continue;
    const [instant] = zone.fromLocal(first * DAY + cell * slotMinutes);
    why[cell] = instant === undefined ? SKIPPED : instant >= coverage.start && instant < coverage.end ? NO_READINGS : OUTSIDE;
  }
  const picture = { first, count, slots, slotMinutes, minutes, why, ...cells };
  return { ...picture, strong: strongest(picture), hour: mostInAnHour(picture) };
}

// kWh bought and sent in one cell of the picture, 'without' or 'with' the battery.
export function cellFlows(picture, side, cell) {
  const [bought, sent] = [picture.import[cell], picture.export[cell]];
  if (side === 'without') return [bought, sent];
  return [Math.max(bought + picture.gridCharge[cell] + picture.ownBought[cell] - picture.delivered[cell], 0), Math.max(sent - picture.solarCharge[cell] - picture.ownSolar[cell], 0)];
}

const SHARE = 0.995;
const ENOUGH = 40000; // cells to look at

// The power bought and sent, in kW, that gets the strongest colour. All but 1 in 200 cells are at or below it, as one high reading
// would make all the others pale. It is the same with and without the battery, so that the two can be compared.
function strongest(picture) {
  const { why, minutes } = picture;
  const every = Math.ceil(why.length / ENOUGH);
  const powers = [[], []];
  for (const side of picture.delivered ? ['without', 'with'] : ['without']) {
    for (let cell = 0; cell < why.length; cell += every) {
      if (why[cell] !== KNOWN) continue;
      cellFlows(picture, side, cell).forEach((value, i) => { if (value > 0) powers[i].push((value * 60) / minutes[cell]); });
    }
  }
  return powers.map((list) => list.sort((a, b) => a - b)[Math.floor(list.length * SHARE)] ?? 1);
}

// The part of the kWh in a cell to count for one hour. A cell with the readings of two hours, as clocks went back, counts
// for their average.
export const shareOf = ({ minutes, slotMinutes }, cell) => (minutes[cell] > slotMinutes ? slotMinutes / minutes[cell] : 1);

// The most kWh in any hour from the grid, `up`, and spare, `down`, so that weeks can be drawn on one scale.
function mostInAnHour(picture) {
  const each = picture.slots / 24;
  let [up, down] = [0, 0];
  for (let first = 0; first < picture.why.length; first += each) {
    let [taken, given] = [0, 0];
    for (let cell = first; cell < first + each; cell++) {
      const share = shareOf(picture, cell);
      taken += (picture.import[cell] + (picture.gridCharge?.[cell] ?? 0) + (picture.ownBought?.[cell] ?? 0)) * share;
      given += picture.export[cell] * share;
    }
    up = Math.max(up, taken);
    down = Math.max(down, given);
  }
  return { up, down };
}

// The totals of every local day: kWh bought and sent, kWh bought at the highest rate of the month (`dear`) and the cost of the
// energy, without and with the battery; the
// minutes `known`, those of the period `missing` from it, and those before the period starts or after it ends (`outside`);
// whether the battery became full in it (`full`), what it held at the end (`stored`), and what it used itself (`own`), with the
// parts of that from solar and from the grid. The cost leaves out the supply
// charge, which a battery does not change.
function eachDay(readings, coverage, zoneName, { schedule, flows, capacity, efficiency }) {
  const zone = findZone(zoneName);
  const { rate, status } = schedule.forReadings(readings);
  const highest = STATUSES.indexOf('highest');
  const { first, count } = daysOf(coverage, zone);
  const list = () => new Float64Array(count);
  const days = {
    first, count, known: list(), missing: list(), outside: list(), stored: list(), full: new Uint8Array(count), gridCharge: list(), ownSolar: list(), ownBought: list(), own: list(),
    without: { import: list(), export: list(), dear: list(), cost: list() }, with: { import: list(), export: list(), dear: list(), cost: list() }
  };
  for (let day = 0; day < count; day++) {
    const [start, end] = [dayStart(zone, first + day), dayStart(zone, first + day + 1)];
    const inside = Math.min(end, coverage.end) - Math.max(start, coverage.start);
    days.outside[day] = end - start - inside;
    days.missing[day] = inside;
  }
  let stored = 0;
  let last = 0; // the day of the last reading so far
  for (let i = 0; i < readings.start.length; i++) {
    const length = readings.minutes[i];
    const end = readings.start[i] + length;
    const wasFull = stored > capacity - FULL;
    stored += flows.solarCharge[i] + flows.gridCharge[i];
    const fills = !wasFull && stored > capacity - FULL;
    stored -= (flows.delivered[i] + flows.ownStored[i]) / efficiency;
    // An interval that runs past midnight is shared between the two days by time.
    for (let at = readings.start[i]; at < end;) {
      const label = zone.toLocal(at) - first * DAY;
      const day = Math.floor(label / DAY);
      const part = Math.min(end - at, DAY - (label % DAY));
      const share = part / length;
      days.missing[day] -= part;
      days.known[day] += part;
      days.gridCharge[day] += flows.gridCharge[i] * share;
      days.ownSolar[day] += flows.ownSolar[i] * share;
      days.ownBought[day] += flows.ownBought[i] * share;
      days.own[day] += (flows.ownSolar[i] + flows.ownBought[i] + flows.ownStored[i]) * share;
      if (fills && at === readings.start[i]) days.full[day] = 1;
      for (; last < day; last++) days.stored[last + 1] = days.stored[last];
      days.stored[day] = stored;
      for (const [totals, from] of [[days.without, readings], [days.with, flows]]) {
        totals.import[day] += from.import[i] * share;
        totals.export[day] += from.export[i] * share;
        if (status[i] === highest) totals.dear[day] += from.import[i] * share;
        totals.cost[day] += (from.import[i] * rate[i] - from.export[i] * schedule.exportRate) * share;
      }
      at += part;
    }
  }
  for (; last + 1 < count; last++) days.stored[last + 1] = days.stored[last];
  return days;
}

// The totals of some days in a row, and what the battery saved in them: the difference in the cost of energy, from the
// readings and rates of those days. Nothing is taken off for wear, and nothing is made up for missing readings. `missing`
// counts the minutes outside the period too, unless they are only the hour or two of another clock. `gained` is how much
// more the battery holds at the end of them than at the start.
export function daysTogether(days, start, length = WEEK) {
  const last = Math.min(start + length, days.count);
  const total = (list) => {
    let sum = 0;
    for (let day = start; day < last; day++) sum += list[day];
    return sum;
  };
  let outside = 0;
  for (let day = start; day < last; day++) if (days.outside[day] > EDGE) outside += days.outside[day];
  const flowsOf = (side) => ({ import: total(side.import), export: total(side.export), dear: total(side.dear), cost: total(side.cost) });
  const [without, withIt] = [flowsOf(days.without), flowsOf(days.with)];
  return {
    start, length: last - start, without, with: withIt, gridCharge: total(days.gridCharge), ownSolar: total(days.ownSolar), own: total(days.own), fullDays: total(days.full),
    known: total(days.known), missing: total(days.missing) + outside, gained: days.stored[last - 1] - (days.stored[start - 1] ?? 0),
    saved: without.cost - withIt.cost
  };
}

// The parts of the annual bill, without and with the battery, as { kind, name, rate, without, with }. `kind` is 'rate' for
// a named rate, 'other' for all other times, 'supply' or 'credit', which is negative. They are made annual in the same way
// as the bill, and add up to it.
export function billParts(readings, flows, schedule, zone) {
  const { monthIndex, daysOfData } = readCalendar(readings, findZone(zone));
  const { rate } = schedule.forReadings(readings);
  const { names, index } = schedule.namesFor(readings);
  const parts = names.map((name) => ({ kind: name === null ? 'other' : 'rate', name, rates: new Set() }));
  const credit = { kind: 'credit', name: null, rates: new Set([schedule.exportRate]) };
  for (let i = 0; i < rate.length; i++) parts[index[i]].rates.add(rate[i]);
  for (const [side, from] of [['without', readings], ['with', flows]]) {
    const costs = parts.map(() => new Array(12).fill(0));
    const earned = new Array(12).fill(0);
    for (let i = 0; i < rate.length; i++) {
      costs[index[i]][monthIndex[i]] += from.import[i] * rate[i];
      earned[monthIndex[i]] += from.export[i] * schedule.exportRate;
    }
    parts.forEach((part, n) => { part[side] = annualTotal(costs[n], daysOfData); });
    credit[side] = 0 - annualTotal(earned, daysOfData);
  }
  const supply = schedule.supplyPerDay * DAYS_IN_YEAR;
  const [other, ...named] = parts;
  return [...named, other].filter(({ rates }) => rates.size > 0)
    .concat({ kind: 'supply', name: null, rates: new Set(), without: supply, with: supply }, credit)
    .map(({ kind, name, rates, ...sums }) => ({ kind, name, rate: rates.size === 1 ? [...rates][0] : null, ...sums }));
}
