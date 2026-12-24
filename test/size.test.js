import test from 'node:test';
import assert from 'node:assert/strict';
import { typicalNeeds } from '../site/js/size.js';
import { summerAndWinter } from '../site/js/page/places.js';
import { describeSize, hoursText, seasonNames } from '../site/js/page/size-words.js';
import { hourlyReadings, keep, readingsFrom, utc } from './helpers.js';

const SOUTH = { summer: [12, 1, 2], winter: [6, 7, 8] };
const isSummer = (date) => [11, 0, 1].includes(date.getUTCMonth());
const plain = (text) => text.replaceAll('\u00A0', ' ');
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

// 0.5 kWh in each hour from 6 pm to 6 am and some solar around noon, more in summer.
const night = () => Object.fromEntries([18, 19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5].map((hour) => [hour, 0.5]));
const sun = (date) => (isSummer(date) ? { 9: 4, 12: 4, 15: 4 } : { 11: 1, 13: 1 });
const YEAR = hourlyReadings('2025-01-01', '2026-01-01', night, sun);

test('a typical day has the spare solar and the power bought outside the solar hours', () => {
  const { summer, winter } = typicalNeeds(YEAR, 'UTC', SOUTH);
  assert.deepEqual([summer.days, winter.days], [90, 92]);
  assert.deepEqual([summer.solar, winter.solar.typical], [{ least: 12, typical: 12, most: 12 }, 2]);
  close(summer.bought.typical, 6);
  // From the last solar hour to the first, round midnight.
  assert.deepEqual([summer.hours, winter.hours], [{ from: 16, to: 9 }, { from: 14, to: 11 }]);
  assert.equal(plain(hoursText(summer.hours)), 'from 4 pm to 9 am');
});

test('power bought in the middle of the solar hours is not counted, and at night it is', () => {
  const readings = hourlyReadings('2025-01-01', '2025-02-01', () => ({ 12: 2, 20: 3 }), () => ({ 10: 1, 14: 1 }));
  const { summer, winter } = typicalNeeds(readings, 'UTC', SOUTH);
  assert.deepEqual([summer.hours, summer.bought.typical, summer.solar.typical], [{ from: 15, to: 10 }, 3, 2]);
  assert.equal(winter, null);
});

test('the typical day is the median, so a few days do not move it', () => {
  const readings = hourlyReadings('2025-01-01', '2025-01-10', () => ({ 20: 1 }), (date) => ({ 12: date.getUTCDate() <= 2 ? 100 : date.getUTCDate() }));
  assert.deepEqual(typicalNeeds(readings, 'UTC', SOUTH).summer.solar, { least: 3, typical: 7, most: 100 });
  const even = hourlyReadings('2025-01-01', '2025-01-09', () => ({ 20: 1 }), (date) => ({ 12: date.getUTCDate() + 1 }));
  assert.equal(typicalNeeds(even, 'UTC', SOUTH).summer.solar.typical, 5.5);
});

test('only whole days count, on the local clock, also when clocks change', () => {
  const missing = keep(YEAR, (date) => !(isSummer(date) && date.getUTCHours() === 3 && date.getUTCDate() > 2));
  assert.equal(typicalNeeds(missing, 'UTC', SOUTH).summer, null); // six whole days
  // October 2025 in Hobart has a day of 23 hours, and April one of 25.
  const hobart = hourlyReadings('2025-04-01', '2025-11-01', () => ({ 0: 1 }));
  assert.equal(typicalNeeds(hobart, 'Australia/Hobart', { summer: [10], winter: [4] }).summer.days, 31);
  assert.equal(typicalNeeds(hobart, 'Australia/Hobart', { summer: [10], winter: [4] }).winter.days, 29);
  // Hourly readings on UTC+10 fall between the hours in Adelaide and are shared.
  const adelaide = readingsFrom(utc('2025-01-01T00:00Z'), 60, new Array(24 * 20).fill(1));
  const { summer } = typicalNeeds(adelaide, 'Australia/Adelaide', SOUTH);
  close(summer.bought.typical, 24);
});

test('without solar, or without any hour that sends more than it buys, the whole day counts', () => {
  for (const solar of [() => ({}), () => ({ 12: 0.1 })]) {
    const readings = hourlyReadings('2025-01-01', '2025-02-01', () => ({ 12: 2, 20: 3 }), solar);
    const { summer } = typicalNeeds(readings, 'UTC', SOUTH);
    assert.deepEqual([summer.hours, summer.bought.typical, hoursText(summer.hours)], [{ from: 0, to: 24 }, 5, 'all day']);
  }
  const always = typicalNeeds(hourlyReadings('2025-01-01', '2025-02-01', () => ({}), night), 'UTC', SOUTH).summer;
  assert.deepEqual([always.hours, always.bought.most], [{ from: 6, to: 18 }, 0]);
  const everyHour = Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [hour, 1]));
  const only = typicalNeeds(hourlyReadings('2025-01-01', '2025-02-01', () => ({}), () => everyHour), 'UTC', SOUTH).summer;
  assert.deepEqual([only.hours, only.bought.typical, hoursText(only.hours)], [null, 0, '']);
});

test('summer and winter by the clocks of a place, or by the country', () => {
  const [warm, cool] = [[12, 1, 2], [6, 7, 8]];
  for (const zone of ['Australia/Hobart', 'Australia/Brisbane', 'Australia/Perth', 'Australia/Darwin', 'Pacific/Auckland']) {
    assert.deepEqual(summerAndWinter(zone, 2025), { summer: warm, winter: cool, known: true }, zone);
  }
  for (const zone of ['Europe/London', 'America/New_York', 'Europe/Dublin']) assert.deepEqual(summerAndWinter(zone, 2025), { summer: cool, winter: warm, known: true }, zone);
  for (const zone of ['Asia/Singapore', 'UTC', 'America/Phoenix']) assert.equal(summerAndWinter(zone, 2025).known, false, zone);
});

const names = seasonNames({ ...SOUTH, known: true });
const need = (solar, bought, hours = { from: 16, to: 8 }) => {
  const spread = (value) => (Array.isArray(value) ? { least: value[0], typical: value[1], most: value[2] } : { least: value, typical: value, most: value });
  return { days: 90, hours, solar: spread(solar), bought: spread(bought) };
};
const say = (summer, winter, capacity, by = names) => describeSize({ summer, winter }, by, capacity);

test('the sentence about the size follows from the figures', () => {
  const [summer, winter] = [need([4, 20, 33], 7), need([0, 5, 12], 14)];
  assert.equal(say(summer, winter, 9.6), 'In summer there is usually enough spare solar to fill it. In winter there is usually too little spare solar to fill it. It holds at least as much as this home usually buys outside its solar hours in summer, but not in winter.');
  assert.equal(say(summer, winter, 4), 'In summer there is enough spare solar to fill it every day. In winter there is usually enough spare solar to fill it. It holds less than this home usually buys outside its solar hours.');
  assert.equal(say(summer, winter, 40), 'In summer and in winter, there is never enough spare solar in one day to fill it. It holds at least as much as this home usually buys outside its solar hours.');
  assert.equal(say(summer, winter, 25), 'In summer there is usually too little spare solar to fill it. In winter there is never enough spare solar in one day to fill it. It holds at least as much as this home usually buys outside its solar hours.');
  assert.equal(say(need([5, 6, 7], 3), need([5, 6, 7], 3), 2), 'In summer and in winter, there is enough spare solar to fill it every day. It holds less than this home usually buys outside its solar hours.');
  assert.equal(say(summer, need(5, 3), 5), 'In summer there is usually enough spare solar to fill it. In winter there is enough spare solar to fill it every day. It holds at least as much as this home usually buys outside its solar hours in winter, but not in summer.');
});

test('a stretch that is not a night is not called one', () => {
  const day = need(5, 9, { from: 13, to: 11 });
  assert.equal(say(day, day, 10), 'In summer and in winter, there is never enough spare solar in one day to fill it. It holds at least as much as this home usually buys outside its solar hours.');
});

test('without solar, a season, a capacity or a known hemisphere it still says only what is so', () => {
  const none = need(0, 12, { from: 0, to: 24 });
  assert.equal(say(none, none, 10), 'In summer and in winter, there is no spare solar to fill it. It holds less than this home usually buys in a day.');
  assert.equal(say(need(20, 7), need(2, 15, { from: 0, to: 24 }), 10), 'In summer there is enough spare solar to fill it every day. In winter there is never enough spare solar in one day to fill it. It holds less than this home usually buys in a day in winter. It holds at least as much as this home usually buys outside its solar hours in summer.');
  assert.equal(say(need(20, 7), null, 10), 'In summer there is enough spare solar to fill it every day. It holds at least as much as this home usually buys outside its solar hours in summer. Your file has too few whole days in winter to show one.');
  assert.equal(say(null, null, 10), 'Your file has too few whole days in summer or in winter to show a typical one.');
  assert.equal(say(need(20, 7), need(5, 14)), 'Enter a usable capacity to compare it with a typical day.');
  assert.equal(say(need(20, 0, null), need(20, 0, null), 10), 'In summer and in winter, there is enough spare solar to fill it every day.');
  const months = seasonNames({ ...SOUTH, known: false });
  assert.equal(say(need(20, 7), need(20, 14), 10, months), 'From Dec to Feb and from Jun to Aug, there is enough spare solar to fill it every day. It holds at least as much as this home usually buys outside its solar hours from Dec to Feb, but not from Jun to Aug.');
  assert.equal(months.summer.day, 'A day in Dec to Feb');
});

test('with all of it kept for blackouts there is nothing to compare', () => {
  assert.equal(describeSize(typicalNeeds(YEAR, 'UTC', SOUTH), seasonNames({ ...SOUTH, known: true }), 0), 'All of the battery is kept for blackouts, so there is none to use from day to day.');
});
