// The savings added up year by year, against the price. Drawn with draw.js.

import { endOf, savedAfter } from '../results.js';
import { svg } from './dom.js';
import { frame, line, px, rect, text } from './draw.js';
import { money, payback, shownDollars, warranty } from './format.js';
import { balanceText } from './verdict-words.js';
import { lengthText } from './warranty-words.js';

const boxWidth = (content) => content.length * 8; // of bold text at 14px, a little generous
const LINE = 18; // px from one line of text to the next
const PARTS = 60; // of the curve
const ALIKE = 0.01; // of the first year's savings; years that differ by no more are about the same

// What to draw for a quote: { years, end, lasts, price, paid, savings, ends }. The warranty ends after `end` years, which `lasts` says in words. `savings` gives the total after some
// years, and `paid` when it reaches the price, or null if that is never or more than 25 years away and after the warranty.
export function describeSavings(quote, symbol) {
  const figures = quote.strategies[quote.best];
  const { payback: until } = figures;
  const { price, warrantyYears } = quote;
  const paid = until !== null && (until <= 25 || until <= warrantyYears) ? until : null;
  return {
    price, end: endOf(quote, figures), lasts: lengthText(quote), paid, years: Math.ceil(Math.max(warrantyYears * 1.5, (paid ?? 0) * 1.1, warrantyYears + 1)),
    savings: (years) => savedAfter(years, figures), ends: balanceText(quote, figures, symbol)
  };
}

export function savingsLabel({ price, lasts, paid, ends }, until, symbol) {
  const reach = paid !== null ? `They reach the price of ${money(price, symbol)} after ${payback(paid)}.`
    : until === null ? `They never reach the price of ${money(price, symbol)}.` : `They would take ${payback(until)} to reach the price of ${money(price, symbol)}.`;
  return `What the battery saves, added up year by year. ${reach} When the warranty ends after ${lasts}, you are ${ends}.`;
}

// What is saved in the first year, and in the last one of the warranty unless that is about the same all the time.
export function savingsNote(quote, symbol) {
  const figures = quote.strategies[quote.best];
  const years = figures.savingsByYear.slice(0, Math.ceil(endOf(quote, figures)));
  const [first, last] = [shownDollars(years[0]), shownDollars(years.at(-1))];
  const saved = (dollars, when) => (dollars < 0 ? `${money(-dollars, symbol)} added to your bills ${when}` : `${money(dollars, symbol)} ${when}`);
  const start = saved(first, 'in the first year');
  if (years.length === 1) return `${start}.`;
  if (years.every((one) => one === years[0])) return `${start}, and the same in every other year.`;
  if (years.every((one) => Math.abs(one - years[0]) <= Math.max(1, Math.abs(years[0]) * ALIKE))) return `${start}, and about the same in every year of the warranty.`;
  return `${start} and ${saved(last, `in year ${years.length}`)}, as the battery wears.`;
}

const overlap = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);

// The first place for a label that covers nothing, or the one that covers the least. `taken` has [box, how bad] pairs.
function place(places, taken) {
  const cost = (box) => taken.reduce((sum, [other, weight]) => sum + (overlap(box, other) ? weight : 0), 0);
  return places.reduce((best, box) => (cost(box) < cost(best) ? box : best));
}

// Where everything goes, in px. No label covers another, whatever the price, payback and warranty.
export function layOut(chart, width, symbol) {
  const { price, end, years, savings, paid, ends } = chart;
  const [top, plot] = [6, width < 480 ? 270 : 320];
  const totals = Array.from({ length: PARTS + 1 }, (_, i) => savings((i / PARTS) * years)); // they can fall again at the end
  const high = Math.max(price, ...totals, 1) * 1.06;
  const low = Math.min(...totals, 0) * 1.06;
  const x = (year) => (year / years) * width;
  const y = (value) => top + ((high - value) / (high - low)) * plot;
  const bottom = top + plot;
  const at = { x: x, y, bottom, width, base: y(0), price: y(price), post: x(end), points: [] };
  for (const [i, total] of totals.entries()) at.points.push([x((i / PARTS) * years), y(total)]);

  const curve = at.points.map(([left, height]) => [{ x: left - 3, y: height - 3, width: 6, height: 6 }, 1]);
  const lines = [[{ x: 0, y: at.price - 2, width, height: 4 }, 10], [{ x: 0, y: at.base - 2, width, height: 4 }, 10]];
  const within = (box) => ({ ...box, x: Math.max(0, Math.min(box.x, width - box.width)) });
  const taken = [...curve, ...lines];
  const add = (box) => {
    taken.push([box, 100]);
    return box;
  };
  if (paid !== null) {
    at.dot = [x(paid), at.price];
    const words = paid < 0.95 ? 'Paid back within a year' : paid > 25 ? 'Paid back after 25 years' : `Paid back, ${payback(paid)}`;
    const content = boxWidth(words) + 18 <= width ? words : 'Paid back';
    const size = { content, width: boxWidth(content) + 18, height: 28 };
    const middle = at.dot[0] - size.width / 2;
    at.pill = add(place([within({ ...size, x: middle, y: at.price + 16 }), within({ ...size, x: middle, y: at.price - 44 })]
      .filter((box) => box.y >= 0 && box.y + box.height <= bottom).concat(within({ ...size, x: middle, y: Math.max(at.price - 44, 0) })), taken));
    add({ x: at.dot[0] - 11, y: at.price - 11, width: 22, height: 22 });
  }
  const named = { content: `Price ${money(price, symbol)}`, height: LINE };
  named.width = boxWidth(named.content);
  const beside = [6, width - named.width - 4];
  const rows = [at.price - 6 - LINE, at.price + 6]; // on a narrow chart, also over or under the pill
  if (at.pill) rows.push(at.pill.y - 4 - LINE, at.pill.y + at.pill.height + 4);
  at.name = add(place(rows.filter((above) => above >= 0 && above + LINE <= bottom + 1)
    .flatMap((above) => beside.map((left) => ({ ...named, x: left, y: above }))), taken));
  const size = { lines: ['Warranty ends', ends], width: Math.max(boxWidth('Warranty ends'), boxWidth(ends)), height: 2 * LINE };
  const heights = [top, bottom - size.height - 6, top + plot / 2 - LINE, top + plot / 4, top + (plot * 5) / 8];
  at.ends = place(heights.flatMap((from) => [at.post + 8, at.post - 8 - size.width]
    .filter((left) => left >= 0 && left + size.width <= width).map((left) => ({ ...size, x: left, y: from })))
    .concat(heights.map((from) => within({ ...size, x: at.post + 8, y: from }))), taken);
  return at;
}

// The years to name along the bottom, between "Today" and the end.
export function yearMarks(years, width) {
  const step = [1, 2, 5, 10, 20].find((one) => (one / years) * width >= 90) ?? 20;
  return Array.from({ length: Math.floor(years / step) }, (_, i) => (i + 1) * step);
}

export function drawSavings(node, width, chart, symbol) {
  const at = layOut(chart, width, symbol);
  const { end, years, savings } = chart;
  const curve = (from, to) => Array.from({ length: PARTS + 1 }, (_, i) => from + ((to - from) * i) / PARTS)
    .map((year, i) => `${i ? 'L' : 'M'}${px(at.x(year))} ${px(at.y(savings(year)))}`).join('');
  const shapes = [
    rect(0, 6, at.post, at.bottom - 6, 'in-warranty'),
    svg('path', { d: `${curve(0, end)}V${px(at.base)}H0Z`, class: 'saved-area' }),
    line(at.post, 6, at.post, at.bottom, 'warranty-end'), line(0, at.base, width, at.base, 'base'),
    svg('path', { d: curve(end, years), class: 'saved-later' }), svg('path', { d: curve(0, end), class: 'saved-line' }),
    line(0, at.price, width, at.price, 'price-line'),
    at.dot && svg('circle', { cx: px(at.dot[0]), cy: px(at.dot[1]), r: 8, class: 'paid-dot' }),
    text(at.name.x, at.name.y + 14, 'start', at.name.content, 'strong over'),
    at.ends.lines.map((content, i) => text(at.ends.x, at.ends.y + 14 + i * LINE, 'start', content, i === 0 ? 'strong over' : 'dark over')),
    at.pill && [rect(at.pill.x, at.pill.y, at.pill.width, at.pill.height, 'pill-box', { rx: 8 }), text(at.pill.x + at.pill.width / 2, at.pill.y + 19, 'middle', at.pill.content, 'on-pill')],
    text(0, at.bottom + 20, 'start', 'Today'),
    yearMarks(years, width).map((year) => {
      const middle = at.x(year);
      return text(middle, at.bottom + 20, middle > width - 28 ? 'end' : 'middle', warranty(year));
    })
  ];
  frame(node, width, at.bottom + 26, shapes);
}

// The same by year, for a table: [year, saved in it, total so far], up to the end of the chart.
export const savingsByYear = ({ years, savings }) => Array.from({ length: years }, (_, i) => [i + 1, savings(i + 1) - savings(i), savings(i + 1)]);
