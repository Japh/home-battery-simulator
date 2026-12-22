import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleNem12 } from '../site/js/example.js';

const records = exampleNem12().split('\r\n').map((line) => line.split(','));

test('the example is the same every time', () => {
  assert.equal(exampleNem12(), exampleNem12());
});

test('the example covers a full year of import and export', () => {
  const days = records.filter(([type]) => type === '300');
  assert.equal(days.length, 2 * 365);
  assert.equal(new Set(days.map((record) => record[1])).size, 365);
  for (const record of days) {
    const values = record.slice(2, 50).map(Number);
    assert.ok(values.every((value) => Number.isFinite(value) && value >= 0));
    assert.equal(record[50], 'A');
  }
});

test('the example home uses and exports the expected amounts', () => {
  const total = (rows) => rows.flatMap((record) => record.slice(2, 50)).reduce((sum, value) => sum + Number(value), 0);
  const days = records.filter(([type]) => type === '300');
  const imported = total(days.slice(0, 365));
  const exported = total(days.slice(365));
  // Fixed totals, so that an accidental change to the example is noticed.
  assert.equal(Math.round(imported), 3980);
  assert.equal(Math.round(exported), 4282);
});
