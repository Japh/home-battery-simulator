import test from 'node:test';
import assert from 'node:assert/strict';
import { atPrice, calculate, savedAfter } from '../site/js/results.js';
import { assertClose, fullCoverage, hourlyReadings, period, PLAIN, planOf } from './helpers.js';

const readings = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 8: 0.7, 18: 2.3, 19: 1.9 }), (date) => ({ 12: date.getUTCMonth() % 6 === 0 ? 4.1 : 1.2 }));
const quoteAt = (price, rest) => ({ id: '1', name: 'Quote 1', price, capacity: 4.7, power: 2.1, warrantyYears: 10.5, ...rest });
const work = (quote, { plan = planOf(0.27, [period(0.44, 15, 21)]), wear = 0.025 } = {}) =>
  calculate({ readings, coverage: fullCoverage(readings), plan, zone: 'UTC', quotes: [quote], efficiency: 0.88, ...PLAIN, wear }).quotes[0];

test('at the quoted price nothing changes, and at any other it is what calculate() gives', () => {
  const plans = { saves: undefined, 'saves nothing': planOf(0.3, [], { exportRate: 0.3 }), 'saves 0': planOf(0, [], { exportRate: 0 }) };
  for (const [name, plan] of Object.entries(plans)) {
    for (const wear of [0, 0.025, 0.2, 1]) {
      const quote = work(quoteAt(6100), { plan, wear });
      assert.deepEqual(atPrice(quote, 6100, wear), quote, name);
      for (const price of [0, 1, 99.5, 1500, 3000, 7044, 12000, 200000]) {
        assert.deepEqual(atPrice(quote, price, wear), work(quoteAt(price), { plan, wear }), `${name}, ${price} at wear of ${wear}`);
      }
    }
  }
});

test('another price leaves the quote itself alone, and has to be a number', () => {
  const quote = work(quoteAt(6100));
  const before = structuredClone(quote);
  atPrice(quote, 100, 0.025);
  assert.deepEqual(quote, before);
  for (const price of [-1, NaN, '5']) assert.throws(() => atPrice(quote, price, 0.025), { code: 'number-invalid' });
});

test('the savings added up reach the price at payback, and the warranty savings when it ends', () => {
  for (const wear of [0, 0.025, 0.1]) {
    const quote = work(quoteAt(1100), { wear });
    const { annualSavings, payback, warrantySavings } = quote.strategies[quote.best];
    assertClose(assert, savedAfter(payback, annualSavings, wear), 1100, 'at payback');
    assert.equal(savedAfter(10.5, annualSavings, wear), warrantySavings);
    assert.equal(savedAfter(1, annualSavings, wear), annualSavings);
    assert.equal(savedAfter(0, annualSavings, wear), 0);
  }
});
