import test from 'node:test';
import assert from 'node:assert/strict';
import { describeBest, waysNote } from '../site/js/page/bill-parts.js';
import { atPrice, calculate } from '../site/js/results.js';
import { describeRange, forecastRange, paybackText, savingsText } from '../site/js/page/forecast-words.js';
import { cardForecast, describeAnswer, rankQuotes } from '../site/js/page/verdict-words.js';
import { assertClose, fullCoverage, hourlyReadings, inFullUse, period, PLAIN, planOf } from './helpers.js';

const plain = (text) => text.replaceAll('\u00A0', ' ');

// A quote whose ways to run it save these amounts in the first year, `forecast` with grid charging and a forecast.
function quoteOf({ any = 0, grid, forecast = null }, { price = 5400, id = '1', name = 'Quote 1' } = {}) {
  const strategies = { any: inFullUse(any, 0), grid: { ...inFullUse(grid, 0), forecast: forecast === null ? null : inFullUse(forecast, 0) } };
  return atPrice({ id, name, price, capacity: 10, power: 5, warrantyYears: 10, best: grid > any ? 'grid' : 'any', strategies }, price);
}
const say = (...quotes) => {
  const result = {
    quotes, ranking: quotes.map(({ id }) => id), strategies: ['any', 'highest', 'grid'], baseline: { energy: { import: 4000, export: 100 } },
    dataQuality: { missingMinutes: 0, periodMinutes: 525600, intervals: 17520, estimatedIntervals: 0, thinMonths: [], exportMissing: false }
  };
  const words = describeAnswer(rankQuotes(result), result, { plan: planOf(0.3), wear: 0, ownUse: 20 }, 'dollar');
  return { ...words, texts: words.forecast?.texts.map(plain) ?? null };
};

test('a range is shown if the forecast saves 10 a year and 2% more, or changes the verdict', () => {
  const isShown = (savings, rest) => forecastRange(quoteOf(savings, rest)) !== null;
  assert.equal(isShown({ grid: 400 }), false);
  assert.equal(isShown({ grid: 400, forecast: 409 }), false);
  assert.equal(isShown({ grid: 400, forecast: 410 }), true);
  assert.equal(isShown({ grid: 1000, forecast: 1019 }), false);
  assert.equal(isShown({ grid: 1000, forecast: 1020 }), true);
  assert.equal(isShown({ any: 410, grid: 300, forecast: 400 }), false); // less than another way saves
  // Within 5% of 5,400 is up to 5,670 over ten years.
  assert.equal(forecastRange(quoteOf({ grid: 565, forecast: 569 })).kind, 'pays-back');
  assert.equal(isShown({ grid: 566.8, forecast: 567.2 }), false); // both are shown as 567
});

test('the range in words, for the way that is best and for another', () => {
  assert.deepEqual(say(quoteOf({ grid: 640, forecast: 710 })).texts, [
    'This battery would save $640 to $710 in the first year, and pay for itself in 7.6 to 8.4 years.', 'The better figures are about the most that grid charging could save with a perfect forecast of your use and solar, if stored power is kept for the highest rate.'
  ]);
  assert.deepEqual(say(quoteOf({ any: 640, grid: 500, forecast: 710 })).texts.at(-1), 'The better figures are about the most that grid charging could save with a perfect forecast of your use and solar, if stored power is kept for the highest rate.');
  assert.equal(say(quoteOf({ grid: 640 })).forecast, null);
  assert.equal(say(quoteOf({ grid: 640, forecast: 710 })).forecast.note, 'The charts and tables use the more cautious figures. A real battery could do worse than those too, and one run in another way could save more than the better figures.');
  const words = (savings, rest) => plain(describeRange(forecastRange(quoteOf(savings, rest)), { it: 'it', would: 'would', symbol: '$' }).join(' '));
  assert.match(words({ any: -20, grid: -30, forecast: 90 }), /It would do anything from adding \$20 to your bills to saving \$90 in the first year, and pay for itself in more than 25 years at best\./);
  assert.match(words({ any: -80, grid: -90, forecast: -30 }), /^It would add \$30 to \$80 to your bills in the first year\. The better figure is about the most that grid charging could save/);
});

test('a perfect forecast that gives another verdict says which', () => {
  const first = (savings) => say(quoteOf(savings)).texts[0];
  assert.equal(first({ grid: 500, forecast: 600 }), 'With a perfect forecast, this battery would clearly pay for itself before its warranty ends.');
  assert.equal(first({ grid: 500, forecast: 540 }), 'With a perfect forecast, this battery would be too close to call.');
  assert.equal(first({ any: 0, grid: -50, forecast: 100 }), 'With a perfect forecast, this battery would lower your bills, but not by enough to pay for itself before its warranty ends.');
  assert.match(say(quoteOf({ any: 0, grid: -50, forecast: 100 })).lead, /That is the same whichever way it is run, unless it is run by a forecast of your use and solar\.$/);
  assert.match(say(quoteOf({ any: 0, grid: -50 })).lead, /goes into it and the power it uses to run itself\. That is the same whichever way it is run\.$/);
});

test('with several quotes the first is described and the others are named', () => {
  const [a, b] = [quoteOf({ grid: 700, forecast: 800 }, { name: 'Alpha' }), quoteOf({ grid: 600, forecast: 640 }, { id: '2', name: 'Beta' })];
  const { texts } = say(a, b);
  assert.match(texts[0], /^“Alpha” would save \$700 to \$800/);
  assert.equal(texts.at(-1), '“Beta” could also save more, with grid charging and a perfect forecast. Its card says how much.');
  assert.deepEqual(say(quoteOf({ grid: 700 }, { name: 'Alpha' }), b).texts, ['“Beta” could save more, with grid charging and a perfect forecast. Its card says how much.']);
  const [ranked] = rankQuotes({ quotes: [b], ranking: ['2'], dataQuality: { missingMinutes: 0, periodMinutes: 1, intervals: 1, estimatedIntervals: 0, thinMonths: [] } });
  assert.match(plain(cardForecast(ranked, '$')), /^It would save \$600 to \$640 in the first year, and pay for itself in 8\.4 to 9 years\. The better figures need grid charging and a perfect forecast\.$/);
});

test('the range in the table of ways', () => {
  const text = (savings) => { const range = forecastRange(quoteOf(savings), 'grid'); return [savingsText(range, '$'), paybackText(range) && plain(paybackText(range))]; };
  assert.deepEqual(text({ any: 900, grid: 640, forecast: 710 }), ['$640 to $710', '7.6 to 8.4 years']);
  assert.deepEqual(text({ grid: -5, forecast: 710 }), ['−$5 to $710', 'never, or 7.6 years']);
  assert.deepEqual(text({ grid: 100, forecast: 710 }), ['$100 to $710', '7.6 to more than 25 years']);
  assert.deepEqual(text({ grid: 10, forecast: 30 }), ['$10 to $30', null]);
});

test('with several quotes it says which would be put first and which would get another verdict', () => {
  const [alpha, beta, gamma] = ['Alpha', 'Beta', 'Gamma'].map((name, i) => (savings, price) => quoteOf(savings, { id: String(i + 1), name, price }));
  // Over ten years: Alpha is 1,600 ahead, and Beta 600 or 2,600.
  const changed = say(alpha({ grid: 700 }), beta({ grid: 600, forecast: 800 }));
  assert.deepEqual(changed.texts, ['“Beta” could save more, with grid charging and a perfect forecast. Its card says how much.', 'With a perfect forecast for each quote, “Beta” would come out furthest ahead.']);
  assert.match(changed.forecast.note, /^The order of the quotes, the charts and the tables use the more cautious figures\./);
  // Alpha gains as much, so it stays first.
  assert.equal(say(alpha({ grid: 700, forecast: 900 }), beta({ grid: 600, forecast: 800 })).texts.some((text) => /for each quote/.test(text)), false);
  // To the dollar they are level.
  assert.equal(say(alpha({ grid: 700 }), beta({ grid: 600, forecast: 700 })).texts.at(-1), 'With a perfect forecast for each quote, “Alpha” and “Beta” would come out furthest ahead, with almost nothing between them.');
  // Another verdict further down, for one and for two.
  assert.deepEqual(say(alpha({ grid: 900 }), beta({ grid: 500, forecast: 600 })).texts.slice(1), ['“Beta” would then clearly pay for itself before its warranty ends.']);
  assert.deepEqual(say(alpha({ grid: 900 }), beta({ grid: 500, forecast: 600 }), gamma({ grid: 490, forecast: 610 })).texts.slice(1), ['“Beta” and “Gamma” would then clearly pay for themselves before their warranties end.']);
  assert.deepEqual(say(alpha({ grid: 900 }), beta({ grid: 500, forecast: 540 })).texts.slice(1), ['“Beta” would then be too close to call.']);
  // Alpha is 400 ahead on a price of 9,000, which is too close to call, so a Beta that clearly pays is put first.
  assert.deepEqual(say(alpha({ grid: 940 }, 9000), beta({ grid: 400, forecast: 430 }, 4000)).texts.slice(1), [
    '“Beta” would then clearly pay for itself before its warranty ends.', 'With a perfect forecast for each quote, “Beta” would be the furthest ahead that clearly pays for itself.'
  ]);
  // None pays for itself either way.
  assert.equal(say(alpha({ grid: 300 }), beta({ grid: 200, forecast: 400 })).texts.at(-1), 'With a perfect forecast for each quote, “Beta” would come closest to clearly paying for itself.');
  // A cheap one that saves nothing is less short than either.
  assert.equal(say(gamma({ grid: 0 }, 100), alpha({ grid: 300 }), beta({ grid: 200, forecast: 400 })).texts.at(-1), 'With a perfect forecast for each quote, “Beta” would be the closest that lowers your bills.');
});

test('a cheap window and a rate in between favour using stored power at every dearer rate', () => {
  // Every day a cheap window, a dear evening and a rate in between, with 1 kWh used in each hour and no solar.
  const readings = hourlyReadings('2025-01-01', '2026-01-01', () => Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [hour, 1])));
  const plan = planOf(0.35, [period(0.05, 11, 14, { name: 'Cheap' }), period(0.5, 16, 21, { name: 'Peak' })]);
  const { quotes: [quote] } = calculate({
    readings, coverage: fullCoverage(readings), plan, zone: 'UTC', quotes: [{ id: '1', name: 'Quote 1', price: 9000, warrantyYears: 10, capacity: 10, power: 5 }], efficiency: 0.88, wear: 0, ...PLAIN
  });
  const { grid, 'grid-above-lowest': dearer } = quote.strategies;
  assert.equal(forecastRange(quote, 'grid'), null);
  // Each day 10 kWh go in for 0.50 and 8.8 come out: 5 at 0.50 and the other 3.8 at 0.35.
  assertClose(assert, dearer.annualSavings, 365.25 * (5 * 0.5 + 3.8 * 0.35 - 0.5));
  assert.equal(quote.best, 'grid-above-lowest');
  assert.ok(dearer.annualSavings > Math.max(grid.annualSavings, grid.forecast?.annualSavings ?? 0) + 100);
});

test('the note under the ways to run it is about the ways of the plan and the ranges it shows', () => {
  const both = ['grid', 'grid-above-lowest'];
  const rule = 'when power is cheapest it fills the battery in time for the next use of stored power, whatever solar is coming.';
  assert.equal(waysNote(['grid'], []), 'Grid charging follows a fixed rule: it fills the battery before every highest-rate period, whatever solar is coming. Buying less, even with a perfect forecast of your use and solar, would save about the same. A smarter schedule could save more.');
  assert.ok(waysNote(both, []).startsWith(`Grid charging follows a fixed rule: ${rule} Buying less`));
  assert.match(waysNote(['grid'], ['grid']), /^Grid charging has a range\. .* A smarter schedule could save more than either\./);
  assert.ok(waysNote(both, both).startsWith(`Grid charging has a range. The more cautious figures are for a fixed rule: ${rule}`));
  assert.match(waysNote(both, both), /could save more than any of these\./);
  assert.match(waysNote(both, ['grid-above-lowest']), /^“Avoid the cheapest rate, plus grid charging” has a range\. .* For “Highest rate, plus grid charging” a forecast would save about the same\./);
});

test('the way that saves most is only that without a forecast if another saves more with one', () => {
  const say = (savings) => describeBest(quoteOf(savings), ['any', 'grid']).text;
  assert.equal(say({ any: 100, grid: 80 }), 'The answer above uses the way that saves the most over the warranty.');
  assert.equal(say({ any: 100, grid: 80, forecast: 150 }), 'The answer above uses the way that saves the most over the warranty without a forecast.');
  assert.equal(say({ any: 100, grid: 120, forecast: 150 }), 'The answer above uses the way that saves the most over the warranty.');
  assert.equal(say({ any: -20, grid: -30 }), 'None of these ways would lower your bill.');
  assert.equal(say({ any: -20, grid: -7, forecast: 22 }), 'None of these ways would lower your bill without a forecast.');
  assert.equal(say({ any: -80, grid: -90, forecast: -30 }), 'None of these ways would lower your bill.');
});

test('the way that saves most over the warranty can save less than another in the first year, which is then said', () => {
  // 100 and then 20% less each year is 446 over ten years. 90 every year is 900.
  const quote = quoteOf({ any: 100, grid: 90 });
  quote.strategies.any = inFullUse(100, 0.2);
  assert.deepEqual(describeBest(atPrice({ ...quote, best: 'grid' }, 500), ['any', 'grid']).over, ' over the warranty');
  assert.equal(describeBest(quoteOf({ any: 80, grid: 90 }), ['any', 'grid']).over, '');
  // One that saves at first and loses more later.
  const worse = { ...inFullUse(5, 0), savingsByYear: Array.from({ length: 28 }, (_, i) => 5 - 5 * i), savingsLater: 0 };
  assert.equal(describeBest(atPrice({ ...quote, best: 'any', strategies: { any: worse, grid: inFullUse(-50, 0) } }, 500), ['any', 'grid']).text, 'The answer above uses the way that costs you the least over the warranty.');
});

test('nothing is said of the order with a forecast if no quote shows a range', () => {
  // Beta is 40 short of Alpha over ten years and gains 5 a year, too little for a range.
  const [alpha, beta] = [quoteOf({ grid: 700 }, { name: 'Alpha' }), quoteOf({ grid: 696, forecast: 701 }, { id: '2', name: 'Beta' })];
  assert.equal(say(alpha, beta).forecast, null);
  // With a range on another quote it is said.
  const gamma = quoteOf({ grid: 600, forecast: 650 }, { id: '3', name: 'Gamma' });
  assert.equal(say(alpha, beta, gamma).texts.at(-1), 'With a perfect forecast for each quote, “Beta” would come out furthest ahead.');
});

test('the better figures are those of the best way with a forecast', () => {
  const withBoth = (savings, dearer, forecast) => {
    const quote = quoteOf(savings);
    quote.strategies['grid-above-lowest'] = { ...inFullUse(dearer, 0), forecast: inFullUse(forecast, 0) };
    const best = Object.keys(quote.strategies).reduce((a, b) => (quote.strategies[b].annualSavings > quote.strategies[a].annualSavings ? b : a));
    return atPrice({ ...quote, best }, 5400);
  };
  const quote = withBoth({ any: 500, grid: 600, forecast: 640 }, 580, 700);
  assert.match(say(quote).lead, /set to use stored power at the highest rate and fill up from the grid before it\. Ask the installer/);
  assert.deepEqual(say(quote).texts, ['This battery would save $600 to $700 in the first year, and pay for itself in 7.7 to 9 years.',
    'The better figures are about the most that grid charging could save with a perfect forecast of your use and solar, if stored power is used at every rate above the lowest.']);
  // In the table each way has its own.
  assert.deepEqual(['grid', 'grid-above-lowest'].map((way) => savingsText(forecastRange(quote, way), '$')), ['$600 to $640', '$580 to $700']);
  assert.match(say(withBoth({ any: 500, grid: 600, forecast: 710 }, 580, 700)).texts.at(-1), /kept for the highest rate\.$/);
  const best = say(withBoth({ any: 500, grid: 600, forecast: 640 }, 680, 700));
  assert.match(best.lead, /set to fill up from the grid at the cheapest rate and use stored power at every other rate\. Ask the installer whether this battery and your plan allow/);
});
