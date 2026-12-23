// The charts of the answer, made with draw.js.

import { svg } from './dom.js';
import { frame, line, px, rect, text, textWidth } from './draw.js';
import { money, MONTHS, percent, shortMonth } from './format.js';
import { axisYears, rulerBar, ticks } from './report-data.js';

const RULER_BAR = 18; // px

function rulerShapes(row, years, width, top) {
  const { end, paid, ahead, still, isOpen } = rulerBar(row, years, width);
  const shapes = [rect(0, top, paid, RULER_BAR, 'paid')];
  if (ahead) shapes.push(rect(ahead[0], top, ahead[1] - ahead[0], RULER_BAR, 'ahead'));
  if (isOpen) {
    const lines = [top + 1, top + RULER_BAR - 1].map((y) => still && `M${px(still[0])} ${y}H${px(still[1])}`);
    if (still) shapes.push(svg('path', { d: lines.join(''), class: 'still-paying' }));
    shapes.push(svg('path', { d: `M${px(width - 9)} ${top + 1}v16l9 -8z`, class: 'onward' }));
  } else if (still) shapes.push(rect(still[0], top + 1, still[1] - still[0], RULER_BAR - 2, 'still-paying'));
  shapes.push(rect(Math.min(end - 1.5, width - 3), top - 8, 3, RULER_BAR + 16, 'post'));
  return shapes;
}

export function drawRulerRow(node, width, row, years) {
  frame(node, width, RULER_BAR + 18, rulerShapes(row, years, width, 9));
}

export function drawRulerAxis(node, width, ruler) {
  const names = axisYears(ruler, width).map((year) => {
    const at = (year / ruler.years) * width;
    return text(Math.min(at, width), 14, at > width - 12 ? 'end' : 'middle', String(year));
  });
  frame(node, width, 20, text(0, 14, 'start', '0 years'), names);
}

// The names of the months: short names, first letters, or only every third where even those would touch.
function monthName(m, pitch) {
  if (pitch >= 42) return shortMonth(m + 1);
  return pitch >= 14 || m % 3 === 0 ? MONTHS[m][0] : null;
}

const tickMoney = (value, symbol) => (Number.isInteger(value) ? money(value, symbol) : `${value < 0 ? '−' : ''}${symbol}${Math.abs(value).toFixed(2)}`);

// A bar from the zero line to its tip, with round corners at the tip.
function column(x, base, tip, width, radius, name) {
  const round = Math.min(radius, Math.abs(tip - base));
  const inner = tip + Math.sign(base - tip) * round;
  const [left, right] = [px(x), px(x + width)];
  return svg('path', {
    d: `M${left} ${px(base)}V${px(inner)}Q${left} ${px(tip)} ${px(x + round)} ${px(tip)}H${px(x + width - round)}Q${right} ${px(tip)} ${right} ${px(inner)}V${px(base)}z`, class: name
  });
}

// Every month of a list from monthlySavings(): 'stacked', the bill with the battery with what is saved on top of it, or
// 'savings' alone. The amounts saved are written out, or only the highest and the lowest if there is no room for all.
export function drawMonths(node, width, months, symbol, kind) {
  const isStacked = kind === 'stacked';
  const height = 300;
  const [left, top, bottom] = [52, 22, 26];
  const values = months.map(({ saved, withBattery }) => (isStacked ? [withBattery, withBattery + saved] : [0, saved]));
  const marks = ticks(Math.min(...values.flat()), Math.max(...values.flat()));
  // The amount under a bar that ends at the bottom would touch the name of its month.
  const under = Math.min(...values.flat()) - marks[0];
  if (marks[0] < 0 && (under / (marks.at(-1) - marks[0])) * (height - top - bottom) < 10) marks.unshift(marks[0] * 2 - marks[1]);
  const [low, high] = [marks[0], marks.at(-1)];
  const y = (value) => top + ((high - value) / (high - low)) * (height - top - bottom);
  const pitch = (width - left) / 12;
  const bar = Math.min(46, pitch * 0.86);
  const amounts = months.map(({ saved }) => money(saved, symbol));
  const half = (content) => textWidth(content) * 0.6; // it is bold
  const saved = months.map((month) => month.saved);
  const named = Math.max(...amounts.map(half)) * 2 + 4 <= pitch ? months.map((_, m) => m) : [saved.indexOf(Math.max(...saved)), saved.indexOf(Math.min(...saved))];
  const labels = [];
  const shapes = marks.flatMap((mark) => [
    line(left, y(mark), width, y(mark), mark === 0 ? 'base' : 'grid'), text(left - 8, y(mark) + 4, 'end', tickMoney(mark, symbol))
  ]);
  months.forEach((month, m) => {
    const middle = left + pitch * (m + 0.5);
    const [from, to] = values[m].map(y);
    const look = (name) => (month.estimated ? `${name} estimated` : name);
    if (isStacked) shapes.push(rect(middle - bar / 2, from, bar, y(0) - from, look('is-bought')));
    if (Math.abs(to - from) >= 0.5) shapes.push(column(middle - bar / 2, from, to, bar, 5, look('is-supplied')));
    if (named.includes(m)) labels.push({ at: middle, y: month.saved < 0 ? to + 16 : to - 6, content: amounts[m] });
    const name = monthName(month.month - 1, pitch);
    if (name) shapes.push(text(middle, height - 6, 'middle', name));
  });
  for (const one of labels) one.at = Math.max(Math.min(one.at, width - half(one.content)), left + half(one.content));
  const [first, second] = labels;
  if (labels.length === 2 && Math.abs(second.at - first.at) < half(first.content) + half(second.content) && Math.abs(first.y - second.y) < 16) labels.pop();
  frame(node, width, height, shapes, labels.map(({ at, y: base, content }) => text(at, base, 'middle', content, 'saved-name over')));
}

export function drawCoverage(node, width, shares) {
  const pitch = width / 12;
  const top = width >= 560 ? 20 : 2;
  const shapes = shares.flatMap((share, m) => {
    const good = share >= 0.9;
    const name = monthName(m, pitch);
    return [
      rect(m * pitch + 1, top, pitch - 3, 40, 'cell'), rect(m * pitch + 1, top + 40 * (1 - share), pitch - 3, 40 * share, good ? 'is-bought' : 'poor'),
      width >= 560 && !good && text((m + 0.5) * pitch, 13, 'middle', share > 0 && share < 0.01 ? '<1%' : percent(share), 'strong'),
      name && text((m + 0.5) * pitch, top + 58, 'middle', name)
    ];
  });
  frame(node, width, top + 64, shapes);
}
