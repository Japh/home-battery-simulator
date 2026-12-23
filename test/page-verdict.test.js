import test from 'node:test';
import assert from 'node:assert/strict';
import { balance, describeAnswer, describeBigger, describeRuler, describeWay, oneWayText, rankQuotes, WAYS } from '../site/js/page/verdict-words.js';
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
  assert.equal(pays.headline, 'This battery would pay for itself in about 8.5 years.');
  assert.equal(pays.lead, 'That is before its 10-year warranty ends, leaving you about $944 ahead.');
  assert.equal(pays.breakEven.price, '$7,044');
  assert.match(pays.breakEven.text, /Your quote is \$944 less\.$/);
  const close = say([[7000, 7044, 9.9]]);
  assert.deepEqual([close.headline, close.lead], ['Too close to call.', 'It would roughly break even over its 10-year warranty.']);
  const not = say([[9999, 4740, 21.4]]);
  assert.equal(not.headline, 'This battery would not pay for itself before its warranty ends.');
  assert.equal(not.lead, 'It would take about 21.4 years. When its 10-year warranty ends, you would be about $5,259 short.');
  assert.deepEqual(not.figures.at(-1), ['Short when the warranty ends', '$5,259']);
  const none = say([[5000, -50, null]]);
  assert.equal(none.headline, 'This battery would not lower your bills.');
  assert.equal(none.breakEven.price, null);
});

test('the reason for saving nothing fits the plan', () => {
  assert.match(say([[5000, 0, null]], { plan: planOf(0.3, [], { exportRate: 0.3 }) }).lead, /paid as much for spare solar/);
  assert.match(say([[5000, 0, null]]).lead, /^What the battery gives back is worth no more than what goes into it\.$/);
});

test('doubtful data softens the headline and says why', () => {
  const { headline, care } = say([[6100, 7044, 8.5]], { quality: POOR });
  assert.match(headline, /would probably pay for itself/);
  assert.deepEqual(care, ['5% of readings are missing.']);
  const close = say([[7000, 7044, 9.9]], { quality: POOR });
  assert.equal(close.lead, 'It would probably roughly break even over its 10-year warranty.');
  assert.deepEqual(close.care, ['5% of readings are missing.']);
});

test('a price that is being tried is named in the headline', () => {
  const at = (...quote) => {
    const result = resultOf([quote]);
    return plain(describeAnswer(rankQuotes(result), result, planOf(0.3), 'pound', { tried: true }).headline);
  };
  assert.equal(at(4000, 7044, 5.4), 'At £4,000, this battery would pay for itself in about 5.4 years.');
  assert.equal(at(7000, 7044, 9.9), 'At £7,000, it is too close to call.');
  assert.equal(at(9999, 4740, 21.4), 'At £9,999, this battery would not pay for itself before its warranty ends.');
});

test('the answer says how the battery is run, if there is a choice', () => {
  const lead = (best, ...list) => {
    const result = { ...resultOf(list), strategies: Object.keys(WAYS) };
    for (const quote of result.quotes) Object.assign(quote, { best, strategies: { [best]: quote.strategies.any } });
    return describeAnswer(rankQuotes(result), result, planOf(0.3), 'dollar').lead;
  };
  for (const best of ['any', 'highest', 'above-lowest']) {
    assert.ok(lead(best, [6100, 7044, 8.5]).endsWith(`This is with the battery ${WAYS[best].how}.`));
    assert.ok(lead(best, [6100, 7044, 8.5, 'Small'], [12000, 7445, 17.7]).endsWith(`This is with “Small” ${WAYS[best].how}.`));
  }
  assert.match(lead('grid', [6100, 7044, 8.5]), /This is with the battery set to use stored power at the highest rate and fill up from the grid before it\. Ask the installer/);
  assert.ok(lead('any', [6100, 0, null]).endsWith('That is the same whichever way it is run.'));
  assert.ok(lead('any', [6100, 0, null], [7000, 0, null]).endsWith('That is the same whichever way they are run.'));
  // With one way there is nothing to choose.
  assert.doesNotMatch(say([[6100, 7044, 8.5]]).lead, /This is with/);
});

test('several quotes', () => {
  assert.equal(say([[6100, 7044, 8.5, 'Small'], [12000, 7445, 17.7]]).headline, 'Of your two quotes, “Small” comes out furthest ahead.');
  assert.match(say([[7000, 7044, 9.9], [12000, 7445, 17.7]]).headline, /^Neither of your two quotes clearly pays for itself\. Quote 1 comes closest\.$/);
  assert.match(say([[9000, 7044, 14], [12000, 7445, 17.7], [12000, 7445, 17.7]]).headline, /^None of your three quotes would pay for itself before/);
  assert.match(say([[9000, 0, null], [12000, 0, null]]).headline, /^Neither of your two quotes would lower your bills\.$/);
  // Losing the least does not make the best quote one that saves.
  const mixed = say([[1000, 0, null, 'Cheap'], [12000, 7445, 17.7, 'Big']]);
  assert.equal(mixed.featured.name, 'Big');
  assert.match(mixed.lead, /^“Big” is the closest that lowers your bills\. It would be \$4,555 short after 10 years\.$/);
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
  assert.equal(years, 27);
  assert.match(plain(rows[1].paid), /^Would take more than 25 years$/);
  assert.equal(rows[2].paid, 'Never paid back');
});

test('several quotes are described by all their verdicts, not only the first', () => {
  // The first is ahead by more dollars, but by less than 5% of its price.
  const ahead = say([[8534, 8910, 9.5, 'Large'], [6743, 7100, 9.4, 'Small']]);
  assert.equal(ahead.headline, '“Small” would pay for itself in about 9.4 years, before its 10-year warranty ends.');
  assert.equal(ahead.lead, '“Large” comes out further ahead in dollars, but it is too close to call.');
  assert.equal(ahead.featured.name, 'Small');
  assert.equal(ahead.breakEven.label, 'Break-even price for “Small”');
  assert.deepEqual(ahead.figures[0], ['Price of this quote', '$6,743']);
  assert.match(say([[9000, 9400, 9.5, 'A'], [8800, 9190, 9.5, 'B'], [6000, 6350, 9.4, 'C']]).lead, /^“A” and “B” come out further ahead in dollars, but they are too close/);
  // The first loses the fewest dollars, but only the other is close to its price.
  const behind = say([[2000, 1700, 12, 'Cheap'], [9000, 8650, 10.6, 'Dear']]);
  assert.equal(behind.headline, 'Neither of your two quotes clearly pays for itself. “Dear” comes closest.');
  assert.match(behind.lead, /^It would roughly break even/);
  assert.equal(behind.breakEven.label, 'Break-even price for “Dear”');
  assert.equal(say([[1000, 0, null, 'Useless'], [9000, 8650, 10.6, 'Dear']]).featured.name, 'Dear');
  // Doubtful data softens each form.
  assert.match(say([[8534, 8910, 9.5, 'Large'], [6743, 7100, 9.4, 'Small']], { quality: POOR }).headline, /^“Small” would probably pay for itself/);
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
    /^“Large” comes out further ahead .* close to call\. Ask the installer whether “Small” and your plan allow charging from the grid\.$/);
  assert.match(advice([6100, 7044, 8.5]), /whether this battery and your plan allow/);
});

test('payback after 25 years but within the warranty', () => {
  const long = [[6000, 6500, 27, 'Quote 1', 30]];
  assert.equal(say(long).headline, 'This battery would pay for itself in more than 25 years.');
  assert.match(say(long).lead, /^That is before its 30-year warranty ends/);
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

// Names on their own, and in a sentence. A default name has no marks there.
const NAMES = [['Quote 1', 'Quote 1'], ['Quote for 1x Battery', '“Quote for 1x Battery”'], ['Tesla', '“Tesla”'], ['the big one', '“the big one”']];

test('any quote name reads well in every sentence of the answer', () => {
  const pays = [6100, 7044, 8.5];
  const closeAhead = [8534, 8910, 9.5];
  const never = [9000, 0, null];
  for (const [name, inText] of NAMES) {
    const starts = (text, start) => assert.ok(text.startsWith(start), `${text} should start with ${start}`);
    const best = say([[...pays, name], [12000, 7445, 17.7, 'Other']]);
    assert.equal(best.headline, `Of your two quotes, ${inText} comes out furthest ahead.`);
    assert.equal(best.breakEven.label, `Break-even price for ${inText}`);
    starts(say([[...closeAhead, 'Other'], [6743, 7100, 9.4, name]]).headline, `${inText} would pay for itself in about 9.4 years, before`);
    assert.equal(say([[...closeAhead, name], [6743, 7100, 9.4, 'Other']]).lead, `${inText} comes out further ahead in dollars, but it is too close to call.`);
    starts(say([[...closeAhead, name], [...closeAhead, 'Other'], [6000, 6350, 9.4, 'Third']]).lead, `${inText} and “Other” come out further ahead in dollars, but they are`);
    assert.equal(say([[7000, 7044, 9.9, name], [12000, 7445, 17.7]]).headline, `Neither of your two quotes clearly pays for itself. ${inText} comes closest.`);
    starts(say([[12000, 7445, 17.7, name], [14000, 7445, 19]]).lead, `${inText} comes closest. It would be`);
    starts(say([[...never, 'Other'], [12000, 7445, 17.7, name]]).lead, `${inText} is the closest that lowers your bills. It would be`);
    // Alone, there is no other to tell it from.
    const { featured, ...words } = say([[...pays, name]]);
    assert.ok(featured.name === name && !JSON.stringify(words).includes(name));
    // On its own as a label, a name has no marks.
    const [row] = describeRuler(rankQuotes(resultOf([[...pays, name], [12000, 7445, 17.7, 'Other']]))).rows;
    assert.equal(row.name, name);
    assert.equal(plain(row.label), `${name}: paid back in 8.5 years. Warranty ends at 10 years.`);

    const result = resultOf([[...pays, name], [12000, 7445, 17.7, 'Other']]);
    for (const quote of result.quotes) Object.assign(quote, { best: 'grid', strategies: { grid: quote.strategies.any } });
    assert.ok(describeAnswer(rankQuotes(result), result, planOf(0.3), 'dollar').lead.endsWith(`Ask the installer whether ${inText} and your plan allow charging from the grid.`));
  }
});

// Quotes in ranked order, from [name, capacity, price, savings in the first year].
const sized = (...list) => list.map(([name, capacity, price, annualSavings]) => ({ name, capacity, price, best: 'any', strategies: { any: { annualSavings } } }));

test('what a bigger battery adds, whichever way the price and the savings go', () => {
  const texts = [
    [6000, 580, 'adds $1,000 to the price and about $80 a year to the savings.'],
    [6000, 500, 'adds $1,000 to the price and nothing to the savings.'],
    [6000, 420, 'adds $1,000 to the price and takes about $80 a year off the savings.'],
    [4000, 580, 'takes $1,000 off the price and adds about $80 a year to the savings.'],
    [4000, 500, 'takes $1,000 off the price and leaves the savings the same.'],
    [4000, 420, 'takes $1,000 off the price and about $80 a year off the savings.'],
    [5000, 580, 'leaves the price the same and adds about $80 a year to the savings.'],
    [5000, 500, 'changes neither the price nor the savings.'],
    [5000, 420, 'leaves the price the same and takes about $80 a year off the savings.']
  ];
  for (const [price, savings, text] of texts) {
    const { steps, leftOut } = describeBigger(sized(['the big one', 10, price, savings], ['Quote 1', 5, 5000, 500]), '$');
    assert.deepEqual(steps, [`Going from Quote 1 to “the big one” ${text}`]);
    assert.deepEqual(leftOut, []);
  }
});

test('a bigger battery is compared in the whole dollars that the table shows', () => {
  const step = (from, to) => describeBigger(sized(['A', 5, ...from], ['B', 10, ...to]), '$').steps[0];
  // The table shows $5,000 and $500, then $5,001 and $500.
  assert.match(step([5000.4, 499.6], [5000.6, 500.4]), /adds \$1 to the price and nothing to the savings\.$/);
  assert.match(step([5000, -20.4], [5000, 10]), /adds about \$30 a year to the savings\.$/);
  assert.match(step([5000, -0.4], [5000, 0]), /changes neither/);
});

test('each size is compared with the next, and only the first ranked of each size', () => {
  const six = sized(['C', 13, 9000, 700], ['A', 5, 4000, 400], ['Quote 4', 10, 7000, 620], ['B', 10, 7500, 620], ['E', 20, 15000, 760], ['D', 16, 12000, 750]);
  const { steps, leftOut } = describeBigger(six, '$');
  assert.deepEqual(steps.map((text) => /^Going from (.*) to (.*?) adds/.exec(text).slice(1)), [['“A”', 'Quote 4'], ['Quote 4', '“C”'], ['“C”', '“D”'], ['“D”', '“E”']]);
  assert.deepEqual(leftOut, ['“B” has the same usable capacity as Quote 4, which ranks higher in the table, so it is left out here.']);

  const three = describeBigger(sized(['A', 10, 7000, 620], ['B', 10, 7500, 620], ['C', 10, 7600, 620], ['D', 5, 4000, 400]), '$');
  assert.equal(three.steps.length, 1);
  assert.deepEqual(three.leftOut, ['“B” and “C” have the same usable capacity as “A”, which ranks higher in the table, so they are left out here.']);

  const pairs = describeBigger(sized(['A', 10, 7000, 620], ['B', 5, 4000, 400], ['C', 10, 7600, 620], ['D', 5, 4100, 400]), '$');
  assert.deepEqual(pairs.leftOut.map((text) => text.slice(0, 3)), ['“D”', '“C”']);

  assert.equal(describeBigger(sized(['A', 10, 7000, 620], ['B', 10, 7500, 620]), '$'), null);
  assert.equal(describeBigger(sized(['A', 10, 7000, 620]), '$'), null);
});

test('the key lists only what a bar uses', () => {
  const names = (list) => describeRuler(rankQuotes(resultOf(list))).key.map(([name]) => name);
  const [pays, late, over, never] = [[6100, 7044, 8.5], [9000, 7044, 14], [30000, 7044, 60], [9000, 0, null]];
  assert.deepEqual(names([pays, pays]), ['paid', 'ahead', 'post']);
  assert.deepEqual(names([late, late]), ['paid', 'still-paying', 'post']);
  assert.deepEqual(names([over, never]), ['paid', 'still-paying', 'post']);
  assert.deepEqual(names([pays, never]), ['paid', 'ahead', 'still-paying', 'post']);
  assert.deepEqual(names([[7000, 7000, 10], [7000, 7000, 10]]), ['paid', 'post']); // exactly at the end of the warranty
});

test('the scale leaves room for an arrowhead only if a bar is open', () => {
  const scale = (...list) => { const { years, isOpen } = describeRuler(rankQuotes(resultOf(list))); return [years, isOpen]; };
  assert.deepEqual(scale([30000, 7044, 60]), [27, true]);
  assert.deepEqual(scale([30000, 0, null], [6100, 7044, 8.5]), [27, true]);
  assert.deepEqual(scale([30000, 7044, 60, 'Long', 30]), [32, true]);
  assert.deepEqual(scale([6100, 7044, 8.5]), [11, false]);
  assert.deepEqual(scale([9000, 7044, 25]), [26, false]);
});
