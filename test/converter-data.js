// One invented home, written as files of many shapes.
import assert from 'node:assert/strict';
import { CONVERTER_CODES } from '../site/js/codes.js';
import { parseNem12, writeNem12 } from '../site/js/nem12.js';
import { buildReadings, suggestRoles } from '../site/js/readings.js';
import { readTable } from '../site/js/table.js';
import { DAY, labelParts, timeZone } from '../site/js/time.js';

export const HOBART = 'Australia/Hobart';
export const pad = (number) => String(number).padStart(2, '0');
export const dateText = (label) => {
  const { year, month, day } = labelParts(label);
  return `${pad(day)}/${pad(month)}/${year}`;
};
export const timeText = (label) => {
  const { minuteOfDay } = labelParts(label);
  return `${pad(Math.floor(minuteOfDay / 60))}:${pad(minuteOfDay % 60)}`;
};

// Readings from local midnight to local midnight, every value different.
export function usage(from, to, minutes, zoneName = HOBART) {
  const zone = timeZone(zoneName);
  const [start] = zone.fromLocal(Date.parse(from) / 60000);
  const [end] = zone.fromLocal(Date.parse(to) / 60000);
  return Array.from({ length: (end - start) / minutes }, (_, i) =>
    ({ start: start + i * minutes, minutes, import: (i + 1) / 4000, export: (i * 7 % 1000) / 8000 }));
}

// The same readings as NEM12 made without the converter. `unknown` says which are missing. `quality` is of all that are not
// estimated: U, as from a table without a quality column, or A.
export function direct(readings, { offset = 600, unknown = () => false, estimated = () => false, quality = 'U' } = {}) {
  const channel = (direction, suffix) => {
    const days = new Map();
    for (const reading of readings) {
      const label = reading.start + offset;
      const day = Math.floor(label / DAY);
      const count = DAY / reading.minutes;
      if (!days.has(day)) days.set(day, { minutes: reading.minutes, values: new Float64Array(count).fill(NaN), quality: quality.repeat(count) });
      const record = days.get(day);
      const slot = (label % DAY) / reading.minutes;
      if (estimated(reading)) record.quality = `${record.quality.slice(0, slot)}E${record.quality.slice(slot + 1)}`;
      if (!unknown(reading)) record.values[slot] = reading[direction];
    }
    return { nmi: 'X', suffix, serial: 'X', direction, days };
  };
  return writeNem12({ channels: [channel('import', 'E1'), channel('export', 'B1')], offsetMinutes: offset });
}

export function readingsOf(nem12) {
  const data = parseNem12(nem12);
  assert.equal(data.converted, true);
  return buildReadings(data, { roles: suggestRoles(data.channels), noExport: 'none' });
}

// What the reader finds in each interval of one channel, as text such as '20250406: 1 ? 0.5'.
export function dayValues(nem12, suffix = 'E1') {
  const { channels } = parseNem12(nem12);
  const channel = channels.find((one) => one.suffix === suffix);
  return Object.fromEntries([...channel.days].map(([day, { values }]) =>
    [new Date(day * DAY * 60000).toISOString().slice(0, 10), [...values].map((value) => (Number.isNaN(value) ? '?' : value))]));
}

export const long = (overrides = {}) => ({
  headerRow: 0, layout: 'long', dateColumn: 0, timeColumn: 1, timeMarks: 'start', dateOrder: 'dmy',
  clock: { type: 'local', zone: HOBART, offsetMinutes: 600 },
  energy: { kind: 'columns', import: 2, export: null },
  wide: null, unit: 'kWh', qualityColumn: null, decimal: '.', ...overrides
});

export const table = (...lines) => readTable(lines.join('\n'));

// Runs something that must throw an InputError with a listed code, and returns its details.
export function refused(run, code) {
  assert.ok(CONVERTER_CODES.errors.includes(code), `${code} is not listed`);
  let details;
  assert.throws(run, (error) => {
    details = error.details;
    return error.name === 'InputError' && error.code === code;
  });
  if (code === 'bad-row') assert.ok(CONVERTER_CODES.reasons.includes(details.reason), `${details.reason} is not listed`);
  return details;
}

export function noted({ issues }, code) {
  assert.ok(CONVERTER_CODES.issues.includes(code), `${code} is not listed`);
  return issues.find((entry) => entry.code === code);
}
