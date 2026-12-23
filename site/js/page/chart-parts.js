// Parts that several charts of an answer share.

import { svg } from './dom.js';
import { px } from './draw.js';

// The outline of steps, one for each value, as the d of a path. `values` are heights in px, up from `base` or down if
// `down`. Steps of 0 leave no mark.
export function steps(values, base, { left = 0, step, down = false }) {
  const sign = down ? 1 : -1;
  let d = `M${px(left)} ${px(base)}`;
  values.forEach((value, i) => { d += `V${px(base + sign * value)}H${px(left + (i + 1) * step)}`; });
  return `${d}V${px(base)}Z`;
}

let patterns = 0;

// Boxes with stripes, for times without readings: they are neither empty nor a colour. `boxes` are [x, width].
export function gaps(boxes, top, height) {
  if (boxes.length === 0) return null;
  const id = `stripes-${++patterns}`;
  return [
    svg('defs', null, svg('pattern', { id, width: 8, height: 8, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, svg('path', { d: 'M1 0V8', class: 'stripe' }))),
    boxes.map(([x, width]) => svg('rect', { x: px(x), y: px(top), width: px(width), height: px(height), fill: `url(#${id})`, class: 'gap' }))
  ];
}

// Runs of true in a list, as [first, length].
export function runs(list) {
  const found = [];
  list.forEach((one, i) => {
    if (!one) return;
    if (i > 0 && list[i - 1]) found.at(-1)[1]++;
    else found.push([i, 1]);
  });
  return found;
}
