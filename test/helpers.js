// Invented readings and plans for the tests.

import { createForecast } from '../site/js/forecast.js';
import { stepsOf } from '../site/js/steps.js';

export const utc = (text) => Date.parse(text) / 60000;

// Readings of one length, back to back, from lists of kWh.
export function readingsFrom(start, minutes, imports, exports = imports.map(() => 0)) {
  return {
    start: Float64Array.from(imports, (_, i) => start + i * minutes),
    minutes: new Uint16Array(imports.length).fill(minutes),
    import: Float64Array.from(imports),
    export: Float64Array.from(exports),
    estimated: new Uint8Array(imports.length)
  };
}

// Hourly readings in UTC from one date up to another. usage(date) gives { 18: 1 }, the kWh by hour,
// for a day; so does solar(date).
export function hourlyReadings(from, to, usage, solar = () => ({})) {
  const start = utc(`${from}T00:00Z`);
  const hours = (utc(`${to}T00:00Z`) - start) / 60;
  const at = (kwh) => Array.from({ length: hours }, (_, i) => {
    const date = new Date((start + i * 60) * 60000);
    return kwh(date)[date.getUTCHours()] ?? 0;
  });
  return readingsFrom(start, 60, at(usage), at(solar));
}

// Leaves out the readings whose start does not pass a test.
export function keep(readings, test) {
  const wanted = (_, i) => test(new Date(readings.start[i] * 60000));
  return Object.fromEntries(Object.entries(readings).map(([name, values]) => [name, values.filter(wanted)]));
}

export function fullCoverage(readings) {
  const last = readings.start.length - 1;
  const start = readings.start[0];
  const end = readings.start[last] + readings.minutes[last];
  return { start, end, minutes: end - start, missingMinutes: 0, gaps: [], leftOut: 0, estimatedMinutes: 0, exportStartsLate: false };
}

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

export function period(rate, from, to, { days = EVERY_DAY, months = null, name = 'Period' } = {}) {
  return { name, rate, days, from: from * 60, to: to * 60, months };
}

export function planOf(baseRate, periods = [], rest = {}) {
  return { clock: 'local', baseRate, periods, exportRate: 0.05, supplyPerDay: 1, ...rest };
}

export function assertClose(assert, actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-9 * Math.max(1, Math.abs(expected)), `${message ?? 'value'}: ${actual} is not ${expected}`);
}

// The assumptions about a battery that uses no power itself and keeps nothing for blackouts.
export const PLAIN = { ownUse: 0, reserve: 0 };

// What a perfect forecast fills a battery up to in each interval.
export function forecastTargets(readings, schedule, battery, strategy, settings) {
  const steps = stepsOf(readings, schedule, battery, strategy, settings, new Uint8Array(readings.start.length));
  return createForecast(readings, schedule, battery, steps, settings)(battery.capacity);
}

// The figures by year of a battery that is used in full every day, so that its savings fall with its capacity.
export function inFullUse(annualSavings, wear = 0.025) {
  const savingsByYear = Array.from({ length: 60 }, (_, i) => annualSavings * (1 - wear) ** i);
  return { annualSavings, savingsByYear, savingsLater: annualSavings <= 0 ? 0 : wear === 0 ? Infinity : (savingsByYear.at(-1) * (1 - wear)) / wear };
}
