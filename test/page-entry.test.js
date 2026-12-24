import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAmount, hundredth, readAmount, shiftPoint } from '../site/js/page/amounts.js';
import { currencyOf } from '../site/js/page/format.js';
import { addGroup, checkPlanEntry, describeDays, describeMonths, newPlan, newTime, planInShort, summarisePlan, typeOf } from '../site/js/page/plan-entry.js';
import { addQuote, assumptions, checkQuoteEntry, nameInText, newQuotes, quotesInShort, quoteTexts, removeQuote, summariseQuotes, undoRemove } from '../site/js/page/quote-entry.js';
import { checkPlan } from '../site/js/plan.js';

const DOLLAR = currencyOf('dollar');
const ids = ({ problems }) => problems.map(({ id }) => id);

test('cents become dollars without rounding errors', () => {
  assert.equal(hundredth('31.4'), 0.314);
  for (let tenths = 0; tenths <= 20000; tenths++) {
    const text = `${Math.floor(tenths / 10)}.${tenths % 10}`;
    assert.equal(hundredth(text), Number(`${tenths}e-3`), text);
  }
  assert.equal(shiftPoint('0.44', 2), '44');
  assert.equal(shiftPoint('-3', -2), '-0.03');
  assert.equal(shiftPoint('1000', -2), '10');
});

test('numbers are read as people type them', () => {
  const value = (text, unit = 'money') => readAmount(text, unit).value;
  assert.equal(value('9,500'), 9500);
  assert.equal(value('$9 500.50'), 9500.5);
  assert.equal(value(' 31.4c/kWh ', 'cents'), 31.4);
  assert.equal(value('.5', 'kwh'), 0.5);
  assert.equal(value('9.6 kWh', 'kwh'), 9.6);
  assert.equal(value('−3', 'cents'), -3);
  assert.equal(value('-0', 'cents'), 0);
  for (const text of ['1,50', '1.2.3', 'abc', '1e5', '0x10', '--1', '$', 'Infinity', '5 kW']) assert.equal(readAmount(text, 'money').state, 'bad', text);
  assert.equal(readAmount('  ', 'money').state, 'empty');
});

test('dollars in a field for cents are pointed out', () => {
  assert.match(checkAmount('$0.314', 'rate', 'rate', DOLLAR).problem, /enter 31\.4\.$/);
  assert.match(checkAmount('0.314', 'rate', 'rate', DOLLAR).problem, /enter 31\.4\.$/);
  assert.match(checkAmount('0.05', 'feedIn', 'feed-in rate', DOLLAR).note, /enter 5\.$/);
  assert.match(checkAmount('1.10', 'supply', 'supply', DOLLAR).note, /enter 110\.$/);
  assert.equal(checkAmount('0', 'rate', 'rate', DOLLAR).value, 0);
  assert.equal(checkAmount('201', 'rate', 'rate', DOLLAR).value, undefined);
});

function filled(changes = {}) {
  const plan = { ...newPlan(), type: 'times', other: '27', feedIn: '5', supply: '110', ...changes };
  Object.assign(plan.groups[0], { rate: '44' });
  Object.assign(plan.groups[0].times[0], { from: '15:00', to: '21:00' });
  return plan;
}

test('nothing is filled in to start with', () => {
  assert.deepEqual(ids(checkPlanEntry(newPlan())), ['plan-type']);
  assert.deepEqual(ids(checkPlanEntry({ ...newPlan(), type: 'flat' })), ['plan-rate', 'plan-feed-in', 'plan-supply']);
  assert.deepEqual(ids(checkQuoteEntry(newQuotes(), 'dollar')), ['quote-1-price', 'quote-1-capacity', 'quote-1-power', 'quote-1-warranty']);
});

test('a finished plan is what the calculations take', () => {
  const { plan, problems } = checkPlanEntry(filled());
  assert.deepEqual(problems, []);
  assert.deepEqual(plan, {
    clock: 'local', baseRate: 0.27, exportRate: 0.05, supplyPerDay: 1.1,
    periods: [{ name: 'Peak', rate: 0.44, days: [0, 1, 2, 3, 4, 5, 6], from: 900, to: 1260, months: null }]
  });
  assert.deepEqual(checkPlan(plan), []);
  assert.equal(checkPlanEntry(filled({ feedIn: '' }), { sendsPower: false }).plan.exportRate, 0);
});

test('12:00 am as an end is the end of the day, and twice is all day', () => {
  const plan = filled();
  const [time] = plan.groups[0].times;
  Object.assign(time, { from: '00:00', to: '00:00' });
  assert.deepEqual(checkPlanEntry(plan).plan.periods.map(({ from, to }) => [from, to]), [[0, 1440]]);
  Object.assign(time, { from: '22:00', to: '06:00' });
  assert.deepEqual(checkPlanEntry(plan).plan.periods.map(({ from, to }) => [from, to]), [[1320, 360]]);
  Object.assign(time, { from: '09:00', to: '09:00' });
  assert.deepEqual(ids(checkPlanEntry(plan)), [`time-${time.id}-to`]);
});

test('rates that cover the same time are named, with the time they share', () => {
  const plan = filled();
  const shoulder = addGroup(plan);
  assert.equal(shoulder.name, 'Shoulder');
  Object.assign(shoulder, { rate: '30' });
  Object.assign(shoulder.times[0], { from: '20:00', to: '22:00' });
  const { problems, plan: result } = checkPlanEntry(plan);
  assert.equal(result, null);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].id, `time-${shoulder.times[0].id}-from`);
  assert.match(problems[0].text.replaceAll('\u00A0', ' '), /^Peak and Shoulder both cover Monday, 8 pm to 9 pm\./);
  // In different months they do not meet.
  Object.assign(plan.groups[0], { months: 'some', chosenMonths: [12, 1, 2] });
  Object.assign(shoulder, { months: 'some', chosenMonths: [6, 7, 8] });
  assert.deepEqual(checkPlanEntry(plan).problems, []);
  assert.deepEqual(checkPlanEntry(plan).plan.periods[0].months, [1, 2, 12]);
  shoulder.chosenMonths = [];
  assert.deepEqual(ids(checkPlanEntry(plan)), [`rate-${shoulder.id}-months-list`]);
});

test('added rates never share a name or an id', () => {
  const plan = newPlan();
  for (let i = 0; i < 5; i++) addGroup(plan);
  assert.equal(new Set(plan.groups.map(({ name }) => name)).size, 6);
  assert.equal(new Set(plan.groups.flatMap(({ id, times }) => [id, ...times.map((time) => time.id)])).size, 12);
});

test('days and months read as people say them', () => {
  assert.equal(describeDays([1, 2, 3, 4, 5]), 'Monday to Friday');
  assert.equal(describeDays([0, 3]), 'Wednesday and Sunday');
  assert.equal(describeMonths([1, 2, 11, 12]), 'November to February');
  assert.equal(describeMonths([4, 6, 7]), 'April and June to July');
  assert.equal(describeMonths(null), 'all year');
});

test('hours mean different rates, and without any the page asks for them or for one rate', () => {
  const plan = newPlan();
  assert.equal(typeOf(plan), null);
  Object.assign(plan, { supply: '110', feedIn: '0.05' });
  plan.groups[0].rate = '0.44';
  // What was entered is checked all the same.
  assert.deepEqual(ids(checkPlanEntry(plan)), ['plan-type', 'rate-1-price']);
  assert.match(checkPlanEntry(plan).notes.get('plan-feed-in'), /enter 5\.$/);
  Object.assign(plan.groups[0].times[0], { from: '15:00', to: '21:00' });
  assert.equal(typeOf(plan), 'times');
  assert.deepEqual(ids(checkPlanEntry(plan)), ['rate-1-price', 'plan-other']);
  assert.equal(typeOf({ ...plan, type: 'flat' }), 'flat');
});

test('a rate that only has a number is asked for by its name', () => {
  const plan = filled();
  addGroup(plan);
  addGroup(plan).rate = '0.30';
  const texts = checkPlanEntry(plan).problems.map(({ link }) => link);
  assert.ok(texts.includes('Enter the shoulder rate') && texts.includes('Enter the rate for Rate 3 in cents'), texts.join());
  plan.groups[2].rate = '';
  assert.ok(checkPlanEntry(plan).problems.some(({ text }) => text === 'Enter the rate for Rate 3.'));
});

test('a rate without hours is one thing to fix, not two empty fields', () => {
  const plan = filled();
  const shoulder = addGroup(plan);
  shoulder.rate = '30';
  assert.deepEqual(checkPlanEntry(plan).problems, [{ id: `rate-${shoulder.id}-hours`, text: 'Paint the hours for Shoulder, or remove it.', link: 'Paint the hours for shoulder' }]);
  Object.assign(plan.groups[0].times[0], { from: '', to: '' });
  plan.groups.pop();
  assert.deepEqual(ids(checkPlanEntry(plan)), ['plan-type']);
});

test('a plan sums up in rows', () => {
  const plan = filled();
  plan.groups[0].times.push(newTime(9));
  Object.assign(plan.groups[0].times[1], { from: '07:00', to: '09:00' });
  assert.deepEqual(summarisePlan(plan, { sendsPower: false }), [['Peak', '44c'], ['All other times', '27c'], ['Supply charge', '110c a day']]);
});

function quoted(values = {}) {
  const entry = newQuotes();
  Object.assign(entry.list[0], { price: '6,100', capacity: '9.6', power: '4', warranty: '10', ...values });
  return entry;
}

test('a finished quote is what the calculations take', () => {
  const { quotes, efficiency, wear, ownUse, reserve } = checkQuoteEntry(quoted(), 'dollar');
  assert.deepEqual(quotes, [{ id: '1', name: 'Quote 1', price: 6100, capacity: 9.6, power: 4, warrantyYears: 10, warrantyEnergy: null }]);
  assert.equal(checkQuoteEntry(quoted({ energy: '7.305 MWh' }), 'dollar').quotes[0].warrantyEnergy, 7305); // in kWh
  assert.deepEqual([efficiency, wear, ownUse, reserve], [0.88, 0.025, 20, 0]);
  for (const [field, text] of [['price', '0'], ['price', '-5'], ['capacity', '9600'], ['power', '5000'], ['warranty', '0'], ['warranty', '31']]) {
    assert.deepEqual(ids(checkQuoteEntry(quoted({ [field]: text }), 'dollar')), [`quote-1-${field}`], `${field} ${text}`);
  }
});

test('quotes can be added, removed and put back in place', () => {
  const entry = quoted();
  const second = addQuote(entry);
  addQuote(entry);
  removeQuote(entry, second.id);
  assert.deepEqual(entry.list.map(({ name }) => name), ['Quote 1', 'Quote 3']);
  assert.equal(addQuote(entry).name, 'Quote 4');
  undoRemove(entry);
  assert.deepEqual(entry.list.map(({ name }) => name), ['Quote 1', 'Quote 2', 'Quote 3', 'Quote 4']);
  second.name = ' quote 1 ';
  assert.ok(ids(checkQuoteEntry(entry, 'dollar')).includes('quote-2-name'));
});

test('assumptions say so until they are changed', () => {
  const entry = quoted();
  assert.equal(assumptions(entry).efficiencyChanged, false);
  entry.efficiency = '90%';
  assert.deepEqual(assumptions(entry), { efficiency: '90%', wear: '2.5%', ownUse: '20\u00A0W', reserve: '0%', efficiencyChanged: true, wearChanged: false, ownUseChanged: false, reserveChanged: false });
  assert.deepEqual(summariseQuotes(entry, 'dollar', { named: false }).slice(-3), [['Efficiency', '90%'], ['Wear (assumed)', '2.5% a year'], ['Uses itself (assumed)', '20\u00A0W']]);
  Object.assign(entry, { ownUse: '35 watts', reserve: '20 %' });
  const { ownUse, reserve } = checkQuoteEntry(entry, 'dollar');
  assert.deepEqual([ownUse, reserve], [35, 0.2]);
  assert.deepEqual(summariseQuotes(entry, 'dollar', { named: false }).slice(-2), [['Uses itself', '35\u00A0W'], ['Kept for blackouts', '20%']]);
  for (const [field, text] of [['ownUse', '-1'], ['ownUse', '1001'], ['ownUse', '0.02 kW'], ['ownUse', ''], ['reserve', '101'], ['reserve', '-5']]) {
    assert.deepEqual(ids(checkQuoteEntry({ ...quoted(), [field]: text }, 'dollar')), [`quotes-${field}`], `${field} ${text}`);
  }
});

test('any quote name reads well on buttons, in messages and in links to a problem', () => {
  const names = [['Quote 1', 'Quote 1'], ['quote 12', 'quote 12'], ['Quote for 1x Battery', '“Quote for 1x Battery”'], ['Tesla', '“Tesla”'], ['the big one', '“the big one”']];
  for (const [name, inText] of names) {
    assert.equal(nameInText(name), inText);
    assert.deepEqual(quoteTexts(name), {
      remove: `Remove ${inText}`, removed: `${inText} removed.`, undo: `Undo removing ${inText}`, figures: `These figures are for ${inText}.`
    });

    const entry = quoted({ name });
    Object.assign(addQuote(entry), { name, price: '1', power: '5', warranty: '10' });
    const { problems } = checkQuoteEntry(entry, 'dollar');
    assert.deepEqual(problems.map(({ text, link }) => [text, link])[0], [`Two quotes are called ${inText}. Change one.`, `Two quotes are called ${inText}`]);
    assert.equal(problems[1].link, `Enter the usable capacity for ${inText}`);
    // As a label it is bare.
    entry.list.pop();
    assert.equal(summariseQuotes(entry, 'dollar', { named: true })[0][0], name);
  }
});

test('a plan and its quotes fit on a button', () => {
  assert.equal(planInShort({ ...newPlan(), type: 'flat', rate: '31.5' }), '31.5c all day');
  const plan = filled();
  assert.equal(planInShort(plan), '44c peak, 27c other');
  assert.equal(planInShort({ ...plan, currency: 'pound' }), '44p peak, 27p other');
  Object.assign(addGroup(plan), { name: 'A long name that someone typed', rate: '30' });
  assert.equal(planInShort(plan), '44c peak, 30c A long … typed, 27c other');
  addGroup(plan);
  assert.equal(planInShort(plan), '4 rates');
  const entry = quoted();
  assert.equal(quotesInShort(entry, 'dollar'), '9.6 kWh, 4 kW');
  Object.assign(addQuote(entry), { price: '1', capacity: '5', power: '5', warranty: '10' });
  assert.equal(quotesInShort(entry, 'dollar'), '2 quotes');
});
