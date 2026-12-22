import test from 'node:test';
import assert from 'node:assert/strict';
import { judge } from '../site/js/verdict.js';

const GOOD = { periodMinutes: 100000, missingMinutes: 0, intervals: 1000, estimatedIntervals: 0, thinMonths: [], exportMissing: false };
const quoteOf = (annualSavings, gain) => ({ price: 1000, best: 'grid', strategies: { any: { annualSavings: 0, gain: -1000 }, grid: { annualSavings, gain } } });
const kind = (annualSavings, gain, quality = {}) => judge(quoteOf(annualSavings, gain), { ...GOOD, ...quality }).kind;

test('the best strategy decides, with 5% of the price either way too close to call', () => {
  assert.deepEqual(judge(quoteOf(200, 500), GOOD), { kind: 'pays-back', doubtful: false, reasons: [] });
  assert.equal(kind(200, 50.01), 'pays-back');
  assert.equal(kind(200, 50), 'too-close');
  assert.equal(kind(200, 0), 'too-close');
  assert.equal(kind(200, -50), 'too-close');
  assert.equal(kind(200, -50.01), 'does-not-pay-back');
});

test('no savings comes before the other verdicts', () => {
  assert.equal(kind(0, -1000), 'does-not-save');
  assert.equal(kind(-5, -1050), 'does-not-save');
  assert.equal(kind(0.01, -999), 'does-not-pay-back');
  assert.equal(judge({ price: 0, best: 'any', strategies: { any: { annualSavings: 0, gain: 0 } } }, GOOD).kind, 'does-not-save');
});

test('poor data gives no verdict, with every reason', () => {
  assert.deepEqual(judge(quoteOf(200, 500), { ...GOOD, missingMinutes: 10001, thinMonths: [1, 2, 3], estimatedIntervals: 900 }), {
    kind: 'cannot-say',
    doubtful: false,
    reasons: [{ code: 'missing-data', share: 0.10001 }, { code: 'thin-months', months: [1, 2, 3] }]
  });
  assert.equal(kind(0, -1000, { missingMinutes: 10001 }), 'cannot-say');
  assert.equal(kind(200, 500, { thinMonths: [1, 2, 3] }), 'cannot-say');
  assert.deepEqual(judge(null, { exportMissing: true }), { kind: 'cannot-say', doubtful: false, reasons: [{ code: 'export-missing' }] });
});

test('middling data makes a verdict doubtful', () => {
  const reasons = (quality) => {
    const result = judge(quoteOf(200, 500), { ...GOOD, ...quality });
    assert.equal(result.kind, 'pays-back');
    assert.equal(result.doubtful, result.reasons.length > 0);
    return result.reasons;
  };
  assert.deepEqual(reasons({ missingMinutes: 1000 }), []);
  assert.deepEqual(reasons({ missingMinutes: 1001 }), [{ code: 'missing-data', share: 0.01001 }]);
  assert.deepEqual(reasons({ missingMinutes: 10000 }), [{ code: 'missing-data', share: 0.1 }]);
  assert.deepEqual(reasons({ thinMonths: [2] }), [{ code: 'thin-months', months: [2] }]);
  assert.deepEqual(reasons({ thinMonths: [2, 3] }), [{ code: 'thin-months', months: [2, 3] }]);
  assert.deepEqual(reasons({ estimatedIntervals: 100 }), []);
  assert.deepEqual(reasons({ estimatedIntervals: 101 }), [{ code: 'estimated-data', share: 0.101 }]);
});
