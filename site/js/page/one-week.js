// One week of an answer, hour by hour. `picture` and `days` are from examineBattery() in detail.js.

import { daysTogether, EDGE, KNOWN, NO_READINGS, OUTSIDE, shareOf } from '../detail.js';
import { DAY, labelParts, timeZone } from '../time.js';
import { exactMoney } from './answer-words.js';
import { gaps, runs, steps } from './chart-parts.js';
import { svg } from './dom.js';
import { frame, line, rect, text } from './draw.js';
import { shortDay } from './format.js';
import { table } from './forms.js';
import { nameHours } from './report-data.js';

const HOURS = ['home', 'supplied', 'charged', 'ownBought', 'sent', 'stored', 'ownSolar'];

// kWh in each hour of some days: lists of what the home still buys, what the battery supplies and takes from the grid, and
// what is still sent and stored; what the battery uses itself, bought and from solar; and whether there are no readings. The
// hour or two that another clock leaves out of a day do not count as that. An hour that comes twice, as clocks go back, has the average of the two.
export function weekHours(picture, start, length) {
  const { slots, why } = picture;
  const each = slots / 24;
  const found = { ...Object.fromEntries(HOURS.map((name) => [name, new Array(length * 24).fill(0)])), isMissing: new Array(length * 24).fill(false) };
  const outside = Array.from({ length }, (_, i) => why.subarray((start + i) * slots, (start + i + 1) * slots).filter((reason) => reason === OUTSIDE).length * picture.slotMinutes);
  for (let hour = 0; hour < length * 24; hour++) {
    const isAbsent = (reason) => reason === NO_READINGS || (reason === OUTSIDE && outside[Math.floor(hour / 24)] > EDGE);
    let known = false;
    for (let cell = (start * 24 + hour) * each; cell < (start * 24 + hour + 1) * each; cell++) {
      if (why[cell] === KNOWN) known = true;
      else if (isAbsent(why[cell])) found.isMissing[hour] = true;
      const share = shareOf(picture, cell);
      found.home[hour] += Math.max(picture.import[cell] - picture.delivered[cell], 0) * share;
      found.supplied[hour] += picture.delivered[cell] * share;
      found.charged[hour] += picture.gridCharge[cell] * share;
      found.sent[hour] += Math.max(picture.export[cell] - picture.solarCharge[cell] - picture.ownSolar[cell], 0) * share;
      found.stored[hour] += picture.solarCharge[cell] * share;
      found.ownBought[hour] += picture.ownBought[cell] * share;
      found.ownSolar[hour] += picture.ownSolar[cell] * share;
    }
    if (known) found.isMissing[hour] = false;
  }
  return found;
}

// The quarter hours of some days, on local clocks, in which the rate is the highest of its month: { bands, name }, with
// [first, length] runs in `bands` and what to call them in `name`.
export function peakQuarters(schedule, zoneName, first, length) {
  const zone = timeZone(zoneName);
  const names = new Set();
  const bands = runs(Array.from({ length: length * 96 }, (_, i) => {
    const [instant] = zone.fromLocal(first * DAY + i * 15);
    const isHighest = instant !== undefined && schedule.statusAt(instant) === 'highest';
    if (isHighest) names.add(schedule.nameAt(instant));
    return isHighest;
  }));
  return { bands, name: nameHours(names).hours };
}

export function drawWeek(node, width, { hours, scale, peaks, first, length }) {
  const [top, tall] = [4, 250];
  const step = width / (length * 24);
  const room = tall / (scale.up + scale.down || 1);
  const base = top + scale.up * room;
  const path = (names, down, name) => svg('path', {
    d: steps(hours.home.map((_, hour) => names.reduce((sum, one) => sum + hours[one][hour], 0) * room), base, { step, down }), class: name
  });
  const day = width / length;
  const nameDay = ({ weekday, day: date }) => (day < 36 ? String(date) : shortDay(weekday));
  frame(node, width, top + tall + 26,
    peaks.bands.map(([at, size]) => rect((at / 4) * step, top, (size / 4) * step, tall, 'peak')),
    path(['home', 'supplied', 'charged', 'ownBought'], false, 'is-own'), path(['home', 'supplied', 'charged'], false, 'is-charged'), path(['home', 'supplied'], false, 'is-supplied'), path(['home'], false, 'is-bought'),
    path(['sent', 'stored', 'ownSolar'], true, 'is-own'), path(['sent', 'stored'], true, 'is-stored'), path(['sent'], true, 'is-sent'),
    gaps(runs(hours.isMissing).map(([at, size]) => [at * step, size * step]), top, tall), line(0, base, width, base, 'base'),
    Array.from({ length }, (_, i) => text(day * (i + 0.5), top + tall + 20, 'middle', nameDay(labelParts((first + i) * DAY)))));
}

export function weekTable(days, start, length, symbol) {
  return table({
    label: 'Each day of this week', head: ['Day', 'Bought without battery', 'Bought with battery', 'Sent without battery', 'Sent with battery', 'Saved'],
    rows: Array.from({ length }, (_, i) => {
      const { without, with: withIt, saved, known: minutes, missing } = daysTogether(days, start + i, 1);
      const label = (days.first + start + i) * DAY;
      const known = minutes > 60;
      return [`${shortDay(labelParts(label).weekday)} ${labelParts(label).day}${missing > 0 ? ' (part missing)' : ''}`,
        ...[without.import, withIt.import, without.export, withIt.export].map((value) => (known ? `${value.toFixed(1)} kWh` : 'No readings')), known ? exactMoney(saved, symbol) : 'No readings'];
    })
  });
}
