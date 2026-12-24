import test from 'node:test';
import assert from 'node:assert/strict';
import { atPrice } from '../site/js/results.js';
import { balance, changeText, describeAnswer, describeBigger, describeCard, describeWay, oneWayText, rankQuotes, WAYS } from '../site/js/page/verdict-words.js';
import { inFullUse, period, planOf } from './helpers.js';

const GOOD = { missingMinutes: 0, periodMinutes: 525600, intervals: 17520, estimatedIntervals: 0, thinMonths: [], exportMissing: false };
const POOR = { ...GOOD, missingMinutes: 26280 };

// A result as calculate() gives it, from [price, savings over the warranty, payback, name] for each quote.
function resultOf(list, dataQuality = GOOD) {
  const quotes = list.map(([price, warrantySavings, payback, name, warrantyYears = 10], i) => ({
    id: String(i + 1), name: name ?? `Quote ${i + 1}`, price, capacity: 10, power: 5, warrantyYears, best: 'any',
    strategies: { any: { annualBill: 900, annualSavings: warrantySavings / 9, savingsByYear: new Array(30).fill(warrantySavings / 9), warrantySavings, payback, gain: warrantySavings - price, breakEvenPrice: warrantySavings > 0 ? warrantySavings : null } }
  }));
  return { quotes, ranking: quotes.map(({ id }) => id), dataQuality, strategies: ['any'], baseline: { annualBill: 1500.4, energy: { import: 4000, export: 10 } } };
}
const plain = (text) => text.replaceAll('\u00A0', ' ');
function say(list, { quality, plan = planOf(0.3) } = {}) {
  const result = resultOf(list, quality);
  const words = describeAnswer(rankQuotes(result), result, { plan, wear: 0.025 }, 'dollar');
  return JSON.parse(JSON.stringify(words).replaceAll('\u00A0', ' '));
}

test('one quote, every verdict', () => {
  const pays = say([[6100, 7044.9, 8.5]]);
  assert.equal(pays.headline, 'This battery would pay for itself in about 8.5 years.');
  assert.equal(pays.lead, 'That is before its 10-year warranty ends, leaving you about $944 ahead.');
  const close = say([[7000, 7044, 9.9]]);
  assert.deepEqual([close.headline, close.lead], ['Too close to call.', 'It would roughly break even over its 10-year warranty.']);
  const not = say([[9999, 4740, 21.4]]);
  assert.equal(not.headline, 'This battery would not pay for itself before its warranty ends.');
  assert.equal(not.lead, 'It would take about 21.4 years. When its 10-year warranty ends, you would be about $5,259 short.');
  const none = say([[5000, -50, null]]);
  assert.equal(none.headline, 'This battery would not lower your bills.');
  assert.equal(none.lead, 'What the battery gives back is worth no more than what goes into it.');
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
    return plain(describeAnswer(rankQuotes(result), result, { plan: planOf(0.3), wear: 0.025 }, 'pound', { tried: true }).headline);
  };
  assert.equal(at(4000, 7044, 5.4), 'At £4,000, this battery would pay for itself in about 5.4 years.');
  assert.equal(at(7000, 7044, 9.9), 'At £7,000, it is too close to call.');
  assert.equal(at(9999, 4740, 21.4), 'At £9,999, this battery would not pay for itself before its warranty ends.');
});

test('the answer says how the battery is run, if there is a choice', () => {
  const lead = (best, ...list) => {
    const result = { ...resultOf(list), strategies: Object.keys(WAYS) };
    for (const quote of result.quotes) Object.assign(quote, { best, strategies: { [best]: quote.strategies.any } });
    return describeAnswer(rankQuotes(result), result, { plan: planOf(0.3), wear: 0.025 }, 'dollar').lead;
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
  for (const [price, savings, left] of [[6100.5, 7044.99, '$943 ahead'], [6099.49, 7044.01, '$945 ahead'], [8000, 7999.999999999, '$0 ahead'], [8000, 7000, '$1,000 short']]) {
    const [quote] = rankQuotes(resultOf([[price, savings, 8]]));
    assert.equal(describeCard(quote, '$').left, left);
    assert.equal(balance({ price }, { warrantySavings: savings }), Math.floor(savings + 1e-6) - Math.round(price));
  }
});

test('several quotes are described by all their verdicts, not only the first', () => {
  // The first is ahead by more dollars, but by less than 5% of its price.
  const ahead = say([[8534, 8910, 9.5, 'Large'], [6743, 7100, 9.4, 'Small']]);
  assert.equal(ahead.headline, '“Small” would pay for itself in about 9.4 years, before its 10-year warranty ends.');
  assert.equal(ahead.lead, '“Large” comes out further ahead in dollars, but it is too close to call.');
  assert.equal(ahead.featured.name, 'Small');
  assert.deepEqual([ahead.mark, ahead.marked.map(({ name }) => name)], ['Clearly pays for itself', ['Small']]);
  assert.match(say([[9000, 9400, 9.5, 'A'], [8800, 9190, 9.5, 'B'], [6000, 6350, 9.4, 'C']]).lead, /^“A” and “B” come out further ahead in dollars, but they are too close/);
  // The first loses the fewest dollars, so it comes closest, though only the other is close to its price.
  const behind = say([[2000, 1700, 12, 'Cheap'], [9000, 8650, 10.6, 'Dear']]);
  assert.equal(behind.headline, 'Neither of your two quotes clearly pays for itself. “Cheap” comes closest.');
  assert.equal(plain(behind.lead), 'It would be $300 short after 10 years. “Dear” would be further short in dollars, but it is too close to call.');
  assert.deepEqual([behind.mark, behind.marked.map(({ name }) => name)], ['Comes closest', ['Cheap']]);
  assert.equal(say([[1000, 0, null, 'Useless'], [9000, 8650, 10.6, 'Dear']]).featured.name, 'Dear');
  const free = say([[100, 0, null, 'Useless'], [9000, 8650, 10.6, 'Dear']]);
  assert.deepEqual([free.headline, free.mark], ['Neither of your two quotes clearly pays for itself. “Dear” is the closest that lowers your bills.', 'Closest that lowers your bills']);
  // Doubtful data softens each form.
  assert.match(say([[8534, 8910, 9.5, 'Large'], [6743, 7100, 9.4, 'Small']], { quality: POOR }).headline, /^“Small” would probably pay for itself/);
  assert.match(say([[9000, 8850, 10.6, 'Dear'], [2000, 1700, 12, 'Cheap']], { quality: POOR }).lead, /^It would probably roughly break even/);
});

test('the advice about grid charging names the battery it is about', () => {
  const advice = (...list) => {
    const result = resultOf(list);
    for (const quote of result.quotes) Object.assign(quote, { best: 'grid', strategies: { grid: quote.strategies.any } });
    return describeAnswer(rankQuotes(result), result, { plan: planOf(0.3), wear: 0.025 }, 'dollar').lead;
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
    starts(say([[...closeAhead, 'Other'], [6743, 7100, 9.4, name]]).headline, `${inText} would pay for itself in about 9.4 years, before`);
    assert.equal(say([[...closeAhead, name], [6743, 7100, 9.4, 'Other']]).lead, `${inText} comes out further ahead in dollars, but it is too close to call.`);
    starts(say([[...closeAhead, name], [...closeAhead, 'Other'], [6000, 6350, 9.4, 'Third']]).lead, `${inText} and “Other” come out further ahead in dollars, but they are`);
    assert.equal(say([[7000, 7044, 9.9, name], [12000, 7445, 17.7]]).headline, `Neither of your two quotes clearly pays for itself. ${inText} comes closest.`);
    starts(say([[12000, 7445, 17.7, name], [14000, 7445, 19]]).lead, `${inText} comes closest. It would be`);
    starts(say([[...never, 'Other'], [12000, 7445, 17.7, name]]).lead, `${inText} is the closest that lowers your bills. It would be`);
    // Alone, there is no other to tell it from.
    const { featured, ...words } = say([[...pays, name]]);
    assert.ok(featured.name === name && !JSON.stringify(words).includes(name));
    const result = resultOf([[...pays, name], [12000, 7445, 17.7, 'Other']]);
    for (const quote of result.quotes) Object.assign(quote, { best: 'grid', strategies: { grid: quote.strategies.any } });
    assert.ok(describeAnswer(rankQuotes(result), result, { plan: planOf(0.3), wear: 0.025 }, 'dollar').lead.endsWith(`Ask the installer whether ${inText} and your plan allow charging from the grid.`));
  }
});

// Quotes in ranked order, from [name, capacity, price, savings in the first year].
const sized = (...list) => list.map(([name, capacity, price, annualSavings, { power = 5, warrantyYears = 10 } = {}]) =>
  ({ name, capacity, price, power, warrantyYears, best: 'any', strategies: { any: { annualSavings, warrantySavings: annualSavings * warrantyYears } } }));

test('what a bigger battery adds, whichever way the price and the savings go', () => {
  const texts = [
    [6000, 580, 'adds $1,000 to the price and about $80 to the first year’s savings.'],
    [6000, 500, 'adds $1,000 to the price and nothing to the first year’s savings.'],
    [6000, 420, 'adds $1,000 to the price and takes about $80 off the first year’s savings.'],
    [4000, 580, 'takes $1,000 off the price and adds about $80 to the first year’s savings.'],
    [4000, 500, 'takes $1,000 off the price and leaves the first year’s savings the same.'],
    [4000, 420, 'takes $1,000 off the price and about $80 off the first year’s savings.'],
    [5000, 580, 'leaves the price the same and adds about $80 to the first year’s savings.'],
    [5000, 500, 'changes neither the price nor the first year’s savings.'],
    [5000, 420, 'leaves the price the same and takes about $80 off the first year’s savings.']
  ];
  for (const [price, savings, text] of texts) {
    const { steps, leftOut } = describeBigger(sized(['the big one', 10, price, savings], ['Quote 1', 5, 5000, 500]), '$');
    assert.deepEqual(steps.map((step) => step.text), [`Going from Quote 1 to “the big one” ${text}`]);
    assert.deepEqual(leftOut, []);
  }
});

test('a bigger battery is compared in the whole dollars that the table shows', () => {
  const step = (from, to) => describeBigger(sized(['A', 5, ...from], ['B', 10, ...to]), '$').steps[0].text;
  // The table shows $5,000 and $500, then $5,001 and $500.
  assert.match(step([5000.4, 499.6], [5000.6, 500.4]), /adds \$1 to the price and nothing to the first year’s savings\.$/);
  assert.match(step([5000, -20.4], [5000, 10]), /takes about \$30 off the first year’s bills\.$/);
  assert.match(step([5000, -0.4], [5000, 0]), /changes neither the price nor the first year’s bills/);
  assert.match(step([5000, 10], [6000, -20]), /adds \$1,000 to the price and about \$30 to the first year’s bills\.$/);
  assert.match(step([5000, -10], [4000, -20]), /takes \$1,000 off the price and adds about \$10 to the first year’s bills\.$/);
});

test('each size is compared with the next, and only the first ranked of each size', () => {
  const six = sized(['C', 13, 9000, 700], ['A', 5, 4000, 400], ['Quote 4', 10, 7000, 620], ['B', 10, 7500, 620], ['E', 20, 15000, 760], ['D', 16, 12000, 750]);
  const { steps, leftOut } = describeBigger(six, '$');
  assert.deepEqual(steps.map(({ text }) => /^Going from (.*) to (.*?) adds/.exec(text).slice(1)), [['“A”', 'Quote 4'], ['Quote 4', '“C”'], ['“C”', '“D”'], ['“D”', '“E”']]);
  assert.deepEqual(leftOut, ['“B” has the same usable capacity as Quote 4, which ranks higher in the table, so it is left out here.']);

  const three = describeBigger(sized(['A', 10, 7000, 620], ['B', 10, 7500, 620], ['C', 10, 7600, 620], ['D', 5, 4000, 400]), '$');
  assert.equal(three.steps.length, 1);
  assert.deepEqual(three.leftOut, ['“B” and “C” have the same usable capacity as “A”, which ranks higher in the table, so they are left out here.']);

  const pairs = describeBigger(sized(['A', 10, 7000, 620], ['B', 5, 4000, 400], ['C', 10, 7600, 620], ['D', 5, 4100, 400]), '$');
  assert.deepEqual(pairs.leftOut.map((text) => text.slice(0, 3)), ['“D”', '“C”']);

  assert.equal(describeBigger(sized(['A', 10, 7000, 620], ['B', 10, 7500, 620]), '$'), null);
  assert.equal(describeBigger(sized(['A', 10, 7000, 620]), '$'), null);
});

test('what is left with a bigger battery, whatever else about it is different', () => {
  const step = (from, to) => JSON.parse(JSON.stringify(describeBigger(sized(['A', 5, ...from], ['B', 10.5, ...to]), '$').steps[0]).replaceAll('\u00A0', ' '));
  const plainStep = step([5000, 500], [6000, 580]);
  assert.deepEqual([plainStep.title, plainStep.costs, plainStep.adds, plainStep.addsLabel], ['From 5 to 10.5 kWh', 1000, 800, 'Saves over 10 years']);
  assert.deepEqual(plainStep.notes, ['When the 10-year warranty ends, that leaves you $200 worse off than with “A”.']);
  assert.deepEqual(step([5000, 500], [4000, 500]).notes, ['When the 10-year warranty ends, that leaves you $1,000 better off than with “A”.']);
  assert.deepEqual(step([5000, 500], [5500, 550]).notes, ['When the 10-year warranty ends, that leaves you as well off as with “A”.']);
  // The savings are over warranties of different length, so no one warranty is named for both.
  const longer = step([5000, 500], [6000, 580, { power: 7.4, warrantyYears: 15 }]);
  assert.deepEqual([longer.adds, longer.addsLabel], [3700, 'Saves over its own warranty']);
  assert.deepEqual(longer.notes, ['When each warranty ends, that leaves you $2,700 better off than with “A”.', 'Its power limit is also higher: 7.4 kW, not 5 kW.', 'Its warranty is also longer: 15 years, not 10 years.']);
  assert.deepEqual(step([5000, 500], [6000, 580, { power: 3, warrantyYears: 5 }]).notes.slice(1), ['Its power limit is also lower: 3 kW, not 5 kW.', 'Its warranty is also shorter: 5 years, not 10 years.']);
  // A battery that adds to the bills saves nothing, so the bills are compared.
  const worse = step([5000, -10], [6000, -30]);
  assert.deepEqual([worse.adds, worse.addsLabel, worse.isBills], [200, 'Bills over 10 years', true]);
  const better = step([5000, -10], [6000, 50, { warrantyYears: 15 }]);
  assert.deepEqual([better.adds, better.addsLabel], [-850, 'Bills over its own warranty']);
  assert.deepEqual([1200, -30, 0].map((amount) => changeText(amount, '$')), ['$1,200 more', '$30 less', 'The same']);
});

test('quotes that come out the same share the first place', () => {
  const names = ({ marked }) => marked.map(({ name }) => name);
  const same = say([[6100, 7044, 8.5, 'A'], [6100, 7044, 8.5, 'B'], [9000, 7044, 14, 'C']]);
  assert.equal(same.headline, '“A” and “B” come out furthest ahead, with almost nothing between them.');
  assert.match(same.lead, /^“A” would pay for itself in about 8\.5 years, before its 10-year warranty ends, leaving you about \$944 ahead\.$/);
  assert.deepEqual([same.mark, names(same)], ['Joint furthest ahead', ['A', 'B']]);
  const apart = say([[6100, 7044, 8.5, 'A'], [6102, 7044, 8.5, 'B']]);
  assert.deepEqual([apart.headline, apart.mark, names(apart)], ['Of your two quotes, “A” comes out furthest ahead.', 'Furthest ahead', ['A']]);
  const close = say([[7000, 7044, 9.9, 'A'], [7000, 7044, 9.9, 'B']]);
  assert.equal(close.headline, 'Neither of your two quotes clearly pays for itself. “A” and “B” come closest.');
  assert.match(close.lead, /^“A” would roughly/);
  assert.match(say([[9000, 7044, 14, 'A'], [9000, 7044, 14, 'B']]).lead, /^“A” and “B” come closest\. “A” would be \$1,956 short after 10 years\.$/);
  // One that saves nothing is as short, but does not come as close.
  assert.match(say([[1000, 900, 14, 'A'], [100, 0, null, 'B']]).lead, /^“A” is the closest that lowers your bills\. It would be \$100 short/);
  assert.match(say([[8534, 8910, 9.5, 'Large'], [6743, 7119, 9.4, 'Small']]).lead, /^“Large” comes out at least about as far ahead in dollars, but/);
  // One that is too close to call does not share the first place, even if it ranks just below.
  const mixed = say([[6743, 7119, 9.4, 'Small'], [8534, 8910, 9.5, 'Large']]);
  assert.deepEqual([mixed.headline.slice(0, 7), mixed.mark, names(mixed)], ['“Small”', 'Clearly pays for itself', ['Small']]);
  assert.match(mixed.lead, /^“Large” comes out at least about as far ahead in dollars, but it is too close to call\./);
  const none = say([[9000, 0, null], [12000, 0, null]]);
  assert.deepEqual([none.mark, none.marked], [null, []]);
});

test('the card of a quote', () => {
  const card = (price, savings, payback, years, annual) => {
    const result = resultOf([[price, savings, payback, 'A', years]]);
    if (annual !== undefined) result.quotes[0].strategies.any.annualSavings = annual;
    return Object.values(describeCard(rankQuotes(result)[0], '$')).map(plain);
  };
  assert.deepEqual(card(6100, 7044, 8.5), ['8.5 years', 'to pay for itself', '$944 ahead', 'after 10 years', '10 kWh, 5 kW. $6,100, saving $783 in the first year.']);
  assert.deepEqual(card(6100, 0, null, 15, 0), ['Never', 'pays for itself', '$6,100 short', 'after 15 years', '10 kWh, 5 kW. $6,100, changing your bills by less than $1 in the first year.']);
  assert.match(card(6100, -180, null, 10, -20)[4], /, adding \$20 to your bills in the first year\.$/);
  assert.deepEqual([card(90, 7044, 0.2)[0], card(90000, 7044, 70)[0]], ['Less than a year', 'More than 25 years']);
});

test('a quote that is only ahead because it lasts longer is said to be', () => {
  // [name, price, warranty in years, savings in the first year]
  const words = (list, wear = 0.025) => {
    const quotes = list.map(([name, price, warrantyYears, annualSavings], i) => atPrice({ id: String(i), name, price, warrantyYears, capacity: 10, power: 5, best: 'any', strategies: { any: inFullUse(annualSavings, wear) } }, price));
    const gain = ({ strategies: { any } }) => any.gain;
    const result = { ...resultOf([[1, 1, 1]]), quotes, ranking: [...quotes].sort((a, b) => gain(b) - gain(a)).map(({ id }) => id) };
    return plain(describeAnswer(rankQuotes(result), result, { plan: planOf(0.3), wear }, 'dollar').lead);
  };
  const [short, long] = [['Short', 8000, 10, 1200], ['Long', 8800, 20, 1190]];
  assert.match(words([short, long]), /ahead\. More years of savings are counted for “Long”, because its warranty is longer\. When the 10-year warranty of “Short” ends, “Short” would leave you better off than “Long”\.$/);
  assert.doesNotMatch(words([short, ['Long', 8800, 20, 1500]]), /More years/); // ahead after 10 years too
  assert.doesNotMatch(words([short, ['Same', 8800, 10, 1190]]), /More years/);
  assert.match(words([short, ['Other', 8100, 12, 1200], long]), /When the warranties of “Other” and “Short” end, each would leave you better off than “Long”\.$/);
  // A battery that saves nothing is never put forward, and one that is overtaken later is not said to lose by its warranty alone.
  assert.doesNotMatch(words([['Useless', 59, 10, 0], ['Good', 1340, 15, 116]], 0), /better off/);
  assert.doesNotMatch(words([['Small', 3000, 10, 450], ['Big', 12000, 20, 1300]]), /only/);
  // The same where none pays for itself, or none clearly.
  assert.match(words([['Short', 8000, 5, 500], ['Long', 9000, 20, 400]]), /“Long” comes closest\. It would be \$\S+ short after 20 years\. More years of savings are counted for “Long”/);
  assert.match(words([['Short', 8000, 5, 500], ['Long', 9000, 20, 575]]), /roughly break even over its 20-year warranty\. More years of savings are counted for “Long”/);
});
