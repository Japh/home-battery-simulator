// Several quotes on one chart: each starts behind by its price and climbs as it saves. Drawn with draw.js.

import { svg } from './dom.js';
import { frame, line, px, rect, text, textWidth } from './draw.js';
import { capitalise, money, payback, warranty } from './format.js';
import { ticks } from './report-data.js';
import { describeSavings, yearMarks } from './savings-chart.js';

const [TOP, BELOW, GAP] = [26, 26, 16]; // px above and below the lines, and between their ends and their labels
const WIDE = 620; // px, with room for names at the ends of the lines

const ENDS = 'Warranties end';

export const letterOf = (index) => String.fromCharCode(65 + index);

const cut = (name, most) => (name.length > most ? `${name.slice(0, most - 1).trimEnd()}…` : name);

// What to draw for quotes in the order they were entered: { lines, years, shared }. Each line has { quote, index, letter, name,
// left(year), until, paid, warrantyYears, words, short, ends }, where left() is what the quote is ahead by after some years, until when
// that becomes 0 or null for never, and paid the same if it is within the years drawn. `shared` is the warranty of all of them in years, or null if they differ.
export function describeQuoteLines(quotes, symbol) {
  const lines = quotes.map((quote, index) => {
    const { price, warrantyYears, years, savings, ends } = describeSavings(quote, symbol);
    const { payback: until } = quote.strategies[quote.best];
    const isLate = until === null || until > warrantyYears;
    const short = until === null ? 'Never pays for itself' : isLate ? `Would take ${payback(until)}` : capitalise(payback(until));
    const words = isLate ? short : `Pays for itself in ${payback(until)}`;
    return { quote, index, letter: letterOf(index), name: quote.name, left: (year) => savings(year) - price, until, warrantyYears, years, words, short, ends };
  });
  const [{ warrantyYears }] = lines;
  const years = Math.max(...lines.map((one) => one.years));
  for (const one of lines) one.paid = one.until !== null && one.until <= years ? one.until : null;
  return { lines, years, shared: lines.every((one) => one.warrantyYears === warrantyYears) ? warrantyYears : null };
}

export const quoteLinesLabel = ({ lines }) => `How far ahead or behind each quote leaves you, year by year. ${lines.map(({ name, words, warrantyYears, ends }) =>
  `${name}: ${words.charAt(0).toLowerCase()}${words.slice(1)}, and ${ends} when its warranty ends after ${warranty(warrantyYears)}.`).join(' ')}`;

// Places boxes of one height as near as they can be to where they want to be, from top to bottom without touching.
export function spread(wanted, height, low, high) {
  const order = wanted.map((at, i) => [at, i]).sort(([a, i], [b, j]) => a - b || i - j);
  const placed = [];
  let next = low;
  for (const [at, i] of order) {
    placed.push([Math.max(at - height / 2, next), i]);
    next = placed.at(-1)[0] + height;
  }
  let limit = high;
  for (const one of placed.toReversed()) {
    one[0] = Math.min(one[0], limit - height);
    limit = one[0];
  }
  const tops = [];
  for (const [top, i] of placed) tops[i] = top;
  return tops;
}

// Where everything goes, in px. `end` is the middle of the words over the end of the warranties, or null if there is no room. The names have a place of their own to the right of the lines, and the amounts one to
// the left, so nothing written can cover a line.
export function layOutQuotes({ lines, years, shared }, width, symbol) {
  const isWide = width >= WIDE;
  const plot = isWide ? 400 : 330;
  const bottom = TOP + plot;
  const values = lines.flatMap(({ left }) => Array.from({ length: years + 1 }, (_, year) => left(year))); // a line can fall again at the end
  const edge = Math.max((Math.max(...values, 0) - Math.min(...values, 0)) * 0.03, 1);
  const [low, high] = [Math.min(...values, 0) - edge, Math.max(...values, 0) + edge];
  const marks = ticks(low, high, 6).filter((mark) => mark >= low && mark <= high);
  const names = marks.map((mark) => (mark === 0 ? 'Even' : `${mark > 0 ? '+' : ''}${money(mark, symbol)}`));
  const from = Math.max(...names.map(textWidth), textWidth('Behind')) + 12;
  const to = width - GAP - (isWide ? 210 : 26);
  const x = (year) => from + (year / years) * (to - from);
  const y = (value) => TOP + ((high - value) / (high - low)) * plot;
  const size = { width: width - to - GAP, height: isWide ? 42 : 26 };
  const tops = spread(lines.map(({ left }) => y(left(years))), size.height, TOP - 8, bottom + 8);
  const half = textWidth(ENDS) / 2 + 4;
  const end = shared !== null && to - half - half >= Math.max(textWidth('Ahead') + 8, from) ? Math.min(Math.max(x(shared), from + half), to - half) : null;
  return { isWide, end, from, to, bottom, x, y, marks: marks.map((mark, i) => ({ at: y(mark), name: names[i], value: mark })), labels: tops.map((top) => ({ x: to + GAP, y: top, ...size })) };
}

export function drawQuotes(node, width, chart, symbol, marked) {
  const { lines, years, shared } = chart;
  const at = layOutQuotes(chart, width, symbol);
  const { from, to, bottom, x, y } = at;
  const path = ({ left }, first, last) => Array.from({ length: 61 }, (_, i) => first + ((last - first) * i) / 60)
    .map((year, i) => `${i ? 'L' : 'M'}${px(x(year))} ${px(y(left(year)))}`).join('');
  const isMarked = ({ quote }) => marked.includes(quote.id);
  const diamond = (cx, cy) => svg('path', { d: `M${px(cx - 7)} ${px(cy)}L${px(cx)} ${px(cy - 7)}L${px(cx + 7)} ${px(cy)}L${px(cx)} ${px(cy + 7)}Z`, class: 'ends' });
  frame(node, width, bottom + BELOW,
    rect(from, TOP, to - from, y(0) - TOP, 'ahead-area'),
    at.marks.map(({ at: height, name, value }) => [line(from, height, to, height, value === 0 ? 'base' : 'grid'), text(from - 8, height + 5, 'end', name, value === 0 ? 'strong' : null)]),
    text(0, 12, 'start', 'Ahead', 'strong'), text(0, bottom + 21, 'start', 'Behind', 'strong'),
    text(from, bottom + 21, 'start', 'Today'),
    yearMarks(years, to - from).filter((year) => x(year) - from > 72).map((year) => text(x(year), bottom + 21, x(year) > to - 28 ? 'end' : 'middle', warranty(year))),
    shared !== null && [line(x(shared), TOP, x(shared), bottom, 'warranty-end'), at.end && text(at.end, 14, 'middle', ENDS, 'strong')],
    lines.map((one) => svg('g', { class: `quote-line quote-${one.index + 1}${isMarked(one) ? ' marked' : ''}` },
      svg('path', { d: path(one, one.warrantyYears, years), class: 'later' }), svg('path', { d: path(one, 0, one.warrantyYears) }))),
    lines.map((one, i) => {
      const box = at.labels[i];
      const middle = box.y + box.height / 2;
      const end = y(one.left(years));
      return svg('g', { class: `quote-line quote-${one.index + 1}` },
        svg('path', { d: `M${px(to)} ${px(end)}L${px(box.x - 2)} ${px(middle)}`, class: 'leader' }),
        shared === null && diamond(x(one.warrantyYears), y(one.left(one.warrantyYears))),
        one.paid !== null && svg('circle', { cx: px(x(one.paid)), cy: px(y(0)), r: 6, class: 'crossing' }),
        rect(box.x, middle - 11, 22, 22, 'letter-box', { rx: 6 }), text(box.x + 11, middle + 5, 'middle', one.letter, 'letter'),
        at.isWide && [text(box.x + 30, middle - 4, 'start', cut(one.name, 21), 'strong'), text(box.x + 30, middle + 13, 'start', one.short)]);
    }));
  return at;
}

// The same by year, for a table: [year, ahead or behind with each quote].
export const quotesByYear = ({ lines, years }) => Array.from({ length: years + 1 }, (_, year) => [year, ...lines.map(({ left }) => left(year))]);
