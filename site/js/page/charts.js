// Charts as inline SVG, drawn at the real width of their box so that text keeps its size. All sizes here are for
// text of the usual size. For larger text the whole drawing is scaled up in a box of the same width. Colours come from
// style.css through classes. Each function empties its box and draws again.

import { svg } from './dom.js';
import { clockTime, money, MONTHS, percent, shortMonth } from './format.js';
import { ticks } from './report-data.js';

const px = (value) => String(Math.round(value * 100) / 100);
const rect = (x, y, width, height, name, rest) => svg('rect', { x: px(x), y: px(y), width: px(Math.max(width, 0)), height: px(Math.max(height, 0)), class: name, ...rest });
const line = (x1, y1, x2, y2, name) => svg('line', { x1: px(x1), y1: px(y1), x2: px(x2), y2: px(y2), class: name });
const text = (x, y, anchor, content, name = null) => svg('text', { x: px(x), y: px(y), 'text-anchor': anchor, class: name }, content);
const textWidth = (content) => content.length * 7.2; // near enough at 13px

// How much larger than usual the text of the page is.
const textScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;

function frame(node, width, height, ...shapes) {
  const scale = textScale();
  node.replaceChildren(svg('svg', { width: px(width * scale), height: px(height * scale), viewBox: `0 0 ${px(width)} ${height}`, 'aria-hidden': 'true', focusable: 'false' }, shapes));
}

// Draws every chart in part of the page, and again whenever the width of one changes.
const observer = new ResizeObserver((entries) => {
  for (const { target } of entries) if (!target.isConnected) observer.unobserve(target); else draw(target, false);
});

function draw(node, force) {
  const width = node.clientWidth;
  if (width === 0 || !node.handlers.draw || (!force && node.drawnWidth === width)) return;
  node.drawnWidth = width;
  node.handlers.draw(node, width / textScale());
}

export function drawCharts(root) {
  for (const node of root.querySelectorAll('.chart')) {
    draw(node, true);
    observer.observe(node);
  }
}

const RULER_BAR = 18;

function rulerShapes({ warranty, until }, years, width, top) {
  const x = (year) => (year / years) * width;
  const end = x(warranty);
  const paid = until === null ? end : Math.min(x(until), end);
  const shapes = [rect(0, top, paid, RULER_BAR, 'paid')];
  if (until !== null && until < warranty) shapes.push(rect(paid + 3, top, end - paid - 3, RULER_BAR, 'ahead'));
  else if (until === null || until > warranty) {
    const edge = until === null ? width : x(until);
    if (edge - end > 4) shapes.push(rect(end + 2, top + 1, edge - end - 3, RULER_BAR - 2, 'still-paying'));
  }
  shapes.push(rect(Math.min(end - 1.5, width - 3), top - 8, 3, RULER_BAR + 16, 'post'));
  return shapes;
}

// Labels end at their mark, or start there if it is far to the left. One that is wider than the chart is squeezed.
function label(at, width, y, content) {
  const needed = textWidth(content) * 1.2; // it is bold
  if (at < width * 0.4 && at + needed < width) return text(at, y, 'start', content, 'strong');
  const shape = text(Math.min(Math.max(at, needed), width), y, 'end', content, 'strong');
  if (needed > width) {
    shape.setAttribute('textLength', px(width));
    shape.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  }
  return shape;
}

export function drawRuler(node, width, { rows: [row], years }) {
  const top = 30;
  const x = (year) => (year / years) * width;
  const mark = row.until === null ? width : x(row.until);
  const shapes = [label(mark, width, 14, row.paid)];
  if (row.until !== null) shapes.push(svg('path', { d: `M${px(mark - 5)} 19h10l-5 7z`, class: 'marker' }));
  shapes.push(...rulerShapes(row, years, width, top), label(x(row.warranty), width, 74, row.ends));
  if (width >= 360 && x(row.warranty) > (x(row.warranty) < width * 0.4 ? 50 : textWidth(row.ends) + 60)) shapes.push(text(0, 74, 'start', 'Today'));
  frame(node, width, 86, shapes);
}

export function drawRulerRow(node, width, row, years) {
  frame(node, width, RULER_BAR + 18, rulerShapes(row, years, width, 9));
}

export function drawRulerAxis(node, width, years) {
  const step = width < 500 ? 5 : 2;
  const shapes = [text(0, 14, 'start', '0 years')];
  let taken = 70; // the right-hand edge of the last name
  for (let year = step; year <= years; year += step) {
    const at = (year / years) * width;
    const start = at > width - 12 ? Math.min(at, width) - 18 : at - 9;
    if (start < taken) continue;
    taken = start + 26;
    shapes.push(text(Math.min(at, width), 14, at > width - 12 ? 'end' : 'middle', String(year)));
  }
  frame(node, width, 20, shapes);
}

// One bar of the yearly bill, with the amount at its end. A bill below zero is money back.
export function drawBill(node, width, { value, low, high, symbol, name }) {
  const amount = value < 0 && Math.round(value) !== 0 ? `${money(-value, symbol)} credit` : money(value, symbol);
  const room = width - Math.max(textWidth(`${money(high, symbol)} credit`), 70) - 10;
  const x = (one) => ((one - low) / (high - low || 1)) * room;
  const [from, to] = [x(Math.min(value, 0)), x(Math.max(value, 0))];
  frame(node, width, 24, rect(from, 1, Math.max(to - from, 1), 22, name, { rx: 3 }), low < 0 && line(x(0), 0, x(0), 24, 'base'), text(to + 10, 17, 'start', amount, 'bill-amount'));
}

// The names of the months: short names, first letters, or only every third where even those would touch.
function monthName(m, pitch) {
  if (pitch >= 42) return shortMonth(m + 1);
  return pitch >= 14 || m % 3 === 0 ? MONTHS[m][0] : null;
}

const tickMoney = (value, symbol) => (Number.isInteger(value) ? money(value, symbol) : `${value < 0 ? '−' : ''}${symbol}${Math.abs(value).toFixed(2)}`);

export function drawMonths(node, width, months, symbol) {
  const height = 230;
  const [left, top, bottom] = [52, 22, 26];
  const values = months.map(({ saved }) => saved);
  const marks = ticks(Math.min(...values), Math.max(...values));
  const [low, high] = [marks[0], marks.at(-1)];
  const y = (value) => top + ((high - value) / (high - low)) * (height - top - bottom);
  const pitch = (width - left) / 12;
  const bar = Math.min(24, pitch * 0.7);
  const shapes = marks.flatMap((mark) => [
    line(left, y(mark), width, y(mark), mark === 0 ? 'base' : 'grid'), text(left - 8, y(mark) + 4, 'end', tickMoney(mark, symbol))
  ]);
  const labels = []; // drawn last, as one can be wider than its bar
  const named = [values.indexOf(Math.max(...values)), values.indexOf(Math.min(...values))];
  months.forEach(({ month, saved, estimated }, m) => {
    const middle = left + pitch * (m + 0.5);
    const [from, to] = [y(Math.max(saved, 0)), y(Math.min(saved, 0))];
    shapes.push(rect(middle - bar / 2, from, bar, Math.max(to - from, 1), estimated ? 'with estimated' : 'with', { rx: Math.min(4, (to - from) / 2) }));
    if (named.includes(m)) labels.push({ at: middle, y: saved < 0 ? to + 15 : from - 6, content: money(saved, symbol) });
    const name = monthName(month - 1, pitch);
    if (name) shapes.push(text(middle, height - 6, 'middle', name));
  });
  const half = ({ content }) => textWidth(content) * 0.6; // it is bold
  for (const one of labels) one.at = Math.min(one.at, width - half(one));
  const [first, second] = labels;
  if (second && second.at - first.at < half(first) + half(second) && Math.abs(first.y - second.y) < 16) labels.pop();
  frame(node, width, height, shapes, labels.map(({ at, y: base, content }) => text(at, base, 'middle', content, 'strong on-bar')));
}

function path(values, x, y) {
  let d = '';
  values.forEach((value, hour) => {
    if (value !== null) d += `${d === '' || values[hour - 1] === null ? 'M' : 'L'}${px(x(hour + 0.5))} ${px(y(value))}`;
  });
  return d;
}

// The names of hours along the bottom, as many as fit.
function hourNames(x, y) {
  const room = x(24) - x(0);
  const hours = room < 95 ? [12] : room < 140 ? [0, 24] : room < 270 ? [0, 12, 24] : [0, 6, 12, 18, 24];
  return hours.map((at) => text(x(at), y, at === 0 ? 'start' : at === 24 ? 'end' : 'middle', clockTime(at * 60)));
}

export function drawDay(node, width, { figures, hour, rateName }) {
  const height = 270;
  const [left, right, top] = [40, 12, 10];
  const base = height - 56;
  const { without, withBattery, rates } = figures;
  const marks = ticks(0, Math.max(...without.map(Number), ...withBattery.map(Number)));
  const x = (at) => left + (at / 24) * (width - left - right);
  const y = (value) => base - (value / marks.at(-1)) * (base - top);
  const shapes = marks.flatMap((mark) => [line(left, y(mark), width - right, y(mark), mark === 0 ? 'base' : 'grid'), text(left - 8, y(mark) + 4, 'end', String(mark))]);
  if (!withBattery.includes(null)) {
    shapes.push(svg('path', { d: `${path(withBattery, x, y)}L${px(x(23.5))} ${px(base)}L${px(x(0.5))} ${px(base)}Z`, class: 'with-area' }));
  }
  shapes.push(svg('path', { d: path(without, x, y), class: 'without-line' }), svg('path', { d: path(withBattery, x, y), class: 'with-line' }));
  for (const { from, to, rate, step } of rates ?? []) {
    const [start, end] = [x(from / 60), x(to / 60)];
    shapes.push(rect(start + 1, base + 4, end - start - 2, 8, `rate-${step}`));
    if (end - start > textWidth(rateName(rate))) shapes.push(text((start + end) / 2, base + 27, 'middle', rateName(rate), 'strong'));
  }
  shapes.push(...hourNames(x, height - 6));
  if (without[hour] !== null) {
    const at = x(hour + 0.5);
    shapes.push(line(at, top, at, base, 'pointer'));
    for (const [value, name] of [[without[hour], 'without'], [withBattery[hour], 'with']]) {
      shapes.push(svg('circle', { cx: px(at), cy: px(y(value)), r: 4.5, class: `dot ${name}` }));
    }
  }
  frame(node, width, height, shapes);
}

// The hour under a point of the chart above.
export function hourAt(node, clientX) {
  const box = node.getBoundingClientRect();
  const scale = textScale();
  return Math.min(23, Math.max(0, Math.floor(((clientX - box.left - 40 * scale) / (box.width - 52 * scale)) * 24)));
}

export function drawRateStrip(node, width, parts, { hours }) {
  const shapes = parts.flatMap(({ from, to, rate }) => {
    const [start, end] = [(from / 1440) * width, (to / 1440) * width];
    const room = end - start;
    const names = [[rate.group ? rate.name : '', rate.text].filter(Boolean).join(' '), rate.text ?? rate.name, ''];
    const name = room > 42 ? names.find((one) => textWidth(one) + 10 <= room) : '';
    const step = rate.step ?? 'none';
    return [rect(start, 0, room - (to < 1440 ? 2 : 0), 22, `rate-${step}`), name && text(start + 6, 15.5, 'start', name, `on-rate-${step}`)];
  });
  if (hours) shapes.push(...hourNames((at) => (at / 24) * width, 40));
  frame(node, width, hours ? 44 : 24, shapes);
}

export function drawCoverage(node, width, shares) {
  const pitch = width / 12;
  const top = width >= 560 ? 20 : 2;
  const shapes = shares.flatMap((share, m) => {
    const good = share >= 0.9;
    const name = monthName(m, pitch);
    return [
      rect(m * pitch + 1, top, pitch - 3, 40, 'cell'), rect(m * pitch + 1, top + 40 * (1 - share), pitch - 3, 40 * share, good ? 'with' : 'without'),
      width >= 560 && !good && text((m + 0.5) * pitch, 13, 'middle', share > 0 && share < 0.01 ? '<1%' : percent(share), 'strong'),
      name && text((m + 0.5) * pitch, top + 58, 'middle', name)
    ];
  });
  frame(node, width, top + 64, shapes);
}
