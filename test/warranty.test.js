// Warranties that also have a limit on the energy a battery gives out, and how much a battery is used. By hand.

import test from 'node:test';
import assert from 'node:assert/strict';
import { atPrice, calculate, comparedSavings, endOf, savedAfter } from '../site/js/results.js';
import { describeBest, describeCycles } from '../site/js/page/bill-parts.js';
import { peaksText } from '../site/js/page/leaves-out.js';
import { checkQuoteEntry, newQuotes, summariseQuotes } from '../site/js/page/quote-entry.js';
import { describeQuoteLines, quoteLinesLabel } from '../site/js/page/quotes-chart.js';
import { describeSavings, savingsLabel, savingsNote } from '../site/js/page/savings-chart.js';
import { describeAnswer, describeBigger, describeCard, rankQuotes } from '../site/js/page/verdict-words.js';
import { earlyText, earlyWithForecast, energyText, lengthText } from '../site/js/page/warranty-words.js';
import { assertClose, fullCoverage, hourlyReadings, period, PLAIN, planOf } from './helpers.js';
import { inventHome } from './homes.js';

const plain = (text) => text.replaceAll('\u00A0', ' ');
const EVENING = { 17: 1, 18: 1, 19: 1, 20: 1 }; // 4 kWh at 40c, and power is 20c at other times
const plan = planOf(0.2, [period(0.4, 17, 21, { name: 'Peak' })], { supplyPerDay: 0 });

function run(quotes, { use = EVENING, solar = {}, ...rest } = {}) {
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => use, () => solar);
  return calculate({
    readings, coverage: fullCoverage(readings), plan, zone: 'UTC', efficiency: 1, ...PLAIN, wear: 0,
    quotes: quotes.map((quote, i) => ({ id: String(i + 1), name: `Quote ${i + 1}`, price: 2000, capacity: 10, power: 10, warrantyYears: 10, ...quote })), ...rest
  });
}
const bestOf = ({ quotes: [quote] }) => quote.strategies[quote.best];
const say = (result) => describeAnswer(rankQuotes(result), result, { plan, ownUse: 0 }, 'dollar');

test('a limit that is reached ends the warranty and its savings', () => {
  // 4 kWh a day are 365.25 x 4 = 1,461 kWh a year, so 7,305 kWh take 5 years. A year saves 365.25 x 4 x 20c = $292.20, less $1.20
  // for the 6 kWh of the first charge that are left over.
  const result = run([{ warrantyEnergy: 7305 }]);
  const figures = bestOf(result);
  assertClose(assert, figures.earlyEnd, 5);
  assertClose(assert, figures.warrantySavings, 5 * 291);
  assertClose(assert, figures.gain, 5 * 291 - 2000);
  assertClose(assert, figures.breakEvenPrice, 5 * 291);
  assertClose(assert, figures.warrantyGiven, 7305);
  assertClose(assert, figures.payback, 2000 / 291); // the battery goes on
  const { headline, lead } = say(result);
  assert.equal(headline, 'This battery would not pay for itself before its warranty ends.'); // without the limit it does
  assert.match(plain(lead), /^It would take about 6\.9 years\. When its warranty ends, you would be about \$545 short\. Its warranty would end after about 5 years, when the battery has given out the 7\.305 MWh that the warranty covers\. /);
  assert.equal(plain(say(run([{}])).headline), 'This battery would pay for itself in about 6.9 years.');
  const tried = atPrice(result.quotes[0], 1000).strategies.grid;
  assertClose(assert, tried.gain, 455);
});

test('a warranty that ends within its first year', () => {
  // 146.1 kWh are given out after a tenth of a year, when $29.10 of the price of $200 are saved.
  assert.match(plain(say(run([{ price: 200, warrantyEnergy: 146.1 }])).lead), /^It would take less than a year\. When its warranty ends, you would be about \$171 short\. Its warranty would end after less than a year, when/);
});

test('a limit that is reached in the middle of a year', () => {
  assertClose(assert, bestOf(run([{ warrantyEnergy: 1461 * 5.5 }])).warrantySavings, 5.5 * 291);
  // In full use a battery of 2 kWh gives out 730.5 kWh in year 1 and 10% less in year 2, of which half is needed.
  const worn = bestOf(run([{ capacity: 2, warrantyEnergy: 730.5 * 1.45 }], { wear: 0.1 }));
  assertClose(assert, worn.earlyEnd, 1.5);
  assertClose(assert, worn.warrantySavings, 146.1 * 1.45);
});

test('a limit that is never reached changes nothing', () => {
  for (const wear of [0, 0.025]) {
    const [without, high, exact] = [{}, { warrantyEnergy: 14611 }, { warrantyEnergy: 14610 }].map((quote) => run([quote], { wear, price: 500 }));
    for (const one of [high, exact]) {
      assert.deepEqual({ ...one, quotes: one.quotes.map((quote) => ({ ...quote, warrantyEnergy: null })) }, without);
      assert.deepEqual(say(one).lead, say(without).lead);
      assert.equal(describeSavings(one.quotes[0], '$').end, 10);
    }
  }
  assert.throws(() => run([{ warrantyEnergy: 0 }]));
});

test('each way of running a battery has an end of its own, which can change the best way', () => {
  // 3 kWh of solar a day and room for 4. Kept for the highest rate that gives 3 kWh, and with 1 kWh from the grid 4. 7,305 kWh last
  // 6.67 and 5 years. A day saves 3 x 40c - 3 x 5c = $1.05, or $1.25 with the grid: $2,557 against $2,283.
  const at = (quote) => run([{ capacity: 4, ...quote }], { solar: { 10: 3 } }).quotes[0];
  assert.equal(at({}).best, 'grid');
  const limited = at({ warrantyEnergy: 7305 });
  assertClose(assert, endOf(limited, limited.strategies.grid), 5);
  assertClose(assert, endOf(limited, limited.strategies.highest), 20 / 3);
  assertClose(assert, limited.strategies.highest.warrantySavings, 365.25 * 1.05 * 20 / 3);
  assertClose(assert, limited.strategies.grid.warrantySavings, 365.25 * 1.25 * 5);
  assert.equal(limited.best, 'any'); // which does the same here as keeping it for the highest rate, and is first in the table
});

test('a way that costs money is not chosen for ending the warranty sooner', () => {
  // Every way adds to the bills. Used up sooner, a warranty counts fewer of those years, which is no reason to run it that way.
  const quote = { warrantyYears: 10, warrantyEnergy: 9000, best: 'any' };
  const slow = { earlyEnd: null, annualSavings: -100, warrantySavings: -1000, savingsByYear: new Array(10).fill(-100) };
  const fast = { earlyEnd: 2, annualSavings: -300, warrantySavings: -600, savingsByYear: new Array(10).fill(-300) };
  assert.equal(comparedSavings(quote, slow), -1000);
  assert.equal(comparedSavings(quote, fast), -3000);
  assert.equal(comparedSavings(quote, { ...fast, warrantySavings: 600 }), 600);
  const saving = { ...slow, annualSavings: 20 }; // in the first year, before it wears
  assert.equal(plain(describeBest({ ...quote, strategies: { any: saving, highest: fast } }, ['any', 'highest']).text), 'The answer above uses the way that costs you the least over 10 years, as if the warranty had no energy limit.');

  // A home where every way costs money over 30 years, and one that fills up from the grid most often reaches the limit first.
  const { readings, plan: own, zone, efficiency, ownUse, reserve } = inventHome(42);
  const [free, limited] = [null, 11600].map((warrantyEnergy) => calculate({ readings, coverage: fullCoverage(readings), plan: own, zone, efficiency, ownUse, reserve, wear: 0.025, quotes: [{ id: '1', name: 'A', price: 3000, capacity: 5, power: 5, warrantyYears: 30, warrantyEnergy }] }).quotes[0]);
  assert.ok(Object.values(free.strategies).every(({ warrantySavings }) => warrantySavings < 0));
  const most = Object.keys(limited.strategies).reduce((a, b) => (limited.strategies[b].warrantySavings > limited.strategies[a].warrantySavings ? b : a));
  assert.notEqual(most, free.best); // as fewer of its years are counted
  assert.equal(limited.best, free.best);
});

test('every way, with a forecast too, ends once it has given out the limit', () => {
  let [early, checked] = [0, 0];
  for (let seed = 1; seed <= 25; seed++) {
    const { readings, plan: own, zone, battery, price, efficiency, ownUse, reserve } = inventHome(seed);
    const { quotes: [quote] } = calculate({ readings, coverage: fullCoverage(readings), plan: own, zone, efficiency, ownUse, reserve, wear: 0.025, quotes: [{ id: '1', name: 'A', price, warrantyYears: 10, warrantyEnergy: 9000, ...battery }] });
    for (const { forecast, ...rule } of Object.values(quote.strategies)) {
      for (const figures of [rule, forecast].filter(Boolean)) {
        const end = endOf(quote, figures);
        assertClose(assert, figures.warrantySavings, savedAfter(end, figures));
        assert.ok(end === 10 ? figures.warrantyGiven <= 9000 + 1e-6 : Math.abs(figures.warrantyGiven - 9000) < 1e-6);
        if (end < 10) early++;
      }
      // A forecast buys less, but gives out no more, so the same way never ends sooner with one or saves less over the warranty.
      if (forecast) {
        checked++;
        assert.ok(endOf(quote, forecast) >= endOf(quote, rule) - 1e-6 && forecast.warrantySavings >= rule.warrantySavings - 1e-3, `home ${seed}`);
      }
    }
  }
  assert.ok(early > 5 && checked > 5, `${early} ${checked}`);
});

test('full cycles and energy', () => {
  // 4 kWh a day from 10 kWh: 146.1 full cycles. With 80% efficiency 5 kWh leave the battery to give 4.
  assertClose(assert, bestOf(run([{}])).cycles, 146.1);
  assertClose(assert, bestOf(run([{}], { efficiency: 0.8 })).cycles, 182.625);
  const { rows, head, about } = describeCycles(run([{}, { warrantyEnergy: 7305 }, { warrantyEnergy: 30000 }]), 0);
  assert.equal(head.length, 4);
  assert.deepEqual(rows.map((row) => row.map(plain)), [
    ['Quote 1', 'About 146', 'About 14.6 MWh', 'None entered'], ['Quote 2', 'About 146', 'About 7.3 MWh', '7.305 MWh, reached after about 5 years'],
    ['Quote 3', 'About 146', 'About 14.6 MWh', '30 MWh, not reached within 10 years']
  ]);
  assert.doesNotMatch(about, /to run itself/);
  const alone = describeCycles(run([{}]), 20);
  assert.equal(alone.head.length, 3);
  assert.match(alone.about, /to your home and to run itself, until its warranty ends\.$/);
  assert.deepEqual([999, 1000, 30000].map(energyText).map(plain), ['999 kWh', '1 MWh', '30 MWh']);
});

test('lengths are said as they are', () => {
  const at = (earlyEnd, warrantyYears = 10) => plain(lengthText({ warrantyYears, warrantyEnergy: 30000, best: 'any', strategies: { any: { earlyEnd } } }));
  assert.deepEqual([null, 7.41, 9.97, 0.4, 0.97, 27.31].map((end) => at(end, end > 25 ? 30 : 10)), ['10 years', 'about 7.4 years', 'just under 10 years', 'less than a year', 'about 1 year', 'about 27.3 years']);
});

test('the chart, the card and the steps use the end of each', () => {
  const result = run([{ warrantyEnergy: 7305 }, { capacity: 12 }, { capacity: 2, price: 500 }]);
  const [one] = result.quotes;
  assertClose(assert, describeSavings(one, '$').end, 5);
  assert.match(plain(savingsLabel(describeSavings(one, '$'), 6.9, '$')), /When the warranty ends after about 5 years, you are \$545 short\.$/);
  assert.equal(savingsNote(one, '$'), '$291 in the first year, and the same in every other year.');
  assert.equal(plain(describeCard(one, '$').after), 'after about 5 years');
  const lines = describeQuoteLines(result.quotes, '$');
  assert.equal(lines.shared, null);
  assert.match(plain(quoteLinesLabel(lines)), /Quote 1: would take 6\.9 years, and \$545 short when its warranty ends after about 5 years\./);
  const [, step] = describeBigger(rankQuotes(result), '$').steps;
  assert.ok(step.notes.map(plain).includes('Its warranty would also last longer: 10 years, not about 5 years.'));
  assert.equal(step.addsLabel, 'Saves over its own warranty');
});

test('a forecast that ends the warranty at another time is said to', () => {
  const quote = { warrantyYears: 10, warrantyEnergy: 30000, best: 'grid', strategies: { grid: { earlyEnd: 7.4, annualSavings: 500, warrantySavings: 3700, forecast: { earlyEnd: 6.8, annualSavings: 530, warrantySavings: 3604 } } } };
  const { grid } = quote.strategies;
  assert.equal(plain(earlyText(quote)), 'Its warranty would end after about 7.4 years, when the battery has given out the 30 MWh that the warranty covers.');
  assert.equal(plain(earlyWithForecast(quote, grid, grid.forecast)), 'With the better figures, the warranty would end after about 6.8 years, when the battery has given out the 30 MWh that the warranty covers.');
  assert.equal(earlyWithForecast(quote, grid, grid), null);
  assert.equal(plain(earlyWithForecast(quote, grid, { earlyEnd: null })), 'With the better figures, the warranty would last its 10 years.');
});

test('the limit is optional, and checked like the other fields', () => {
  const entered = (energy) => {
    const entry = newQuotes();
    Object.assign(entry.list[0], { price: '6100', capacity: '9.6', power: '4', warranty: '10', energy });
    return { entry, ...checkQuoteEntry(entry, 'dollar') };
  };
  assert.deepEqual([' ', '30', '30 MWh', '0.1', '2,000'].map((text) => entered(text).quotes[0].warrantyEnergy), [null, 30000, 30000, 100, 2000000]);
  for (const text of ['0', '-3', '30000', '30 kWh', '<b>', 'none']) {
    const { problems, quotes } = entered(text);
    assert.deepEqual([problems.map(({ id }) => id), quotes], [['quote-1-energy'], null], text);
  }
  assert.equal(entered('30000').problems[0].text, 'Enter 0.1 to 2,000 MWh. If the warranty says kWh, divide by 1,000.');
  assert.ok(summariseQuotes(entered('30').entry, 'dollar', { named: false }).some(([, value]) => plain(value) === '10 years or 30 MWh, whichever is first'));
});

test('short peaks name the length of the readings', () => {
  assert.match(peaksText(), /^Short peaks inside each reading, which/);
  assert.match(peaksText([60]), /^Short peaks inside each reading of 60 minutes, which/);
  assert.match(peaksText([5, 15, 30]), /^Short peaks inside each reading of 5, 15 or 30 minutes, which/);
});
