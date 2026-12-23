import test from 'node:test';
import assert from 'node:assert/strict';
import { describeSentHours } from '../site/js/page/conversion.js';
import { busiestHours } from '../site/js/page/meter-entry.js';
import { timeZone, labelParts } from '../site/js/time.js';

const hours = (work) => Array.from({ length: 24 }, (_, hour) => work(hour));
const fitOf = (hourly) => describeSentHours(hourly, 'columns').fit;

// kWh in each local hour of what a roof makes over some months, from the height of the sun. `east` turns the panels, in hours.
function sun({ zone, latitude, longitude, months, east = 0, use = 0 }) {
  const { toLocal } = timeZone(zone);
  const hourly = new Array(24).fill(0);
  const rad = Math.PI / 180;
  for (const month of months) {
    for (let day = 1; day <= 28; day += 9) {
      const start = Date.UTC(2025, month - 1, day) / 60000;
      const tilt = -23.44 * Math.cos((2 * Math.PI * ((month - 1) * 30.4 + day + 10)) / 365) * rad;
      for (let i = 0; i < 96; i++) {
        const angle = ((i / 4 + longitude / 15 + east) % 24 - 12) * 15 * rad;
        const real = angle - east * 15 * rad;
        const height = (at) => Math.sin(latitude * rad) * Math.sin(tilt) + Math.cos(latitude * rad) * Math.cos(tilt) * Math.cos(at);
        if (height(real) <= 0) continue;
        hourly[Math.floor(labelParts(toLocal(start + i * 15)).minuteOfDay / 60)] += Math.max(height(angle) - use, 0);
      }
    }
  }
  return hourly;
}

const PLACES = {
  Sydney: ['Australia/Sydney', -33.9, 151.2], Melbourne: ['Australia/Melbourne', -37.8, 145], Mildura: ['Australia/Melbourne', -34.2, 142.2], Brisbane: ['Australia/Brisbane', -27.5, 153],
  Cairns: ['Australia/Brisbane', -16.9, 145.8], MountIsa: ['Australia/Brisbane', -20.7, 139.5], Adelaide: ['Australia/Adelaide', -34.9, 138.6], Perth: ['Australia/Perth', -32, 115.9],
  Kununurra: ['Australia/Perth', -15.8, 128.7], Hobart: ['Australia/Hobart', -42.9, 147.3], Darwin: ['Australia/Darwin', -12.5, 130.8], LordHowe: ['Australia/Lord_Howe', -31.6, 159.1]
};
const SEASONS = { year: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], winter: [6, 7], summer: [12, 1] };

test('real solar gets a tick in every part of the country, in summer, in winter and all year', () => {
  for (const [name, [zone, latitude, longitude]] of Object.entries(PLACES)) {
    for (const [season, months] of Object.entries(SEASONS)) {
      for (const use of [0, 0.2]) {
        const hourly = sun({ zone, latitude, longitude, months, use });
        assert.equal(fitOf(hourly), 'solar', `${name}, ${season}, use ${use}: ${JSON.stringify(busiestHours(hourly))}`);
      }
      // Panels that face east or west are never called wrong.
      for (const east of [-2, 2]) assert.notEqual(fitOf(sun({ zone, latitude, longitude, months, east })), 'odd', `${name}, ${season}, ${east}`);
    }
  }
});

test('the use of a home that is marked as sent never gets a tick', () => {
  const homes = {
    flat: hours(() => 1), usual: hours((h) => (h < 6 ? 0.3 : h < 9 ? 1 : h < 16 ? 0.5 : h < 22 ? 1.6 : 0.6)),
    workingAtHome: hours((h) => (h < 6 ? 0.3 : h < 9 ? 1 : h < 16 ? 0.9 : h < 22 ? 1.1 : 0.5)), cooling: hours((h) => (h > 10 && h < 20 ? 2 : 0.3)),
    withSolar: hours((h) => (h < 7 ? 0.4 : h < 9 ? 0.8 : h < 16 ? 0.05 : h < 22 ? 1.6 : 0.6)), hotWaterAtNight: hours((h) => (h < 5 ? 2 : 0.4))
  };
  for (const [name, hourly] of Object.entries(homes)) assert.equal(fitOf(hourly), 'odd', name);
  // Without any use at night it cannot be told apart for sure, but there is no tick.
  assert.equal(fitOf(hours((h) => (h >= 8 && h < 22 ? 1 : 0))), 'unsure');
  assert.equal(fitOf(hours((h) => (h >= 6 && h < 23 ? 1 : 0.1))), 'unsure');
});

test('solar on a wrong clock is pointed out, and a battery that sends in the evening is not called wrong', () => {
  const [zone, latitude, longitude] = PLACES.Hobart;
  const solar = sun({ zone, latitude, longitude, months: SEASONS.year });
  const moved = (by) => hours((h) => solar[(h + by) % 24]);
  for (const by of [10, 11, 14]) assert.equal(fitOf(moved(by)), 'odd', `${by} hours early`);
  const peak = Math.max(...solar);
  const evening = (share) => solar.map((value, h) => value * share + (h >= 17 && h < 22 ? peak : 0));
  for (const share of [0, 0.3, 1]) assert.equal(fitOf(evening(share)), 'unsure', `solar ${share}`);
  assert.equal(fitOf(solar.map((value) => value + peak * 0.005)), 'solar'); // what a battery lets through all day
});

test('the words say what to check, and no more than the hours show', () => {
  const night = hours((h) => (h >= 21 || h < 3 ? 1 : 0));
  assert.match(describeSentHours(night, 'typed').text, /^Most power is sent between .* Solar should peak near the middle of the day, so check what each name means, the place and the clock\.$/);
  assert.match(describeSentHours(hours(() => 1), 'columns').text, /^Most power is sent between .* Some is sent between 12 am and 5 am, which solar cannot do, so check what each column holds, the place and the clock\.$/);
  assert.match(describeSentHours(night, 'signed').text, /check what a minus sign means/);
  for (const none of [null, hours(() => 0)]) {
    assert.deepEqual(describeSentHours(none, 'signed'), { fit: 'unsure', text: 'No power is sent to the grid. If this home has solar, check what a minus sign means.' });
  }
});
