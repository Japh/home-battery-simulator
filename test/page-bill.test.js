import test from 'node:test';
import assert from 'node:assert/strict';
import { drawPart } from '../site/js/page/bill-parts.js';
import { fakePage } from './fake-page.js';

test('each bar of the bill has a name, beside it or above it, and stays inside its box', (t) => {
  const page = fakePage(t);
  for (const width of [90, 120, 220, 590]) {
    for (const kind of ['rate', 'credit']) {
      drawPart(page, width, { kind, without: 100, with: -25 }, 100);
      const numbers = (shape, ...names) => names.map((name) => Number(shape.getAttribute(name)));
      const names = page.all(({ nodeName }) => nodeName === 'TEXT');
      const bars = page.all(({ nodeName }) => nodeName === 'RECT').map((bar) => numbers(bar, 'x', 'y', 'width', 'height'));
      assert.deepEqual(names.map(({ textContent }) => textContent), ['Without', 'With']);
      const [height] = numbers(page.childNodes[0], 'height');
      bars.forEach(([x, y, long, tall], i) => {
        const [base] = numbers(names[i], 'y');
        assert.ok(x > 50 ? base > y && base <= y + tall : base < y && y - base < 8, `${width}: ${names[i].textContent}`);
        assert.ok(x + long <= width && y + tall <= height && long >= 10, `${width}`);
        if (i > 0) assert.ok(y > bars[0][1] + tall);
      });
      assert.ok(Math.abs(bars[0][2] - bars[1][2] * 4) < 0.05); // both on one scale
    }
  }
});
