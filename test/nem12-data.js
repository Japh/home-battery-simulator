// Small builders for invented NEM12 files.
import assert from 'node:assert/strict';
import { DATA_CODES } from '../site/js/codes.js';
import { parseNem12 } from '../site/js/nem12.js';
import { DAY, toLabel } from '../site/js/time.js';

export const HEAD = '100,NEM12,202501010000,MADEUP,MADEUP';

export const dayOf = (date) => toLabel(+date.slice(0, 4), +date.slice(4, 6), +date.slice(6)) / DAY;

export const at = (iso) => Date.parse(iso) / 60000;

export const channelLine = (suffix, { nmi = 'HOME1', serial = 'M1', unit = 'KWH', length = 30 } = {}) =>
  `200,${nmi},E1B1,1,${suffix},N1,${serial},${unit},${length},`;

// `values` is one value for the whole day, or a list that is padded with `fill`.
export function dayLine(date, values, { length = 30, quality = 'A', update = '', fill = 0 } = {}) {
  const list = Array.isArray(values) ? values : new Array(1440 / length).fill(values);
  const all = [...list, ...new Array(1440 / length - list.length).fill(fill)];
  return `300,${date},${all.join(',')},${quality},,,${update},`;
}

export const file = (...lines) => [HEAD, ...lines, '900'].join('\r\n');

export const parse = (...lines) => parseNem12(file(...lines));

export const dates = (first, count) => Array.from({ length: count }, (_, i) =>
  new Date((dayOf(first) + i) * 86400000).toISOString().slice(0, 10).replaceAll('-', ''));

// Runs something that must throw an InputError with a listed code, and returns its details.
export function failure(run, code) {
  assert.ok(DATA_CODES.errors.includes(code), `${code} is not listed`);
  let details;
  assert.throws(run, (error) => {
    details = error.details;
    return error.name === 'InputError' && error.code === code;
  });
  return details;
}

export function badLine(run, expected) {
  const details = failure(run, 'bad-line');
  assert.ok(DATA_CODES.reasons.includes(details.reason), `${details.reason} is not listed`);
  for (const [key, value] of Object.entries(expected)) assert.equal(details[key], value, key);
}

export function issue(issues, code) {
  assert.ok(DATA_CODES.issues.includes(code), `${code} is not listed`);
  return issues.find((entry) => entry.code === code);
}
