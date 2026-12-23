// The three drawings on the start. They are only decoration.

import { svg } from './dom.js';

const picture = (...shapes) => svg('svg', { class: 'picture', viewBox: '0 0 360 120', 'aria-hidden': 'true', focusable: 'false' },
  svg('rect', { class: 'ground', width: '360', height: '120', rx: '14' }), shapes);
const box = (name, x, y, width, height, rx = 0) => svg('rect', { class: name, x, y, width, height, rx });
const name = (kind, x, y, text) => svg('text', { class: kind, x, y, 'text-anchor': 'middle' }, text);

// A day of power bought, solar sent and power bought again, 20 apart.
const BOUGHT = [30, 36, 26];
const SENT = [24, 48, 64, 72, 66, 50, 24];
const EVENING = [44, 66, 74, 60, 40, 28];
const bars = (kind, heights, first) => heights.map((height, i) => box(kind, 24 + (first + i) * 20, 96 - height, 14, height));

export const meterPicture = () => picture(bars('bought', BOUGHT, 0), bars('sent', SENT, 3), bars('bought', EVENING, 10));

export const planPicture = () => picture(box('cheap', 24, 62, 195, 34, 6), box('bought', 223, 26, 76, 70, 6), box('cheap', 303, 62, 33, 34, 6),
  name('on-bought', 261, 68, '44c'), name('on-cheap', 121, 86, '27c'));

export const batteryPicture = () => picture(box('case', 76, 24, 196, 72, 12), box('end', 276, 46, 12, 28, 4),
  [86, 131, 176].map((x) => box('charge', x, 34, 40, 52, 4)), box('empty', 221, 34, 41, 52, 4));
