// What the two answers about daylight saving would mean for the hours of a plan, as strips of a day in winter and in
// summer. `app` is described in main.js.

import { DAY, timeZone, toLabel } from '../time.js';
import { el } from './dom.js';
import { frame, rect, text, textWidth } from './draw.js';
import { clockTime, duration, list } from './format.js';
import { describeDays, groupName } from './plan-entry.js';
import { OTHER, partsOfDay } from './paint.js';
import { daylightSaving } from './places.js';

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const HEIGHT = 24;

// A day with every time later by some minutes. What is moved past midnight comes from the day before.
function partsLater(plan, day, month, shift) {
  const moved = [...partsOfDay(plan, (day + 6) % 7, month).map((part) => ({ ...part, from: part.from - DAY + shift, to: part.to - DAY + shift })),
    ...partsOfDay(plan, day, month).map((part) => ({ ...part, from: part.from + shift, to: part.to + shift }))];
  const parts = [];
  for (const { from, to, ...rest } of moved) {
    const part = { ...rest, from: Math.max(from, 0), to: Math.min(to, DAY) };
    if (part.from >= part.to) continue;
    if (parts.at(-1)?.ids.join() === part.ids.join()) parts.at(-1).to = part.to;
    else parts.push(part);
  }
  return parts;
}

// { days, shift, winter, same, later }: the hours of one day in winter, and in summer if they stay the same on the clock
// or come later by `shift` minutes. `days` are those with these hours, or null if every day has them. null without hours.
export function clockChange(plan, zone, year = new Date().getFullYear()) {
  const { offsetAt } = timeZone(zone);
  const isSouth = offsetAt(toLabel(year, 1, 1)) > offsetAt(toLabel(year, 7, 1));
  const [summer, winter] = isSouth ? [1, 7] : [7, 1];
  const shift = daylightSaving(zone, year);
  const strips = (day) => ({ winter: partsOfDay(plan, day, winter), same: partsOfDay(plan, day, summer), later: partsLater(plan, day, summer, shift) });
  const day = WEEK.find((one) => [winter, summer].some((month) => partsOfDay(plan, one, month).some(({ id }) => id !== OTHER)));
  if (day === undefined) return null;
  const shown = strips(day);
  const days = WEEK.filter((one) => JSON.stringify(strips(one)) === JSON.stringify(shown));
  return { ...shown, shift, days: days.length === 7 ? null : days };
}

// "3 to 9 pm", or "11 am to 3 pm".
export function shortHours(from, to) {
  if (from === 0 && to === DAY) return 'all day';
  const [first, last] = [clockTime(from), clockTime(to)];
  return `${first.slice(-2) === last.slice(-2) && from < to ? first.slice(0, -3) : first} to ${last}`;
}

// `nameOf` gives the class for a rate.
export function drawClockStrip(node, width, parts, nameOf) {
  const x = (minutes) => (minutes / DAY) * width;
  const shapes = [rect(0, 0, width, HEIGHT, 'paint-other', { rx: 5 })];
  const labels = [];
  const isFree = (part) => part?.id === OTHER;
  const taken = new Set();
  parts.forEach((part, i) => {
    if (isFree(part)) return;
    shapes.push(rect(x(part.from), 0, x(part.to - part.from) - (isFree(parts[i + 1]) || !parts[i + 1] ? 0 : 2), HEIGHT, nameOf(part.id), { rx: 5 }));
    const words = shortHours(part.from, part.to);
    const needed = textWidth(words) * 0.95 + 8;
    const room = (one) => (isFree(one) && !taken.has(one) ? x(one.to - one.from) : 0);
    const [before, after] = [parts[i - 1], parts[i + 1]];
    if (x(part.to - part.from) >= needed) labels.push(text(x((part.from + part.to) / 2), 16.5, 'middle', words, `on ${nameOf(part.id)}`));
    // Beside it where it is too narrow for its hours.
    else if (room(before) >= needed) { labels.push(text(x(part.from) - 6, 16.5, 'end', words, 'beside')); taken.add(before); }
    else if (room(after) >= needed) { labels.push(text(x(part.to) + 6, 16.5, 'start', words, 'beside')); taken.add(after); }
  });
  frame(node, width, HEIGHT, shapes, labels);
}

// The same in words.
function hoursText(plan, parts) {
  const texts = plan.groups.flatMap((group, index) => {
    const own = parts.filter(({ ids }) => ids.includes(group.id));
    return own.length > 0 ? [`${groupName(group, index)} ${list(own.map(({ from, to }) => (from === 0 && to === DAY ? 'all day' : `${clockTime(from)} to ${clockTime(to)}`)))}`] : [];
  });
  return texts.length > 0 ? texts.join('; ') : 'no painted hours';
}

export function clockPicture(plan, change, kind, nameOf) {
  const strip = (name, parts) => [el('span', { class: 'season' }, name), el('span', { class: 'chart', draw: (node, width) => drawClockStrip(node, width, parts, nameOf) })];
  return [
    el('span', { class: 'strips', 'aria-hidden': 'true' }, strip('Winter', change.winter), strip('Summer', change[kind])),
    el('span', { class: 'hidden-visually' }, `Winter: ${hoursText(plan, change.winter)}. Summer: ${hoursText(plan, change[kind])}. `)
  ];
}

export const laterText = ({ shift }) => (shift === 60 ? 'an hour' : duration(shift));
export const daysText = ({ days }) => (days ? `The pictures show ${describeDays(days)}. ` : '');
