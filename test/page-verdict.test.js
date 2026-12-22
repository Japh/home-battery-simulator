import test from 'node:test';
import assert from 'node:assert/strict';
import { balance, describeAnswer, describeRuler, describeWay, oneWayText, rankQuotes, WAYS } from '../site/js/page/verdict-words.js';
import { period, planOf } from './helpers.js';

const GOOD = { missingMinutes: 0, periodMinutes: 525600, intervals: 17520, estimatedIntervals: 0, thinMonths: [], exportMissing: false };
const POOR = { ...GOOD, missingMinutes: 26280 };

// A result as calculate() gives it, from [price, savings over the warranty, payback, name] for each quote.
function resultOf(list, dataQuality = GOOD) {
  const quotes = list.map(([price, warrantySavings, payback, name, warrantyYears = 10], i) => ({
    id: String(i + 1), name: name ?? `Quote ${i + 1}`, price, capacity: 10, power: 5, warrantyYears, best: 'any',
    strategies: { any: { annualBill: 900, annualSavings: warrantySavings / 9, warrantySavings, payback, gain: warrantySavings - price, breakEvenPrice: warrantySavings > 0 ? warrantySavings : null } }
  }));
  return { quotes, ranking: quotes.map(({ id }) => id), dataQuality, strategies: ['any'], baseline: { annualBill: 1500.4, energy: { import: 4000, export: 10 } } };
}
const plain = (text) => text.replaceAll('\u00A0', ' ');
function say(list, { quality, plan = planOf(0.3) } = {}) {
  const result = resultOf(list, quality);
  const words = describeAnswer(rankQuotes(result), result, plan, 'dollar');
  return JSON.parse(JSON.stringify(words).replaceAll('\u00A0', ' '));
}

test('one quote, every verdict', () => {
  const pays = say([[6100, 7044.9, 8.5]]);
  assert.equal(pays.headline, 'This battery would pay for itself in about 8.5 years, before its 10-year warranty ends.');
  assert.equal(pays.breakEven.price, '$7,044');
  assert.match(pays.breakEven.text, /Your quote is \$944 less\.$/);
  assert.match(say([[7000, 7044, 9.9]]).headline, /^Too close to call\. This battery would roughly break even over its 10-year/);
  const not = say([[9999, 4740, 21.4]]);
  assert.equal(not.headline, 'This battery would not pay for itself before its 10-year warranty ends.');
  assert.match(not.lead, /It would take about 21\.4 years\.$/);
  assert.deepEqual(not.figures.at(-1), ['Short when the warranty ends', '$5,259']);
  const none = say([[5000, -50, null]]);
  assert.equal(none.headline, 'This battery would not lower your bills.');
  assert.equal(none.breakEven.price, null);
});

test('the reason for saving nothing fits the plan', () => {
  assert.match(say([[5000, 0, null]], { plan: planOf(0.3, [], { exportRate: 0.3 }) }).lead, /paid as much for spare solar/);
  assert.match(say([[5000, 0, null]]).lead, /does not cover the power it loses/);
});

test('doubtful data softens the headline and says why', () => {
  const { headline, care } = say([[6100, 7044, 8.5]], { quality: POOR });
  assert.match(headline, /would probably pay for itself/);
  assert.deepEqual(care, ['5% of readings are missing.']);
  assert.match(say([[7000, 7044, 9.9]], { quality: POOR }).headline, /some of your data is missing or estimated/);
});

test('several quotes', () => {
  assert.equal(say([[6100, 7044, 8.5, 'Small'], [12000, 7445, 17.7]]).headline, 'Of your two quotes, Small comes out furthest ahead.');
  assert.match(say([[7000, 7044, 9.9], [12000, 7445, 17.7]]).headline, /^Neither of your two quotes clearly pays for itself\. Quote 1 comes closest\.$/);
  assert.match(say([[9000, 7044, 14], [12000, 7445, 17.7], [12000, 7445, 17.7]]).headline, /^None of your three quotes would pay for itself before/);
  assert.match(say([[9000, 0, null], [12000, 0, null]]).headline, /^Neither of your two quotes would lower your bills\.$/);
  // Losing the least does not make the best quote one that saves.
  const mixed = say([[1000, 0, null, 'Cheap'], [12000, 7445, 17.7, 'Big']]);
  assert.equal(mixed.featured.name, 'Big');
  assert.match(mixed.lead, /^Big is the closest that lowers your bills\. It would be \$4,555 short after 10 years\.$/);
});

test('the sums on the screen add up', () => {
  for (const [price, savings] of [[6100.5, 7044.99], [6099.49, 7044.01], [8000, 7999.999999999]]) {
    const { figures } = say([[price, savings, 8]]);
    const amount = (text) => Number(text.replace(/[^\d]/g, ''));
    const [first, , saved, left] = figures.map(([, text]) => amount(text));
    assert.equal(Math.abs(saved - first), left);
    assert.equal(Math.abs(balance({ price }, { warrantySavings: savings })), left);
  }
});

test('the ruler shares one scale and does not promise a year beyond 25', () => {
  const ruler = (list) => describeRuler(rankQuotes(resultOf(list)));
  assert.equal(ruler([[5000, 0, null]]), null);
  const { rows, years } = ruler([[6100, 7044, 8.5], [30000, 7044, 60], [90000, 7044, null]]);
  assert.deepEqual(rows.map(({ until }) => until), [8.5, null, null]);
  assert.equal(years, 26);
  assert.match(plain(rows[1].paid), /^Would take more than 25 years$/);
  assert.equal(rows[2].paid, 'Never paid back');
});

test('several quotes are described by all their verdicts, not only the first', () => {
  // The first is ahead by more dollars, but by less than 5% of its price.
  const ahead = say([[8534, 8910, 9.5, 'Large'], [6743, 7100, 9.4, 'Small']]);
  assert.equal(ahead.headline, 'Small would pay for itself in about 9.4 years, before its 10-year warranty ends.');
  assert.equal(ahead.lead, 'Large comes out further ahead in dollars, but it is too close to call.');
  assert.equal(ahead.featured.name, 'Small');
  assert.equal(ahead.breakEven.label, 'Break-even price for Small');
  assert.deepEqual(ahead.figures[0], ['Price of this quote', '$6,743']);
  assert.match(say([[9000, 9400, 9.5, 'A'], [8800, 9190, 9.5, 'B'], [6000, 6350, 9.4, 'C']]).lead, /^A and B come out further ahead in dollars, but they are too close/);
  // The first loses the fewest dollars, but only the other is close to its price.
  const behind = say([[2000, 1700, 12, 'Cheap'], [9000, 8650, 10.6, 'Dear']]);
  assert.equal(behind.headline, 'Neither of your two quotes clearly pays for itself. Dear comes closest.');
  assert.match(behind.lead, /^It would roughly break even/);
  assert.equal(behind.breakEven.label, 'Break-even price for Dear');
  assert.equal(say([[1000, 0, null, 'Useless'], [9000, 8650, 10.6, 'Dear']]).featured.name, 'Dear');
  // Doubtful data softens each form.
  assert.match(say([[8534, 8910, 9.5, 'Large'], [6743, 7100, 9.4, 'Small']], { quality: POOR }).headline, /^Small would probably pay for itself/);
  assert.match(say([[2000, 1700, 12, 'Cheap'], [9000, 8650, 10.6, 'Dear']], { quality: POOR }).lead, /^It would probably roughly break even/);
});

test('the advice about grid charging names the battery it is about', () => {
  const advice = (...list) => {
    const result = resultOf(list);
    for (const quote of result.quotes) Object.assign(quote, { best: 'grid', strategies: { grid: quote.strategies.any } });
    return describeAnswer(rankQuotes(result), result, planOf(0.3), 'dollar').lead;
  };
  // Another quote is named just before it.
  assert.match(advice([8534, 8910, 9.5, 'Large'], [6743, 7100, 9.4, 'Small']),
    /^Large comes out further ahead .* close to call\. Ask the installer whether Small and your plan allow charging from the grid\.$/);
  assert.match(advice([6100, 7044, 8.5]), /whether this battery and your plan allow/);
});

test('payback after 25 years but within the warranty', () => {
  const long = [[6000, 6500, 27, 'Quote 1', 30]];
  assert.equal(say(long).headline, 'This battery would pay for itself in more than 25 years, before its 30-year warranty ends.');
  const { rows: [row], years } = describeRuler(rankQuotes(resultOf(long)));
  assert.equal(row.until, 27);
  assert.equal(plain(row.paid), 'Paid back, more than 25 years');
  assert.equal(years, 31);
});

test('the ruler does not say a battery is paid back when that is after the warranty', () => {
  const [row] = describeRuler(rankQuotes(resultOf([[9000, 7044, 14]]))).rows;
  assert.equal(plain(row.paid), 'Would take 14 years');
  assert.match(plain(row.label), /^This battery: would take 14 years to pay back\. Warranty ends at 10 years\.$/);
});

test('a plan with a rate for each season is not said to have one rate', () => {
  const seasons = planOf(0.27, [period(0.44, 0, 24, { months: [1, 2, 3] })]);
  assert.match(oneWayText(seasons), /^Your rates change with the season but not within a day, so/);
  assert.match(oneWayText(planOf(0.3)), /^Your plan has one rate, so/);
  // The rate for all other times may never be used.
  assert.match(oneWayText(planOf(0.27, [period(0.44, 0, 24)])), /^Your plan has one rate, so/);
});

test('a home that sends no solar is not told about storing it', () => {
  const [solar, none] = [{ energy: { export: 10 } }, { energy: { export: 0 } }];
  for (const way of Object.keys(WAYS)) {
    assert.match(describeWay(way, solar), /^Stores spare solar/);
    assert.doesNotMatch(describeWay(way, none), /stores spare solar/i);
  }
});
