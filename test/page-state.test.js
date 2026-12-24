import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleNem12 } from '../site/js/example.js';
import { parseNem12 } from '../site/js/nem12.js';
import { chooseNmi, chooseRole } from '../site/js/page/meter-entry.js';
import { addQuote, noticeFinished, startJudging } from '../site/js/page/quote-entry.js';
import { cannotRemedy, dataNotes } from '../site/js/page/report-data.js';
import { derive, exampleState, keepPrevious, newState, shownProblem, startReading } from '../site/js/page/page-state.js';
import { busiestHours, busiestStretches } from '../site/js/page/meter-entry.js';
import { calculate } from '../site/js/results.js';
import { channelLine, dates, dayLine, parse } from './nem12-data.js';

const YEAR = dates('20250101', 365);
const flow = (suffix, days, kwh, options) => [channelLine(suffix, options), ...days.map((day) => dayLine(day, [], { fill: kwh }))];
const home = (...lines) => ({ id: 1, name: 'home.csv', data: parse(...lines.flat()), converted: null });
const SOLAR = home(flow('E1', YEAR, 0.4), flow('B1', YEAR, 0.2));

function finished(file = SOLAR) {
  const state = newState('Australia/Brisbane');
  Object.assign(state.plan, { type: 'flat', rate: '30', feedIn: '5', supply: '110' });
  Object.assign(state.quotes.list[0], { price: '6100', capacity: '9.6', power: '4', warranty: '10' });
  Object.assign(state, { file, asked: true, screen: 'answer' });
  return state;
}
function answer(state) {
  const { key, inputs: { exam: { readings, coverage, zone }, ...rest } } = derive(state);
  state.answer = { key, result: calculate({ readings, coverage, zone, ...rest }) };
  assert.equal(derive(state).kind, 'answer');
}

test('an answer is gone as soon as any entry behind it changes, and returns if it is changed back', () => {
  const state = finished();
  answer(state);
  const quote = state.quotes.list[0];
  const changes = [
    [state.plan, 'rate', '31'], [state.plan, 'feedIn', '6'], [state.plan, 'supply', '120'], [state.quotes, 'efficiency', '90'], [state.quotes, 'wear', '2'],
    [quote, 'price', '6101'], [quote, 'capacity', '10'], [quote, 'power', '5'], [quote, 'warranty', '12'], [quote, 'name', 'Other'],
    [state.meter, 'zone', 'Australia/Adelaide'], [state, 'file', { ...SOLAR, id: 2 }]
  ];
  for (const [object, field, value] of changes) {
    const before = object[field];
    object[field] = value;
    assert.equal(derive(state).answer, null, field);
    assert.equal(derive(state).kind, 'working', field);
    object[field] = before;
    assert.equal(derive(state).kind, 'answer', field);
  }
  quote.price = 'x';
  assert.deepEqual([derive(state).kind, derive(state).answer], ['fix', null]);
  quote.price = '6100';
  startReading(state, 'new.csv');
  assert.deepEqual([derive(state).kind, derive(state).answer], ['reading', null]);
});

test('a replaced file is put back with its answers if the new one is no use', () => {
  const state = finished();
  state.meter.place = 'qld';
  answer(state);
  startReading(state, 'bad.csv');
  Object.assign(state, { reading: null, refused: { title: 'Bad', text: '' } });
  assert.equal(derive(state).kind, 'refused');
  assert.equal(derive(state).answer, null);
  keepPrevious(state);
  assert.equal(derive(state).kind, 'answer');
});

test('the example is apart from what someone entered', () => {
  const own = newState('Australia/Sydney');
  Object.assign(own.plan, { type: 'flat', rate: '33.3' });
  own.quotes.list[0].price = '7777';
  const before = structuredClone(own);
  const state = exampleState(parseNem12(exampleNem12()), own);
  assert.equal(derive(state).problems.length, 0);
  assert.equal(state.own, own);
  state.plan.rate = '1';
  state.quotes.list[0].price = '2';
  answer(state);
  addQuote(state.quotes);
  assert.deepEqual(own, before);
});

test('the example is what the design promises', () => {
  const figuresOf = (ownUse) => {
    const state = exampleState(parseNem12(exampleNem12()));
    if (ownUse !== undefined) state.quotes.ownUse = ownUse;
    answer(state);
    const { quotes: [{ best, strategies }] } = state.answer.result;
    return [Math.round(strategies[best].annualSavings), strategies[best].payback.toFixed(1)];
  };
  // It has some capacity to spare, so it saves 787, 782, 777, 771, 765, 758 and 751 in the first seven years: 5,391 of its price of 6,100.
  // The other 709 are 0.95 of the 743 of year 8. (With all savings 2.5% less each year it would take 8.5.)
  assert.deepEqual(figuresOf('0'), [787, '8.0']);
  assert.deepEqual(figuresOf(), [747, '8.4']);
});

test('too little data gives no answer, whatever else is entered', () => {
  const short = home(flow('E1', YEAR.slice(0, 200), 0.4), flow('B1', YEAR.slice(0, 200), 0.2));
  const { kind, cannot, answer: none, key } = derive(finished(short));
  assert.deepEqual([kind, none, key], ['cannot', null, null]);
  assert.deepEqual(cannot.map(({ code }) => code), ['thin-months']);
});

test('a home that sends nothing is asked why', () => {
  const state = finished(home(flow('E1', YEAR, 0.4)));
  assert.deepEqual(derive(state).problems.map(({ id }) => id), ['meter-export']);
  state.meter.noExport = 'none';
  state.plan.feedIn = '';
  assert.equal(derive(state).kind, 'working'); // no feed-in rate is needed
  state.meter.noExport = 'missing';
  assert.equal(derive(state).kind, 'cannot');
});

test('two meters, a second circuit and solar that came later are asked about', () => {
  const two = finished(home(flow('E1', YEAR, 0.4), flow('B1', YEAR, 0.2), flow('E1', YEAR, 0.3, { nmi: 'HOME2' })));
  assert.deepEqual(derive(two).problems.map(({ id }) => id), ['meter-nmi']);
  const circuit = finished(home(flow('E1', YEAR, 0.4), flow('E2', YEAR, 0.1), flow('B1', YEAR, 0.2)));
  const { problems, meter: { channels } } = derive(circuit);
  const second = channels.find(({ name }) => name === 'E2');
  assert.deepEqual(problems.map(({ id }) => id), [second.field]);
  circuit.meter.roles.set(second.id, 'separate');
  assert.equal(derive(circuit).kind, 'working');
  assert.equal(derive(circuit).meter.separate, 1);
  const days = dates('20240101', 731);
  const late = finished(home(flow('E1', days, 0.4), [channelLine('B1'), ...days.map((day) => dayLine(day, [], { fill: day < '20240701' ? 0 : 0.2 }))]));
  assert.deepEqual(derive(late).problems.map(({ id }) => id), ['meter-solar']);
  const { solar: solarDate } = derive(late).meter;
  Object.assign(late.meter, { solar: 'yes', solarDate });
  const start = derive(late).meter.exam.coverage.start;
  late.meter.solar = 'no';
  assert.ok(start > derive(late).meter.exam.coverage.start);
});

test('a new meter carries on from the one before it, and two in use together are asked about', () => {
  const problems = (first, second) => derive(finished(home(
    flow('E1', YEAR.slice(0, first), 0.4, { serial: 'OLD' }), flow('E1', YEAR.slice(second), 0.4, { serial: 'NEW' }), flow('B1', YEAR, 0.2)
  ))).problems.length;
  assert.equal(problems(200, 200), 0);
  assert.equal(problems(200, 199), 0); // both have the day of the change
  assert.equal(problems(200, 190), 1);
});

test('the busiest hours can run past midnight', () => {
  const hourly = new Array(24).fill(0);
  Object.assign(hourly, { 23: 5, 0: 5, 1: 5, 12: 1 });
  assert.deepEqual(busiestHours(hourly), { from: 23, to: 2, length: 3 });
  assert.equal(busiestHours(new Array(24).fill(0)), null);
  // Without a gap the two are the same, and with one every stretch has its own hours, or none if it has little.
  const at = (hours) => Array.from({ length: 24 }, (_, hour) => hours[hour] ?? 0);
  const said = (hours, share) => busiestStretches(at(hours), share).map(({ from, to }) => [from, to]);
  assert.deepEqual(busiestStretches(hourly), [busiestHours(hourly)]);
  assert.deepEqual(busiestStretches(at({})), []);
  assert.deepEqual(said({ 3: 1, 4: 5, 5: 1, 6: 5 }, 0.8), [[4, 7]]);
  assert.deepEqual(said({ 4: 2, 5: 3, 13: 3, 14: 2 }, 0.8), [[5, 6], [13, 15]]);
  assert.deepEqual(said({ 4: 1, 13: 9, 14: 9 }, 0.8), [[13, 15]]);
  assert.deepEqual(said({ 10: 4, 23: 4, 0: 4 }, 0.8), [[10, 11], [23, 1]]);
  assert.deepEqual(said(Object.fromEntries(at({}).map((_, hour) => [hour, 1])), 1), [[0, 0]]);
});

test('problems stay quiet until a field was left or someone tried to go on', () => {
  const state = newState('UTC');
  const id = 'quote-1-price';
  assert.equal(shownProblem(state, derive(state), id), null);
  state.touched.add(id);
  assert.match(shownProblem(state, derive(state), id), /^Enter the installed price/);
  assert.equal(shownProblem(state, derive(state), 'quote-1-power'), null);
  assert.equal(shownProblem(state, derive(state), 'plan-type'), null);
  state.tried.add('quotes');
  assert.match(shownProblem(state, derive(state), 'quote-1-power'), /power limit/);
  assert.equal(shownProblem(state, derive(state), 'plan-type'), null); // that is another step
});

const lateSolar = (days, first, options) => [channelLine('B1', options), ...days.map((day) => dayLine(day, [], { fill: day < first ? 0 : 0.2 }))];

test('answers about one meter are not used for another', () => {
  const [one, two] = [{ nmi: 'HOME1' }, { nmi: 'HOME2' }];
  const state = finished(home(flow('E1', YEAR, 0.4, one), lateSolar(YEAR, '20250301', one), flow('E1', YEAR, 0.4, two), lateSolar(YEAR, '20250401', two)));
  chooseNmi(state.meter, 'HOME1');
  Object.assign(state.meter, { solar: 'no', solarDate: derive(state).meter.solar, noExport: 'none' });
  assert.equal(derive(state).kind, 'working');
  chooseNmi(state.meter, 'HOME2');
  assert.deepEqual([state.meter.solar, state.meter.noExport], [null, null]);
  assert.deepEqual(derive(state).problems.map(({ id }) => id), ['meter-solar']);
});

test('the answer about solar only counts for the channels and the date it was given for', () => {
  const state = finished(home(flow('E1', YEAR, 0.4), lateSolar(YEAR, '20250301')));
  const { solar } = derive(state).meter;
  Object.assign(state.meter, { solar: 'no', solarDate: solar });
  assert.equal(derive(state).meter.solarAnswer, 'no');
  state.meter.solarDate = '1 January 2020';
  assert.equal(derive(state).meter.solarAnswer, null);
  chooseRole(state.meter, 'any', 'import');
  assert.equal(state.meter.solar, null);
});

test('a refusal that comes from the answer about solar offers the other answer', () => {
  const state = finished(home(flow('E1', YEAR, 0.4), lateSolar(YEAR, '20250501')));
  Object.assign(state.meter, { solar: 'yes', solarDate: derive(state).meter.solar });
  const { kind, meter } = derive(state);
  assert.equal(kind, 'cannot');
  const { texts, wholeFile } = cannotRemedy(meter);
  assert.equal(wholeFile, true);
  assert.match(texts[0], /^You said solar was installed around 1 May 2025/);
  assert.match(dataNotes(meter, []).join(' '), /Readings before 1 May 2025 are not used/);
  state.meter.solar = 'no';
  assert.equal(derive(state).kind, 'working');
  // Without enough data either way, the other answer is no help.
  const few = YEAR.slice(0, 200);
  const short = finished(home(flow('E1', few, 0.4), lateSolar(few, '20250401')));
  Object.assign(short.meter, { solar: 'yes', solarDate: derive(short).meter.solar });
  assert.equal(derive(short).kind, 'cannot');
  assert.equal(cannotRemedy(derive(short).meter).wholeFile, false);
});

test('rows with too many values are named first among the notes, also without an answer', () => {
  const warnings = [{ code: 'extra-cells', count: 2, line: 1234 }];
  const text = '2 rows have more values than there are columns. The first is line 1,234. A comma inside a number can cause this, which would make the figures wrong. Check the file.';
  const short = home(flow('E1', YEAR.slice(0, 200), 0.4), flow('B1', YEAR.slice(0, 200), 0.2));
  for (const [file, kind] of [[SOLAR, 'working'], [short, 'cannot']]) {
    const { meter, kind: found } = derive(finished(file));
    assert.equal(found, kind);
    assert.equal(dataNotes(meter, file.data.issues, [], warnings)[0].replaceAll('\u00A0', ' '), text);
  }
});

test('one meter listed twice is named as the cause, with the way out', () => {
  const state = finished(home(flow('E1', YEAR, 0.4), flow('E1', YEAR, 0.4, { serial: 'M2' }), flow('B1', YEAR, 0.2)));
  for (const { id, role } of derive(state).meter.channels) if (!role) chooseRole(state.meter, id, 'import');
  const [problem] = derive(state).problems;
  assert.equal(problem.id, 'meter-message');
  assert.match(problem.text, /^Two meters have exactly the same readings\..*“Do not use”/);
  // For part of the year only, there are readings but not enough.
  const part = finished(home(flow('E1', YEAR, 0.4), flow('E1', YEAR.slice(100, 150), 0.4, { serial: 'M2' }), flow('B1', YEAR, 0.2)));
  for (const { id, role } of derive(part).meter.channels) if (!role) chooseRole(part.meter, id, 'import');
  const { kind, meter } = derive(part);
  assert.equal(kind, 'cannot');
  assert.match(dataNotes(meter, []).join(' '), /exactly the same readings on 50 days/);
  const { texts, channel } = cannotRemedy(meter);
  assert.match(texts.join(' '), /“Do not use”/);
  assert.equal(channel, meter.channels.find(({ name }) => name === 'E1, meter M2').field);
});

test('the clock of the file is asked about by time zone, however the place was chosen', () => {
  for (const zone of ['Australia/Perth', 'Australia/Darwin', 'Australia/Eucla']) {
    const state = finished();
    Object.assign(state.meter, { place: 'other', zone });
    assert.deepEqual(derive(state).problems.map(({ id }) => id), ['meter-clock'], zone);
    state.meter.clock = 'nem';
    assert.equal(derive(state).kind, 'working', zone);
  }
  const state = finished();
  Object.assign(state.meter, { place: 'other', zone: 'Australia/Sydney' });
  assert.equal(derive(state).meter.askClock, false);
});

test('a quote that was only just added is not called wrong', () => {
  const state = finished();
  answer(state);
  const added = addQuote(state.quotes);
  const id = `quote-${added.id}-price`;
  state.tried.add('quotes');
  assert.deepEqual([derive(state).kind, derive(state).answer], ['fix', null]);
  assert.equal(shownProblem(state, derive(state), id), null);
  state.touched.add(id);
  assert.match(shownProblem(state, derive(state), id), /installed price/);
  assert.equal(shownProblem(state, derive(state), `quote-${added.id}-power`), null);
  state.quotes.list[0].price = 'x';
  assert.equal(derive(state).kind, 'fix'); // that one is a mistake
  state.quotes.list[0].price = '6100';
  startJudging(state.quotes); // the person tried to go on
  assert.equal(derive(state).kind, 'fix');
  assert.match(shownProblem(state, derive(state), `quote-${added.id}-power`), /power limit/);
  // Once finished it is a quote like any other.
  added.isNew = true;
  Object.assign(added, { price: '5000', capacity: '5', power: '3', warranty: '10' });
  noticeFinished(state.quotes, derive(state).quotes.problems);
  added.price = 'x';
  assert.equal(derive(state).kind, 'fix');
});
