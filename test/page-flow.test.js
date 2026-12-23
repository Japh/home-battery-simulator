import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleNem12 } from '../site/js/example.js';
import { parseNem12 } from '../site/js/nem12.js';
import { fixList, goOn, leadsNowhere, nextScreen, visit } from '../site/js/page/flow.js';
import { derive, exampleState, keepPrevious, newState, setAside, shownProblem, startReading, takeFile } from '../site/js/page/page-state.js';
import { addQuote } from '../site/js/page/quote-entry.js';
import { channelLine, dates, dayLine, parse } from './nem12-data.js';

const YEAR = dates('20250101', 365);
const flow = (suffix, days, kwh) => [channelLine(suffix), ...days.map((day) => dayLine(day, [], { fill: kwh }))];
const homeWith = (days) => ({ id: days.length, name: 'home.csv', data: parse(...flow('E1', days, 0.4), ...flow('B1', days, 0.2)), converted: null });
const HOME = homeWith(YEAR);
const SHORT = homeWith(YEAR.slice(0, 200));

const PLAN = { type: 'flat', rate: '30', feedIn: '5', supply: '110' };
const QUOTE = { price: '6100', capacity: '9.6', power: '4', warranty: '10' };
const shown = (state) => derive(state).shown;
const fixes = (state) => fixList(state, derive(state), state.screen);

function started({ file = HOME, plan = {}, quote = {} } = {}) {
  const state = newState('Australia/Brisbane');
  state.file = file;
  Object.assign(state.plan, plan);
  Object.assign(state.quotes.list[0], quote);
  return state;
}

test('the main button leads from the meter to the plan, the quote and the answer', () => {
  const state = started({ plan: PLAN, quote: QUOTE });
  const seen = [shown(state)];
  for (let i = 0; i < 3; i++) {
    goOn(state);
    seen.push(shown(state));
  }
  assert.deepEqual(seen, ['meter', 'plan', 'quotes', 'working']);
  assert.equal(state.asked, true);
  assert.equal(state.tried.size, 0);
});

test('with something wrong it stays, says what to fix, and says so once it is fixed', () => {
  const state = started({ plan: { ...PLAN, rate: '', supply: 'x' } });
  visit(state, 'plan');
  assert.equal(fixes(state), null);
  goOn(state);
  assert.equal(shown(state), 'plan');
  const { title, problems } = fixes(state);
  assert.equal(title, 'Two things to fix before the next step');
  assert.deepEqual(problems.map(({ id }) => id), ['plan-rate', 'plan-supply']);
  assert.ok(problems.every(({ link }) => link));
  assert.match(shownProblem(state, derive(state), 'plan-rate'), /^Enter/);
  state.plan.rate = '30';
  assert.equal(fixes(state).title, 'One thing to fix before the next step');
  state.plan.supply = '110';
  assert.deepEqual(fixes(state), { title: 'Your plan is ready', problems: [] });
  goOn(state);
  assert.equal(shown(state), 'quotes');
  // Coming back later, the box is gone.
  visit(state, 'plan');
  assert.equal(fixes(state), null);
});

test('leaving a step that is not finished keeps what was wrong', () => {
  const state = started();
  visit(state, 'plan');
  goOn(state);
  visit(state, 'meter');
  visit(state, 'plan');
  assert.equal(fixes(state).title, 'One thing to fix before the next step');
});

test('the answer leads to an earlier step if that has something wrong', () => {
  const state = started({ plan: { ...PLAN, feedIn: '' }, quote: { ...QUOTE, power: '' } });
  visit(state, 'quotes');
  goOn(state); // first what is wrong on this screen
  assert.equal(shown(state), 'quotes');
  assert.equal(fixes(state).title, 'One thing to fix before the answer');
  assert.equal(state.asked, false);
  state.quotes.list[0].power = '4';
  goOn(state);
  assert.equal(shown(state), 'plan');
  assert.equal(fixes(state).title, 'One thing to fix before the answer');
  state.plan.feedIn = '5';
  assert.equal(nextScreen(state, derive(state)), 'answer'); // and not the quote again
  goOn(state);
  assert.equal(shown(state), 'working');
});

test('without a file the answer leads to the start', () => {
  const state = started({ file: null, plan: PLAN, quote: QUOTE });
  assert.equal(shown(state), 'start');
  assert.equal(shownProblem(state, derive(state), 'choose-file'), null);
  visit(state, 'plan'); // a plan can be entered before there is a file
  assert.equal(shown(state), 'plan');
  visit(state, 'quotes');
  goOn(state);
  assert.equal(shown(state), 'start');
  assert.equal(shownProblem(state, derive(state), 'choose-file'), 'Choose a meter file.');
});

test('from the answer any step opens, and its main button leads back', () => {
  const state = started({ plan: PLAN, quote: QUOTE });
  visit(state, 'answer');
  state.answer = { key: derive(state).key, result: {} };
  assert.equal(shown(state), 'answer');
  for (const step of ['meter', 'plan', 'quotes']) {
    visit(state, step);
    assert.equal(shown(state), step);
    goOn(state);
    assert.equal(shown(state), 'answer', step);
  }
  visit(state, 'plan');
  state.plan.rate = '';
  goOn(state);
  assert.equal(shown(state), 'plan');
  assert.equal(fixes(state).title, 'One thing to fix before the answer');
});

test('the browser’s buttons never show an answer to entries that are wrong', () => {
  const state = started({ plan: PLAN, quote: QUOTE });
  visit(state, 'answer');
  visit(state, 'plan');
  state.plan.rate = 'x';
  visit(state, 'answer'); // Back
  assert.deepEqual([state.screen, shown(state)], ['plan', 'plan']);
  assert.equal(state.plan.rate, 'x');
  assert.equal(fixes(state).title, 'One thing to fix before the answer');
  // After a reload the history is still there, and the entries are not. Nothing is called wrong yet.
  const fresh = newState('Australia/Brisbane');
  visit(fresh, 'answer');
  assert.deepEqual([shown(fresh), fresh.asked, fresh.tried.size], ['start', false, 0]);
});

test('the example goes straight to the answer', () => {
  const state = exampleState(parseNem12(exampleNem12()));
  assert.equal(shown(state), 'working');
  visit(state, 'meter');
  assert.equal(shown(state), 'meter');
  goOn(state);
  assert.equal(shown(state), 'working');
});

test('a file is replaced from any screen, and a refused one can be given up', () => {
  const state = started({ plan: PLAN, quote: QUOTE });
  visit(state, 'answer');
  startReading(state, 'other.csv');
  assert.equal(shown(state), 'reading');
  visit(state, 'plan'); // the other steps stay open meanwhile
  assert.equal(shown(state), 'plan');
  visit(state, 'meter');
  Object.assign(state, { reading: null, refused: { title: 'Bad', text: '', name: 'other.csv' } });
  assert.equal(shown(state), 'refused');
  visit(state, 'answer');
  assert.equal(shown(state), 'refused');
  keepPrevious(state);
  assert.equal(shown(state), 'meter');
  goOn(state);
  assert.equal(shown(state), 'working');
  // A good one shows its details first.
  startReading(state, 'other.csv');
  takeFile(state, homeWith(dates('20240101', 366)));
  assert.equal(shown(state), 'meter');
  assert.equal(fixes(state), null);
  assert.equal(nextScreen(state, derive(state)), 'answer');
});

test('the converter stands in for the first step until its file is used or given up', () => {
  const state = started({ plan: PLAN, quote: QUOTE });
  const before = state.file;
  setAside(state);
  state.converter = { id: 2 };
  assert.equal(shown(state), 'convert');
  visit(state, 'quotes');
  assert.equal(shown(state), 'quotes');
  goOn(state); // there is no file yet
  assert.equal(shown(state), 'convert');
  takeFile(state, { ...HOME, id: 'converted' });
  assert.deepEqual([shown(state), fixes(state)], ['meter', null]);
  setAside(state);
  state.converter = { id: 2 };
  keepPrevious(state);
  assert.deepEqual([shown(state), state.file.id], ['meter', 'converted']);
  assert.equal(before, HOME);
});

test('a file without enough data has no answer, and says so before the plan is entered', () => {
  const state = started({ file: SHORT });
  assert.equal(nextScreen(state, derive(state)), 'answer');
  goOn(state);
  assert.deepEqual([shown(state), state.asked], ['cannot', false]);
  visit(state, 'plan');
  assert.equal(shown(state), 'plan');
  goOn(state);
  assert.equal(shown(state), 'cannot');
  // With a better file it goes on from step to step.
  startReading(state, 'home.csv');
  takeFile(state, HOME);
  goOn(state);
  assert.deepEqual([shown(state), fixes(state)], ['plan', null]);
});

test('an added quote is not in the box until someone goes on with it', () => {
  const state = started({ plan: PLAN, quote: { ...QUOTE, price: '' } });
  visit(state, 'quotes');
  goOn(state);
  assert.equal(fixes(state).problems.length, 1);
  state.quotes.list[0].price = '6100';
  assert.equal(fixes(state).title, 'Your quote is ready');
  const added = addQuote(state.quotes);
  assert.equal(fixes(state), null);
  goOn(state);
  assert.equal(shown(state), 'quotes');
  assert.equal(fixes(state).title, 'Four things to fix before the answer');
  Object.assign(added, QUOTE);
  assert.equal(fixes(state).title, 'Your quotes are ready');
});

test('going back to the answer says what an added quote still needs', () => {
  const state = started({ plan: PLAN, quote: QUOTE });
  visit(state, 'answer');
  visit(state, 'quotes');
  addQuote(state.quotes);
  assert.equal(leadsNowhere(state, 'answer'), false);
  visit(state, 'answer');
  assert.equal(state.screen, 'quotes');
  assert.equal(fixes(state).title, 'Four things to fix before the answer');
  assert.equal(leadsNowhere(state, 'answer'), true); // the box is there already
});
