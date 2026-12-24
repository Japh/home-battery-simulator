// What a battery saves in each year as it wears: by hand, and for invented homes against running every single year. HOMES=200
// checks more homes, and says how far off the years with a forecast are.

import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate, savedAfter } from '../site/js/results.js';
import { describeAnswer, rankQuotes } from '../site/js/page/verdict-words.js';
import { describeSavings, layOut, savingsByYear, savingsNote } from '../site/js/page/savings-chart.js';
import { assertClose, fullCoverage, hourlyReadings, period, PLAIN, planOf } from './helpers.js';
import { inventHome, randomFrom } from './homes.js';

// ---- By hand

// A year without solar at 40c from 17:00 to 21:00 and 20c at other times, with no supply charge. The battery fills up from
// the grid before 17:00 each day. `use` has the kWh by hour.
const EVENING = (kwh) => ({ 17: kwh / 4, 18: kwh / 4, 19: kwh / 4, 20: kwh / 4 });
function evenings(use, battery, { hours = 4, ...rest } = {}) {
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => use);
  const plan = planOf(0.2, [period(0.4, 17, 17 + hours)], { exportRate: 0, supplyPerDay: 0 });
  return calculate({
    readings, coverage: fullCoverage(readings), plan, zone: 'UTC', efficiency: 1, ...PLAIN, wear: 0.025,
    quotes: [{ id: '1', name: 'Quote 1', price: 3000, power: 10, warrantyYears: 10, ...battery }], ...rest
  });
}
const gridOf = ({ quotes: [quote] }) => {
  assert.equal(quote.best, 'grid');
  return quote.strategies.grid;
};
const DAYS = 365.25;
const left = (year, wear = 0.025) => (1 - wear) ** (year - 1);
const TEN = (1 - 0.975 ** 10) / 0.025; // 1 + 0.975 + 0.975^2 + ..., for ten years: 8.947

test('a battery with capacity to spare saves as much when it is worn', () => {
  // 4 kWh a day are bought at 20c instead of 40c: 80c a day. The first charge fills all of the battery, and what is over 4 kWh
  // is still in it at the end. That is 6 kWh or $1.20 in year 1, and less when it holds less.
  const { savingsByYear, givenByYear, warrantySavings, payback, breakEvenPrice, forecast } = gridOf(evenings(EVENING(4), { capacity: 10 }));
  for (const year of [1, 2, 10, 28]) {
    assertClose(assert, savingsByYear[year - 1], DAYS * 0.8 - (10 * left(year) - 4) * 0.2, `year ${year}`);
    assertClose(assert, givenByYear[year - 1], DAYS * 4);
  }
  // Ten years are $2,922 less what is left over: 0.2 x (10 x 8.947 - 10 x 4) = $9.89. The price of $3,000 takes about $88 more.
  assertClose(assert, warrantySavings, 2922 - 0.2 * (10 * TEN - 40));
  assert.equal(Math.round(breakEvenPrice), 2912);
  assertClose(assert, payback, 10 + (3000 - warrantySavings) / savingsByYear[10]);
  assert.equal(payback.toFixed(2), '10.30');
  // With a forecast it is only filled with the 4 kWh, so nothing is left over in any year.
  for (const year of [1, 2, 10, 28]) assert.equal(forecast.savingsByYear[year - 1].toFixed(2), '292.20', `year ${year} with a forecast`);
  assert.equal(forecast.warrantySavings.toFixed(2), '2922.00');
});

test('a battery that is used in full saves less by the wear each year', () => {
  // 5 of the 10 kWh come from the battery: $1.00 a day.
  const { savingsByYear, givenByYear, warrantySavings, payback } = gridOf(evenings(EVENING(10), { capacity: 5 }));
  for (const year of [1, 2, 10, 28]) {
    assertClose(assert, savingsByYear[year - 1], DAYS * left(year), `year ${year}`);
    assertClose(assert, givenByYear[year - 1], DAYS * 5 * left(year));
  }
  assertClose(assert, warrantySavings, DAYS * TEN); // $3,267.80
  // After nine years it is 365.25 x (1 - 0.975^9) / 0.025 = $2,977.00. The other $23.00 are 0.08 of the $290.82 of year 10.
  assert.equal(payback.toFixed(2), '9.08');
});

test('without wear all years are the same', () => {
  const { savingsByYear, annualSavings, payback } = gridOf(evenings(EVENING(10), { capacity: 5 }, { wear: 0 }));
  assert.ok(savingsByYear.length >= 28 && savingsByYear.every((one) => one === annualSavings));
  assertClose(assert, payback, 3000 / DAYS);
});

test('spare capacity with losses', () => {
  // It buys 5 kWh to give 4: 4 x 40c - 5 x 20c = 60c a day, and 5 kWh of the first charge are left over in year 1.
  const { savingsByYear } = gridOf(evenings(EVENING(4), { capacity: 10 }, { efficiency: 0.8 }));
  for (const year of [1, 10, 20]) assertClose(assert, savingsByYear[year - 1], DAYS * 0.6 - (10 * left(year) - 5) * 0.2, `year ${year}`);
});

test('a battery held back by its power limit does not lose by wear', () => {
  // Of 4 kWh in one hour it can give 2 at 2 kW: 40c a day. The other 8 kWh of the first charge are left over in year 1.
  const { savingsByYear } = gridOf(evenings({ 17: 4 }, { capacity: 10, power: 2 }, { hours: 1 }));
  for (const year of [1, 10, 20]) assertClose(assert, savingsByYear[year - 1], DAYS * 0.4 - (10 * left(year) - 2) * 0.2, `year ${year}`);
});

test('what a battery uses itself does not get less, so a worn one can add to the bills', () => {
  // 1 kWh a day saves 20c. At 20 W it uses 0.4 kWh at 20c and 0.08 at 40c itself: 11.2c a day. So year N saves 20c x 0.975^(N-1) - 11.2c
  // a day, which is above 0 up to year 23, as 0.975^22 is 0.573 and 0.975^23 is 0.559. By then it is 365.25 x (0.2 x 17.656 - 0.112 x 23) = $348.87.
  const run = (price, warrantyYears = 10) => gridOf(evenings(EVENING(10), { capacity: 1, price, warrantyYears }, { ownUse: 20 }));
  const { savingsByYear, payback } = run(348);
  for (const year of [1, 10, 23, 24, 28]) assertClose(assert, savingsByYear[year - 1], DAYS * (0.2 * left(year) - 0.112), `year ${year}`);
  assert.ok(savingsByYear[22] > 0 && savingsByYear[23] < 0);
  assert.ok(payback > 22 && payback < 23);
  assert.equal(run(350).payback, null);
  // Over 30 years: 365.25 x (0.2 x (1 - 0.975^30) / 0.025 - 0.112 x 30) = $327.60, less than after 23.
  const long = run(348, 30);
  assert.equal(long.warrantySavings.toFixed(2), '327.60');
  assert.equal(long.breakEvenPrice, long.warrantySavings);
});

test('payback after the years that are listed is told from never', () => {
  // With wear of 10% and 365.25 in the first year, no more than 365.25 / 0.1 can ever be saved.
  const run = (price) => gridOf(evenings(EVENING(10), { capacity: 5, price }, { wear: 0.1 }));
  assert.equal(run(3652).payback, Infinity);
  assert.equal(run(3653).payback, null);
});

test('savings that are lost again are not called paid back at the end of the warranty', () => {
  // As above with wear of 10%. The first six years save, and that is 365.25 x (0.2 x (1 - 0.9^6) / 0.1 - 0.112 x 6) = $96.83. After ten it is $66.71.
  const result = evenings(EVENING(10), { capacity: 1, price: 90 }, { ownUse: 20, wear: 0.1 });
  const quote = result.quotes[0];
  const figures = gridOf(result);
  assert.ok(figures.payback > 4 && figures.payback < 6);
  assert.equal(figures.warrantySavings.toFixed(2), '66.71');
  const { headline, lead } = describeAnswer(rankQuotes(result), result, { plan: planOf(0.2, [period(0.4, 17, 21)]), ownUse: 20 }, 'dollar');
  assert.equal(headline, 'This battery would not leave you ahead when its warranty ends.');
  assert.match(lead.replaceAll('\u00A0', ' '), /^Its savings would reach its price in about 4\.\d years, but it would add to your bills later on as it wears\. When its 10-year warranty ends, you would be about \$24 short\./);
  // The top of the curve is in the chart, though it falls again.
  const chart = describeSavings(quote, '$');
  const at = layOut({ ...chart, price: 1 }, 700, '$');
  assert.ok(at.points.every(([, y]) => y >= 6 && y <= at.bottom));
  assertClose(assert, savingsByYear(chart)[9][2], savedAfter(10, figures));
  assert.equal(savingsNote(quote, '$'), '$32 in the first year and $13 added to your bills in year 10, as the battery wears.');
});

test('how the savings go on is said as it is for each quote', () => {
  const say = (...of) => savingsNote(evenings(...of).quotes[0], '$');
  assert.equal(say(EVENING(10), { capacity: 5 }), '$365 in the first year and $291 in year 10, as the battery wears.');
  assert.equal(say(EVENING(4), { capacity: 10 }), '$291 in the first year, and about the same in every year of the warranty.');
  assert.equal(say(EVENING(10), { capacity: 5 }, { wear: 0 }), '$365 in the first year, and the same in every other year.');
  assert.equal(say(EVENING(10), { capacity: 5, warrantyYears: 1 }), '$365 in the first year.');
});

// ---- Against every single year

const HOMES = Number(process.env.HOMES ?? 12);
const FIRST = Number(process.env.FIRST ?? 1);
const CHARTED = 28; // years that are compared, as many as a chart shows at least

// The figures of every way of running a battery, with and without a forecast, by name.
const casesOf = ({ quotes: [{ strategies }] }) => Object.entries(strategies)
  .flatMap(([way, figures]) => [[way, figures], ...(figures.forecast ? [[`${way} with a forecast`, figures.forecast]] : [])]);

test(`${HOMES} homes: the years come to the same as running each of them on its own`, () => {
  const off = { savings: [], given: [], warranty: [], payback: [] };
  for (let seed = FIRST; seed < FIRST + HOMES; seed++) {
    const { readings, plan, zone, battery, efficiency, ownUse, reserve, price } = inventHome(seed);
    const { pick } = randomFrom(seed + 5000);
    const [wear, warrantyYears] = [pick([0.01, 0.025, 0.05, 0.2]), pick([5, 10, 15, 20])];
    const run = (capacity, wearing) => calculate({
      readings, coverage: fullCoverage(readings), plan, zone, efficiency, ownUse, reserve, wear: wearing, quotes: [{ id: '1', name: 'Quote', price, ...battery, capacity, warrantyYears }]
    });
    // Each year is a new battery of what is left of the capacity. A forecast that saves no more is as good as none.
    const years = Array.from({ length: CHARTED }, (_, i) => run(battery.capacity * (1 - wear) ** i, 0).quotes[0].strategies);
    const result = run(battery.capacity, wear);
    const [{ best, strategies }] = result.quotes;
    for (const { warrantySavings } of Object.values(strategies)) assert.ok(warrantySavings <= strategies[best].warrantySavings + 2e-6, `home ${seed}: ${best} is not the best`);
    for (const [name, figures] of casesOf(result)) {
      const note = `home ${seed}, ${name}`;
      const [way, ...isSmart] = name.split(' ');
      const exact = years.map((strategies) => (isSmart.length > 0 ? strategies[way].forecast : null) ?? strategies[way]);
      const saved = exact.map(({ annualSavings }) => annualSavings);
      assert.equal(figures.annualSavings, saved[0], note);
      assert.equal(figures.savingsByYear[0], saved[0], note);
      const [sums, exactSums] = [figures.savingsByYear, saved].map((list) => (count) => list.slice(0, count).reduce((sum, one) => sum + one, 0));
      const room = isSmart.length > 0 ? 1 : 1e-6;
      const paid = saved.findIndex((_, i) => exactSums(i + 1) >= price);
      const errors = {
        savings: saved.map((one, i) => Math.abs(one - figures.savingsByYear[i])), given: exact.map(({ energy }, i) => Math.abs(energy.delivered + energy.ownStored - figures.givenByYear[i])),
        warranty: [Math.abs(exactSums(warrantyYears) - sums(warrantyYears))],
        payback: paid < 0 || saved[0] <= 0 ? [] : [Math.abs(paid + (price - exactSums(paid)) / saved[paid] - figures.payback)]
      };
      assertAll(errors, { savings: room, given: isSmart.length > 0 ? 5 : 1e-6, warranty: room, payback: isSmart.length > 0 ? 0.05 : 1e-6 }, note);
      if (isSmart.length > 0) for (const [kind, list] of Object.entries(errors)) off[kind].push(...list);
    }
  }
  const spread = (list) => { const order = list.toSorted((a, b) => a - b); return `${(order[order.length >> 1] ?? 0).toFixed(4)} typical, ${(order.at(-1) ?? 0).toFixed(4)} at most of ${list.length}`; };
  if (process.env.HOMES) console.log(Object.entries(off).map(([kind, list]) => `${kind} with a forecast, off by: ${spread(list)}`).join('\n'));
});

function assertAll(errors, rooms, note) {
  for (const [kind, list] of Object.entries(errors)) assert.ok(list.every((error) => error <= rooms[kind]), `${note}: ${kind} is off by ${Math.max(...list)}`);
}
