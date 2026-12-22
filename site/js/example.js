// An invented home, as NEM12 text: one year of 30 minute readings with solar.
// The shapes and amounts are made up. They are not based on any real home or meter.

import { DAY, labelParts, toLabel } from './time.js';

const FIRST_DAY = toLabel(2025, 1, 1) / DAY;
const DAYS = 365;
const SLOTS = 48;

// A small repeatable random number generator (mulberry32), so the example is always the same.
function randomNumbers(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A bump of the given height, centred on an hour of the day.
function bump(hour, centre, width, height) {
  return height * Math.exp(-(((hour - centre) / width) ** 2));
}

export function exampleNem12() {
  const random = randomNumbers(20250101);
  const imports = [];
  const exports = [];
  for (let d = 0; d < DAYS; d++) {
    const { year, month, day, weekday } = labelParts((FIRST_DAY + d) * DAY);
    const date = `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
    const summer = Math.cos(2 * Math.PI * (d - 10) / 365); // 1 in mid January, -1 in mid July
    const daylight = 12 + 2.4 * summer;
    const sky = 0.3 + 0.7 * random();
    const weekend = weekday === 0 || weekday === 6;
    const importValues = [];
    const exportValues = [];
    for (let slot = 0; slot < SLOTS; slot++) {
      const hour = (slot + 0.5) / 2;
      const demand = (0.3
        + bump(hour, 7.5, 1.2, weekend ? 0.5 : 1.1)
        + bump(hour, 13, 3, weekend ? 0.8 : 0.3)
        + bump(hour, 19, 2, 1.9 - 0.5 * summer)) * (0.7 + 0.6 * random());
      const sun = Math.sin(Math.PI * (hour - (12 - daylight / 2)) / daylight);
      const up = Math.abs(hour - 12) < daylight / 2;
      const solar = up ? (3.9 + 1.3 * summer) * sun * sky * (0.85 + 0.15 * random()) : 0;
      const net = (demand - solar) / 2; // kWh in half an hour
      importValues.push(Math.max(net, 0).toFixed(3));
      exportValues.push(Math.max(-net, 0).toFixed(3));
    }
    imports.push(`300,${date},${importValues.join(',')},A,,,20260101000000,`);
    exports.push(`300,${date},${exportValues.join(',')},A,,,20260101000000,`);
  }
  return [
    '100,NEM12,202601010000,EXAMPLE,EXAMPLE',
    '200,EXAMPLE001,E1B1,1,E1,N1,EXAMPLE,KWH,30,',
    ...imports,
    '200,EXAMPLE001,E1B1,1,B1,N1,EXAMPLE,KWH,30,',
    ...exports,
    '900',
    ''
  ].join('\r\n');
}
