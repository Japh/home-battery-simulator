import test from 'node:test';
import assert from 'node:assert/strict';
import { watchCharts } from '../site/js/page/draw.js';

test('charts are drawn again when the colours change, and in the light colours of paper for printing', (t) => {
  const { getComputedStyle, document } = globalThis;
  t.after(() => Object.assign(globalThis, { getComputedStyle, document }));
  globalThis.document = { documentElement: {} };
  globalThis.getComputedStyle = () => ({ fontSize: '16px' });
  const classes = new Set();
  const drawn = [];
  const chart = { clientWidth: 300, handlers: { draw: (node, width) => drawn.push([width, classes.has('on-paper')]) } };
  const hidden = { clientWidth: 0, handlers: { draw: () => assert.fail('it has no width') } };
  const page = { querySelectorAll: () => [chart, hidden], classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
  const [view, scheme] = [new EventTarget(), new EventTarget()];
  view.matchMedia = () => scheme;
  watchCharts(page, view);
  assert.deepEqual(drawn, []);
  scheme.dispatchEvent(new Event('change'));
  assert.deepEqual(drawn, [[300, false]]);
  chart.clientWidth = 670;
  view.dispatchEvent(new Event('beforeprint'));
  chart.clientWidth = 300;
  view.dispatchEvent(new Event('afterprint'));
  assert.deepEqual(drawn, [[300, false], [670, true], [300, false]]);
});
