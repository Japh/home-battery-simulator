// The picture of a whole period at the meter: a column for each day, from midnight at the top to midnight at the bottom,
// coloured by the power bought or sent. `picture` is from drawnDays() or examineBattery() in detail.js.
//
// The colours go on a canvas, as there can be hundreds of thousands of cells, and the names of times and months on an SVG
// over it. If there are more days than pixels, each column is the average of a few days.

import { cellFlows, KNOWN, NO_READINGS, OUTSIDE } from '../detail.js';
import { DAY, labelParts, toLabel } from '../time.js';
import { el, svg } from './dom.js';
import { colours, frame, px, rect, text, textScale, textWidth } from './draw.js';
import { clockTime, shortMonth } from './format.js';

const LEFT = 52;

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

// Draws it into an element of class "chart year-picture". `side` is 'without' or 'with' the battery. With a `wipe` from 0 to 1,
// that share of the width, from the left, is drawn with the battery and the rest without. `gaps` are to be labelled, as in placeGaps().
export function drawYearPicture(node, width, picture, { side = 'without', wipe = null, gaps = [] } = {}) {
  const [top, tall] = [8, width < 480 ? 300 : 400];
  const box = { x: LEFT, y: top, width: width - LEFT, height: tall };
  const [y, height] = [(minute) => top + (minute / DAY) * tall, top + tall + 26];
  const labels = drawGaps(gaps, picture.count, box);
  frame(node, width, height,
    [0, 6, 12, 18, 24].map((hour) => text(LEFT - 8, y(hour * 60) + 5, 'end', clockTime(hour * 60))),
    dateMarks(picture.first, picture.count, box.width).map(({ at, name, strong }) => text(LEFT + at, height - 4, 'start', name, strong ? 'strong' : null)), labels);
  const sharp = textScale() * Math.max(window.devicePixelRatio || 1, node.closest('.on-paper') ? 2 : 1);
  const canvas = el('canvas', { width: px(Math.round(width * sharp)), height: px(Math.round(height * sharp)), 'aria-hidden': 'true' });
  const context = canvas.getContext('2d');
  context.scale(canvas.width / width, canvas.height / height);
  context.imageSmoothingEnabled = false;
  const show = (one) => {
    const painted = paint(node, picture, one, box.width * sharp);
    context.drawImage(painted.small, box.x, box.y, box.width, box.height);
    stripe(context, node, painted, picture.slots, box);
  };
  if (wipe === null) show(side);
  else {
    show('without');
    context.save();
    context.beginPath();
    context.rect(box.x, box.y, box.width * wipe, box.height);
    context.clip();
    context.clearRect(box.x, box.y, box.width, box.height);
    show('with');
    context.restore();
  }
  node.prepend(canvas);
  if (wipe !== null && wipe > 0 && wipe < 1) node.querySelector('svg').append(svg('path', { d: `M${px(box.x + box.width * wipe)} ${top}v${tall}`, class: 'base' }));
}

// The element with the picture. `label` is its text name.
export const yearPicture = ({ picture, label, ...options }) =>
  el('div', { class: 'chart year-picture', role: 'img', 'aria-label': label, draw: (node, width) => drawYearPicture(node, width, picture, options) });

// Only the colours, to be stretched over an element by its style: no names beside them, and no stripes over times without
// readings. The start uses it for the example.
export function drawPlainYear(node, picture, side) {
  const { small } = paint(node, picture, side, node.clientWidth * (window.devicePixelRatio || 1));
  small.setAttribute('aria-hidden', 'true');
  node.replaceChildren(small);
}

export const hasGaps = ({ why }) => why.includes(NO_READINGS);
