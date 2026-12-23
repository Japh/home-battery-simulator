import test from 'node:test';
import assert from 'node:assert/strict';
import { figureBase } from '../site/js/page/size-chart.js';

test('no battery line runs through the figure over a bar', () => {
  assert.equal(figureBase(100, []), 93);
  assert.equal(figureBase(100, [150, 40]), 93); // far from it
  assert.equal(figureBase(100, [85]), 77);
  for (let line = 40; line < 130; line++) {
    for (const other of [60, 72, 88]) {
      const at = figureBase(100, [line, other]);
      assert.ok(at <= 93 && [line, other].every((one) => one <= at - 18 || one >= at + 7), `${line} ${other}`);
    }
  }
});
