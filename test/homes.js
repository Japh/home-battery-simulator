// Homes, plans and batteries invented from a number, for the tests that check many of them.

import { DAY, labelParts, timeZone, toLabel } from '../site/js/time.js';
import { period, planOf, readingsFrom } from './helpers.js';

const ZONES = ['Australia/Sydney', 'Australia/Hobart', 'Australia/Brisbane', 'Australia/Lord_Howe', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'UTC'];
const WEEKDAYS = [1, 2, 3, 4, 5];

export function randomFrom(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (low, high) => low + next() * (high - low);
  return { next, between, whole: (low, high) => Math.floor(between(low, high + 1)), pick: (list) => list[Math.floor(next() * list.length)], chance: (odds) => next() < odds };
}

function inventPlan({ pick, chance, between }) {
  const cents = (low, high) => Math.round(between(low, high)) / 100;
  const rest = { clock: pick(['local', 'standard']), exportRate: chance(0.2) ? 0 : chance(0.15) ? 0.35 : cents(2, 12) };
  const [low, middle, high] = [cents(8, 18), cents(19, 30), cents(31, 60)];
  const kinds = {
    flat: () => planOf(middle, [], rest),
    peak: () => planOf(low, [period(high, 15, 21, { name: 'Peak' })], rest),
    seasons: () => planOf(low, [period(high, 15, 21, { name: 'Peak', months: [12, 1, 2] }), period(middle, 16, 20, { name: 'Shoulder', months: [6, 7, 8] })], rest),
    night: () => planOf(high, [period(low, 22, 6, { name: 'Night' })], rest),
    twoNames: () => planOf(low, [period(high, 6, 9, { name: 'Morning peak' }), period(high, 17, 21, { name: 'Evening peak' })], rest),
    weekdays: () => planOf(middle, [period(high, 14, 20, { name: 'Peak', days: WEEKDAYS }), period(low, 0, 6, { name: 'Off-peak' })], rest),
    window: () => planOf(middle, [period(cents(2, 8), 11, 14, { name: 'Midday' }), period(high, 16, 21, { name: 'Peak' })], rest),
    twoWindows: () => planOf(low, [period(middle, 6, 10, { name: 'Shoulder' }), period(high, 15, 21, { name: 'Peak' })], rest),
    late: () => planOf(low, [period(high, 20, 2, { name: 'Peak', days: [5, 6] })], rest),
    onlySeason: () => planOf(low, [period(high, 0, 24, { name: 'Winter', months: [6, 7, 8] })], rest)
  };
  return kinds[pick(Object.keys(kinds))]();
}

export function inventHome(seed) {
  const random = randomFrom(seed);
  const { pick, chance, between, whole } = random;
  const zone = pick(ZONES);
  const step = chance(0.6) ? 30 : pick(zone === 'Australia/Lord_Howe' ? [5, 15] : [5, 15, 60]); // clocks move by half an hour there
  const clock = timeZone(zone);
  const start = clock.fromLocal(toLabel(2023, whole(1, 12), whole(1, 28)))[0];
  const count = (step < 30 ? whole(20, step * 8) : chance(0.6) ? 365 : whole(20, 430)) * (DAY / step); // short ones take less time to check
  const [base, evening, morning, winterUse] = [between(0, 0.4), between(0, 3), between(0, 1.5), between(0, 2)];
  const [sun, tilt] = [chance(0.2) ? 0 : between(0.2, 6), between(0, 0.9)];
  const isSouth = zone.startsWith('Australia');
  const away = chance(0.3) ? whole(0, 300) : -1; // a fortnight with nothing used
  const [imports, exports] = [[], []];
  for (let i = 0; i < count; i++) {
    const { month, minuteOfDay } = labelParts(clock.toLocal(start + i * step));
    const hour = minuteOfDay / 60;
    const summer = Math.cos(((month - 1) / 6) * Math.PI) * (isSouth ? 1 : -1); // 1 in the middle of summer, -1 in winter
    const day = Math.floor((i * step) / DAY);
    const isAway = away >= 0 && day >= away && day < away + 14;
    const need = isAway ? 0 : (base + (hour >= 17 && hour < 22 ? evening : 0) + (hour >= 6 && hour < 9 ? morning : 0)) * (1 + winterUse * (1 - summer) / 2) * between(0.6, 1.4);
    const made = hour > 7 && hour < 17 ? sun * Math.sin(((hour - 7) / 10) * Math.PI) * (1 + tilt * summer) * between(0.1, 1) : 0;
    imports.push((Math.max(need - made, 0) * step) / 60);
    exports.push((Math.max(made - need, 0) * step) / 60);
  }
  let readings = readingsFrom(start, step, imports, exports);
  if (chance(0.35)) {
    const holes = Array.from({ length: whole(1, 3) }, () => { const from = start + whole(0, count - 1) * step; return [from, from + whole(1, (DAY / step) * 30) * step]; });
    const wanted = (_, i) => i === 0 || i === count - 1 || !holes.some(([from, to]) => readings.start[i] >= from && readings.start[i] < to);
    readings = Object.fromEntries(Object.entries(readings).map(([name, values]) => [name, values.filter(wanted)]));
  }
  return {
    zone, step, readings, plan: inventPlan(random), battery: { capacity: pick([0.3, 4, 10, 15, 60]), power: pick([0.5, 3, 8]) },
    efficiency: pick([0.75, 0.9, 1]), price: pick([500, 6000, 15000]),
    ownUse: pick([0, 20, 50, 1000]), reserve: pick([0, 0, 0.2, 0.5, 1])
  };
}
