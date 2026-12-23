// What every chart is drawn with. Charts are inline SVG, drawn at the real width of their box so that text keeps its size.
// All sizes are for text of the usual size. For larger text the whole drawing is scaled up in a box of the same width.
// Colours come from the style sheets through classes. A chart is an element of class "chart" with a `draw` handler,
// draw(node, width), which empties the box and draws again.

import { svg } from './dom.js';
import { clockTime } from './format.js';

export const px = (value) => String(Math.round(value * 100) / 100);
export const rect = (x, y, width, height, name, rest) => svg('rect', { x: px(x), y: px(y), width: px(Math.max(width, 0)), height: px(Math.max(height, 0)), class: name, ...rest });
export const line = (x1, y1, x2, y2, name) => svg('line', { x1: px(x1), y1: px(y1), x2: px(x2), y2: px(y2), class: name });
export const text = (x, y, anchor, content, name = null) => svg('text', { x: px(x), y: px(y), 'text-anchor': anchor, class: name }, content);
export const textWidth = (content) => content.length * 7.2; // near enough at 13px

// How much larger than usual the text of the page is.
export const textScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;

export function frame(node, width, height, ...shapes) {
  const scale = textScale();
  node.replaceChildren(svg('svg', { width: px(width * scale), height: px(height * scale), viewBox: `0 0 ${px(width)} ${height}`, 'aria-hidden': 'true', focusable: 'false' }, shapes));
}

// Draws every chart in part of the page, and again whenever the width of one changes.
let observer = null;

function observe(node) {
  observer ??= new ResizeObserver((entries) => {
    for (const { target } of entries) if (!target.isConnected) observer.unobserve(target); else draw(target, false);
  });
  observer.observe(node);
}

function draw(node, force) {
  const width = node.clientWidth;
  if (width === 0 || !node.handlers.draw || (!force && node.drawnWidth === width)) return;
  node.drawnWidth = width;
  node.handlers.draw(node, width / textScale());
}

export function drawCharts(root) {
  for (const node of root.querySelectorAll('.chart')) {
    draw(node, true);
    observe(node);
  }
}

// Draws every chart again when the colours change and for a printed page. style.css gives the page the light colours and
// about the width of paper while it has the class "on-paper", and then fits each drawing to its place on the paper.
export function watchCharts(page, view) {
  const drawAll = () => { for (const node of page.querySelectorAll('.chart')) draw(node, true); };
  const setPaper = (on) => {
    page.classList.toggle('on-paper', on);
    drawAll();
  };
  view.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawAll);
  view.addEventListener('beforeprint', () => setPaper(true));
  view.addEventListener('afterprint', () => setPaper(false));
}

// The present values of colours of style.css, for a drawing on a canvas, which has no classes: colours(node, 'bought', 'sent').
// Ask for them each time it is drawn.
export function colours(node, ...names) {
  const style = getComputedStyle(node);
  return names.map((name) => style.getPropertyValue(`--${name}`).trim());
}

// The names of hours along the bottom, as many as fit.
export function hourNames(x, y) {
  const room = x(24) - x(0);
  const hours = room < 95 ? [12] : room < 140 ? [0, 24] : room < 270 ? [0, 12, 24] : [0, 6, 12, 18, 24];
  return hours.map((at) => text(x(at), y, at === 0 ? 'start' : at === 24 ? 'end' : 'middle', clockTime(at * 60)));
}
