import test from 'node:test';
import assert from 'node:assert/strict';
import { isTimeZone, labelParts, timeZone, toLabel } from '../site/js/time.js';

const utc = (text) => Date.parse(text) / 60000;

test('labels convert to and from calendar parts', () => {
  assert.deepEqual(labelParts(toLabel(2024, 2, 29, 95)), { year: 2024, month: 2, day: 29, weekday: 4, minuteOfDay: 95 });
});

test('Sydney clocks go back: 02:30 happens twice, earlier instant first', () => {
  const zone = timeZone('Australia/Sydney');
  assert.deepEqual(zone.fromLocal(toLabel(2025, 4, 6, 150)), [utc('2025-04-05T15:30Z'), utc('2025-04-05T16:30Z')]);
  assert.equal(zone.fromLocal(toLabel(2025, 4, 6, 180)).length, 1);
  assert.equal(zone.fromLocal(toLabel(2025, 4, 6, 119)).length, 1);
});

test('Sydney clocks go forward: 02:30 does not happen', () => {
  const zone = timeZone('Australia/Sydney');
  assert.deepEqual(zone.fromLocal(toLabel(2025, 10, 5, 150)), []);
  assert.deepEqual(zone.fromLocal(toLabel(2025, 10, 5, 180)), [utc('2025-10-04T16:00Z')]);
  assert.equal(zone.offsetAt(utc('2025-10-04T15:59Z')), 600);
  assert.equal(zone.offsetAt(utc('2025-10-04T16:00Z')), 660);
});

test('standard time ignores daylight saving in both hemispheres', () => {
  for (const [name, offset] of [['Australia/Hobart', 600], ['Australia/Adelaide', 570], ['Australia/Brisbane', 600],
    ['Europe/London', 0], ['Europe/Dublin', 0], ['America/New_York', -300], ['Australia/Lord_Howe', 630]]) {
    const zone = timeZone(name);
    assert.equal(zone.standardOffsetAt(utc('2025-01-15T00:00Z')), offset, name);
    assert.equal(zone.standardOffsetAt(utc('2025-07-15T00:00Z')), offset, name);
  }
});

test('every quarter hour of a year maps to local time and back', () => {
  for (const name of ['Australia/Adelaide', 'Australia/Lord_Howe', 'America/New_York']) {
    const zone = timeZone(name);
    for (let instant = utc('2025-01-01T00:00Z'); instant < utc('2026-01-01T00:00Z'); instant += 15) {
      assert.ok(zone.fromLocal(zone.toLocal(instant)).includes(instant), `${name} ${instant}`);
    }
  }
});

test('unknown zones are refused', () => {
  assert.equal(isTimeZone('Mars/Base'), false);
  assert.equal(isTimeZone(undefined), false);
  assert.throws(() => timeZone('Mars/Base'), RangeError);
});
