// The picture of a whole period at the meter: a column for each day, from midnight at the top to midnight at the bottom,
// coloured by the power bought or sent. `picture` is from drawnDays() or examineBattery() in detail.js.
//
// The colours go on a canvas, as there can be hundreds of thousands of cells, and the names of times and months on an SVG
// over it. If there are more days than pixels, each column is the average of a few days.

import { cellFlows, KNOWN, NO_READINGS, OUTSIDE } from '../detail.js';
import { DAY, labelParts, toLabel } from '../time.js';
import { gaps as striped } from './chart-parts.js';
import { el, svg } from './dom.js';
import { colours, frame, px, rect, text, textScale, textWidth } from './draw.js';
import { clockTime, shortMonth } from './format.js';

const LEFT = 52;
const TOP = 8;

// The marks along the bottom of a chart that covers `count` days from day number `first`: { at, name, strong }, with `at` in
// px. Months, or only years if those would not fit. The first mark is for the month that the period starts in.
export function dateMarks(first, count, width) {
  const from = labelParts(first * DAY);
  const to = labelParts((first + count - 1) * DAY);
  const manyYears = from.year !== to.year;
  const months = (to.year - from.year) * 12 + to.month - from.month + 1;
  const room = (width / count) * 30.44; // px a month
  const step = [1, 2, 3, 6, 12, 24, 60, 120].find((one) => one * room >= 44) ?? 240;
  const marks = [];
  let taken = -8;
  const add = (day, name, strong) => {
    const at = Math.min((Math.max(day - first, 0) / count) * width, width);
    const size = textWidth(name) * (strong ? 1.15 : 1);
    if (at < taken + 8 || at + size > width + 4) return;
    taken = at + size;
    marks.push({ at, name, strong });
  };
  const nameOf = (month, year) => (!manyYears ? shortMonth(month) : month === 1 ? String(year) : null);
  add(first, nameOf(from.month, from.year) ?? `${shortMonth(from.month)} ${from.year}`, manyYears);
  for (let i = 1; i < months; i++) {
    const month = ((from.month - 1 + i) % 12) + 1;
    const year = from.year + Math.floor((from.month - 1 + i) / 12);
    if (step < 12 ? (month - 1) % step === 0 : month === 1 && (year * 12) % step === 0) {
      add(toLabel(year, month, 1) / DAY, nameOf(month, year) ?? shortMonth(month), manyYears && month === 1);
    }
  }
  return marks;
}

// The average power in kW of every column and slot, for one side: { columns, bought, sent, why }.
export function gatherColumns(picture, side, most) {
  const { count, slots, minutes, why } = picture;
  const columns = Math.min(count, Math.max(Math.floor(most), 1));
  const cells = columns * slots;
  const [bought, sent, known] = [new Float32Array(cells), new Float32Array(cells), new Float32Array(cells)];
  const reason = new Uint8Array(cells);
  for (let day = 0; day < count; day++) {
    const column = Math.floor((day * columns) / count);
    for (let slot = 0; slot < slots; slot++) {
      const cell = day * slots + slot;
      const to = column * slots + slot;
      if (why[cell] === KNOWN) {
        const [taken, given] = cellFlows(picture, side, cell);
        bought[to] += taken;
        sent[to] += given;
        known[to] += minutes[cell];
      } else if (reason[to] !== NO_READINGS) reason[to] = why[cell];
    }
  }
  for (let cell = 0; cell < cells; cell++) {
    if (known[cell] === 0) continue;
    reason[cell] = KNOWN;
    bought[cell] *= 60 / known[cell];
    sent[cell] *= 60 / known[cell];
  }
  return { columns, bought, sent, why: reason };
}

// The same columns are asked for each time the picture is drawn again, so the last ones are kept.
const gathered = new WeakMap(); // picture -> { most, found } of each side

function columnsOf(picture, side, most) {
  const known = gathered.get(picture) ?? {};
  gathered.set(picture, known);
  if (known[side]?.most !== most) known[side] = { most, found: gatherColumns(picture, side, most) };
  return known[side].found;
}

const parseColour = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function ramp(stops, share) {
  const at = Math.min(Math.max(share, 0), 1) ** 0.8 * (stops.length - 1);
  const i = Math.min(Math.floor(at), stops.length - 2);
  return stops[i].map((value, k) => value + (stops[i + 1][k] - value) * (at - i));
}

const BOUGHT = ['plot', 'rate-1', 'rate-2', 'rate-3', 'rate-4', 'ink'];
const SENT = ['plot', 'sent-faint', 'sent-light', 'sent', 'sent-strong'];

// The cells as an image one pixel wide for each column, and one high for each slot.
function paint(node, picture, side, most) {
  const { columns, bought, sent, why } = columnsOf(picture, side, most);
  const { slots, strong: [mostBought, mostSent] } = picture;
  const [buying, sending] = [BOUGHT, SENT].map((names) => colours(node, ...names).map(parseColour));
  const [plain] = buying;
  const small = document.createElement('canvas');
  Object.assign(small, { width: columns, height: slots });
  const image = new ImageData(columns, slots);
  for (let column = 0; column < columns; column++) {
    for (let slot = 0; slot < slots; slot++) {
      const cell = column * slots + slot;
      if (why[cell] === OUTSIDE || why[cell] === NO_READINGS) continue; // left clear
      const [taken, given] = [bought[cell], sent[cell]];
      const colour = taken + given === 0 ? plain : taken >= given ? ramp(buying, taken / mostBought) : ramp(sending, given / mostSent);
      const to = (slot * columns + column) * 4;
      image.data.set(colour, to);
      image.data[to + 3] = 255;
    }
  }
  small.getContext('2d').putImageData(image, 0, 0);
  return { small, columns, why };
}

// Stripes over the times without readings, so that they do not look like times without power.
function stripe(context, node, { columns, why }, slots, box) {
  const [ink] = colours(node, 'supply');
  const [wide, high] = [box.width / columns, box.height / slots];
  context.save();
  context.beginPath();
  let any = false;
  for (let column = 0; column < columns; column++) {
    for (let slot = 0; slot < slots; slot++) {
      if (why[column * slots + slot] !== NO_READINGS) continue;
      let last = slot;
      while (last + 1 < slots && why[column * slots + last + 1] === NO_READINGS) last++;
      context.rect(box.x + column * wide, box.y + slot * high, wide, (last - slot + 1) * high);
      any = true;
      slot = last;
    }
  }
  if (any) {
    context.clip();
    context.strokeStyle = ink;
    context.lineWidth = 1.5;
    context.beginPath();
    for (let x = box.x - box.height; x < box.x + box.width; x += 8) {
      context.moveTo(x, box.y + box.height);
      context.lineTo(x + box.height, box.y);
    }
    context.stroke();
  }
  context.restore();
}

const PILL = 30; // px

// Which gaps get a label, longest first: those wide enough for it. `gaps` are { from, to, words } with `from` and `to` in days
// of the picture, and what comes back has them in px.
export function placeGaps(gaps, count, width) {
  return gaps.map(({ from, to, words }) => {
    const [start, end] = [from, to].map((day) => (Math.min(Math.max(day, 0), count) / count) * width);
    return { start, end, words, size: textWidth(words) * 1.2 + 16 };
  }).filter(({ start, end, size }) => end - start >= size + 4);
}

function drawGaps(gaps, count, box) {
  return placeGaps(gaps, count, box.width).map(({ start, end, words, size }) => {
    const middle = box.x + (start + end) / 2;
    const at = box.y + (box.height - PILL) / 2;
    return [[start, end].map((x) => svg('path', { d: `M${px(box.x + x)} ${box.y}v${box.height}`, class: 'base' })),
      rect(middle - size / 2, at, size, PILL, 'gap-box', { rx: 8 }), text(middle, at + 20, 'middle', words, 'gap-name')];
  });
}

const names = (tall) => [0, 6, 12, 18, 24].map((hour) => text(LEFT - 8, TOP + (hour / 24) * tall + 5, 'end', clockTime(hour * 60)));

// A line around some blocks with a number in the corner. `has(column, hour)` tells which they are, and `edges` has where each column
// starts, and the last one ends, in px.
function outline({ has, number }, edges, tall) {
  const [x, y] = [(column) => px(edges[column]), (hour) => px(TOP + (hour / 24) * tall)];
  const isIn = (column, hour) => column >= 0 && column < edges.length - 1 && hour >= 0 && hour < 24 && has(column, hour);
  let d = '';
  let corner = null;
  for (let column = 0; column < edges.length - 1; column++) {
    for (let hour = 0; hour < 24; hour++) {
      if (!isIn(column, hour)) continue;
      corner ??= [edges[column], TOP + (hour / 24) * tall];
      if (!isIn(column - 1, hour)) d += `M${x(column)} ${y(hour)}V${y(hour + 1)}`;
      if (!isIn(column + 1, hour)) d += `M${x(column + 1)} ${y(hour)}V${y(hour + 1)}`;
      if (!isIn(column, hour - 1)) d += `M${x(column)} ${y(hour)}H${x(column + 1)}`;
      if (!isIn(column, hour + 1)) d += `M${x(column)} ${y(hour + 1)}H${x(column + 1)}`;
    }
  }
  if (!corner) return null;
  const [left, top] = corner;
  return [svg('path', { d, class: 'outline-edge' }), svg('path', { d, class: 'outline' }), rect(left, top, 24, 24, 'outline-corner'), text(left + 12, top + 17, 'middle', String(number), 'outline-number')];
}

// Draws it into an element of class "chart year-picture". `side` is 'without' or 'with' the battery. `gaps` are to be labelled, as in
// placeGaps(). `around` is what to outline, as { has, number, starts }, with the first day of each of its columns in `starts`.
export function drawYearPicture(node, width, picture, { side = 'without', gaps = [], tall = width < 480 ? 300 : 400, around = null } = {}) {
  const box = { x: LEFT, y: TOP, width: width - LEFT, height: tall };
  const height = TOP + tall + 26;
  const edges = around && [...around.starts, picture.count].map((day) => LEFT + (day / picture.count) * box.width);
  frame(node, width, height, names(tall),
    dateMarks(picture.first, picture.count, box.width).map(({ at, name, strong }) => text(LEFT + at, height - 4, 'start', name, strong ? 'strong' : null)),
    drawGaps(gaps, picture.count, box), around && outline(around, edges, tall));
  const sharp = textScale() * Math.max(window.devicePixelRatio || 1, node.closest('.on-paper') ? 2 : 1);
  const canvas = el('canvas', { width: px(Math.round(width * sharp)), height: px(Math.round(height * sharp)), 'aria-hidden': 'true' });
  const context = canvas.getContext('2d');
  context.scale(canvas.width / width, canvas.height / height);
  context.imageSmoothingEnabled = false;
  const painted = paint(node, picture, side, box.width * sharp);
  context.drawImage(painted.small, box.x, box.y, box.width, box.height);
  stripe(context, node, painted, picture.slots, box);
  node.prepend(canvas);
}

// The element with the picture. `label` is its text name.
export const yearPicture = ({ picture, label, ...options }) =>
  el('div', { class: 'chart year-picture', role: 'img', 'aria-label': label, draw: (node, width) => drawYearPicture(node, width, picture, options) });

// Some days of a picture, with the colours of the whole of it.
export function daysOfPicture(picture, from, count) {
  const { first, slots, strong } = picture;
  const part = (values) => values.subarray(from * slots, (from + count) * slots);
  const cells = Object.fromEntries(['why', 'minutes', 'import', 'export', 'delivered', 'gridCharge', 'solarCharge', 'ownSolar', 'ownBought'].map((name) => [name, part(picture[name])]));
  return { first: first + from, count, slots, strong, ...cells };
}

// A block for each hour of a typical day in each month of a view. `blocks` is from gatherBlocks() in year-changes.js, `hours` what it
// was made from, and `around` as above without `starts`.
export function drawTypicalYear(node, width, { hours, blocks, view: { from, length }, side, around }) {
  const tall = 24 * 16;
  const step = (width - LEFT) / length;
  const gap = Math.min(2, step * 0.06);
  const high = tall / 24;
  const [buying, sending] = [BOUGHT, SENT].map((stops) => colours(node, ...stops).map(parseColour));
  const [mostBought, mostSent] = blocks.strong;
  const missing = [];
  const cells = Array.from({ length: length * 24 }, (_, i) => {
    const [column, hour] = [Math.floor(i / 24), i % 24];
    const at = from * 24 + i;
    const [x, y] = [LEFT + column * step, TOP + hour * high];
    if (hours.known[at] === 0) {
      if (hours.isMissing[at]) missing.push([x, y]);
      return null;
    }
    const net = blocks[side][at];
    const colour = net >= 0 ? ramp(buying, net / mostBought) : ramp(sending, -net / mostSent);
    return rect(x + gap / 2, y + gap / 4, step - gap, high - gap / 2, null, { fill: `rgb(${colour.map(Math.round).join(',')})` });
  });
  const named = Math.ceil(34 / step); // every so many months have room for their name
  frame(node, width, TOP + tall + 26, names(tall), cells, missing.map(([x, y]) => striped([[x + gap / 2, step - gap]], y, high)),
    hours.list.slice(from, from + length).map(({ month }, i) => i % named === 0 && text(LEFT + (i + (named > 1 ? 0 : 0.5)) * step, TOP + tall + 22, named > 1 ? 'start' : 'middle', shortMonth(month))),
    around && outline(around, Array.from({ length: length + 1 }, (_, i) => LEFT + i * step), tall));
}

// Only the colours, to be stretched over an element by its style: no names beside them, and no stripes over times without
// readings. The start uses it for the example.
export function drawPlainYear(node, picture, side) {
  const { small } = paint(node, picture, side, node.clientWidth * (window.devicePixelRatio || 1));
  small.setAttribute('aria-hidden', 'true');
  node.replaceChildren(small);
}

export const hasGaps = ({ why }) => why.includes(NO_READINGS);
