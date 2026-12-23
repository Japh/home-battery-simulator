// The strip that shows which rate applies through a day, made with draw.js.

import { frame, hourNames, rect, text, textWidth } from './draw.js';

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
