import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleNem12 } from '../site/js/example.js';
import { parseNem12 } from '../site/js/nem12.js';
import { addFileActions } from '../site/js/page/files.js';
import { goOn, visit } from '../site/js/page/flow.js';
import { derive, exampleState, newState } from '../site/js/page/page-state.js';
import { addQuote } from '../site/js/page/quote-entry.js';
import { createTrail } from '../site/js/page/trail.js';
import { channelLine, dates, dayLine, parse } from './nem12-data.js';

const YEAR = dates('20250101', 365);
const dataOf = (days) => parse(...['E1', 'B1'].flatMap((suffix) => [channelLine(suffix), ...days.map((day) => dayLine(day, [], { fill: 0.3 }))]));
const GOOD = { result: { kind: 'nem12', data: dataOf(YEAR) } };
const SHORT = { result: { kind: 'nem12', data: dataOf(YEAR.slice(0, 200)) } };
const BAD = { error: { name: 'Error', message: 'x' } };
const EXAMPLE = parseNem12(exampleNem12());

// As much of the browser's history and of main.js as the flow needs. `outcome` is what reading the next file gives.
function page() {
  const entries = [{ state: null }];
  let index = 0;
  const history = {
    get state() { return entries[index].state; },
    replaceState(state) { entries[index] = { state: structuredClone(state) }; },
    pushState(state) { entries.splice(++index, Infinity, { state: structuredClone(state) }); },
    back() { move(-1); }
  };
  const app = { state: newState('Australia/Brisbane'), said: [], shows: 0 };
  const trail = createTrail(history);
  function move(by) {
    if (!entries[index + by]) return;
    index += by;
    if (trail.travel(app, history.state)) app.show();
  }
  app.render = () => { app.derived = derive(app.state); };
  app.show = () => {
    app.render();
    trail.add(app.state);
    app.shows++;
  };
  app.openExample = () => {
    if (app.state.reading) app.giveUpFile();
    app.stopReading();
    app.state = exampleState(EXAMPLE, app.state);
  };
  app.closeExample = () => { app.state = app.state.own; };
  let finish = null;
  const lane = { run: () => new Promise((resolve) => { finish = resolve; }), stop() {} };
  addFileActions(app, { lane, announce: (text) => app.said.push(text) });
  trail.start(app.state);
  app.render();
  return {
    app, entries, history,
    shown: () => derive(app.state).shown,
    go(screen) { visit(app.state, screen); app.show(); },
    next() { goOn(app.state); app.show(); },
    example() { app.openExample(); app.show(); },
    leave() { app.closeExample(); app.show(); },
    choose: (name = 'home.csv') => app.takeFiles([{ name }]),
    async finish(outcome) { finish(outcome); await new Promise((resolve) => { setTimeout(resolve, 0); }); },
    async load(outcome, name) { this.choose(name); await this.finish(outcome); },
    back: () => move(-1), forward: () => move(1)
  };
}

const PLAN = { type: 'flat', rate: '30', feedIn: '5', supply: '110' };
const QUOTE = { price: '6100', capacity: '9.6', power: '4', warranty: '10' };

function enter({ app: { state } }, rate = '30') {
  Object.assign(state.plan, PLAN, { rate });
  Object.assign(state.quotes.list[0], QUOTE);
}

// A page on which someone went through every step to the answer.
async function answered() {
  const one = page();
  await one.load(GOOD, 'old.csv');
  enter(one);
  for (let i = 0; i < 3; i++) one.next();
  assert.equal(one.shown(), 'working');
  return one;
}

test('Back and Forward go through the steps, and an entry holds nothing that was entered', async () => {
  const one = await answered();
  const seen = [];
  for (const go of ['back', 'back', 'back', 'forward', 'forward', 'forward']) {
    one[go]();
    seen.push(one.shown());
  }
  assert.deepEqual(seen, ['quotes', 'plan', 'meter', 'plan', 'quotes', 'working']);
  assert.deepEqual(one.entries.map(({ state }) => state), ['meter', 'plan', 'quotes', 'answer'].map((screen, at) => ({ screen, example: false, at })));
});

test('the example puts a typed plan and quote aside, and its button brings them back', () => {
  const one = page();
  enter(one, '33.3');
  const own = one.app.state;
  const before = structuredClone(own);
  one.example();
  assert.deepEqual([one.shown(), one.app.state.example], ['working', true]);
  one.go('plan');
  one.app.state.plan.rate = '99';
  one.leave();
  assert.equal(one.app.state, own);
  assert.deepEqual(own, before);
  assert.equal(one.shown(), 'start');
});

test('a file loaded in the example goes with the person’s own plan and quote', async () => {
  const one = page();
  enter(one, '33.3');
  const own = one.app.state;
  one.example();
  one.choose();
  assert.deepEqual([one.app.state === own, one.shown()], [true, 'reading']);
  await one.finish(GOOD);
  assert.deepEqual([one.shown(), one.app.state.example, one.app.state.plan.rate, one.app.state.quotes.list[0].price], ['meter', false, '33.3', '6100']);
  assert.equal(one.app.state.quotes.list.length, 1);
  // Several files at once are refused, and that is not in the example either.
  one.example();
  one.app.takeFiles([{ name: 'a' }, { name: 'b' }]);
  assert.deepEqual([one.shown(), one.app.state], ['refused', own]);
});

test('Back leaves the example for the start, and Forward opens it again', () => {
  const one = page();
  enter(one, '33.3');
  one.example();
  one.back();
  assert.deepEqual([one.shown(), one.app.state.example, one.app.state.plan.rate], ['start', false, '33.3']);
  one.forward();
  assert.deepEqual([one.shown(), one.app.state.example], ['working', true]);
  one.go('plan');
  one.back();
  assert.deepEqual([one.shown(), one.app.state.example], ['working', true]);
  one.back();
  assert.equal(one.shown(), 'start');
});

test('going back to the example gives up a file that is still being read', async () => {
  const one = page();
  one.example();
  one.choose();
  one.back();
  assert.deepEqual([one.shown(), one.app.state.example], ['working', true]);
  await one.finish(GOOD);
  assert.equal(one.app.state.example, true);
  one.leave();
  assert.equal(one.shown(), 'start');
});

test('a file with too little data has a place of its own in the history', async () => {
  const one = page();
  one.go('plan');
  one.go('quotes');
  const shows = one.app.shows;
  await one.load(SHORT);
  assert.equal(one.shown(), 'cannot');
  assert.equal(one.app.shows, shows + 2); // reading, and this: each from its start
  assert.match(one.app.said.at(-1), /There is not enough data/);
  one.back();
  assert.equal(one.shown(), 'meter');
  one.back();
  assert.equal(one.shown(), 'quotes');
  one.forward();
  one.forward();
  assert.equal(one.shown(), 'cannot');
});

test('someone who went on to another step stays there when the file is read', async () => {
  const one = page();
  one.choose();
  one.go('plan');
  const { shows } = one.app;
  await one.finish(SHORT);
  assert.deepEqual([one.shown(), one.app.shows], ['plan', shows]);
});

test('one press of Back after a refused file shows the answer again', async () => {
  for (const viaMeter of [true, false]) {
    const one = await answered();
    if (viaMeter) one.go('meter');
    await one.load(BAD, 'bad.csv');
    assert.equal(one.shown(), 'refused');
    one.back();
    assert.deepEqual([one.shown(), one.app.state.file.name], ['working', 'old.csv']);
    one.back();
    assert.equal(one.shown(), 'quotes');
  }
});

test('one press of Back in the converter goes to a screen that can be used, and the converter stays open', async () => {
  const one = await answered();
  one.go('meter');
  one.app.reopenConverter = null;
  one.app.state.previous = { file: one.app.state.file, meter: one.app.state.meter };
  Object.assign(one.app.state, { file: null, converter: { id: 9 } });
  one.back();
  assert.equal(one.shown(), 'quotes');
  assert.deepEqual(one.app.state.converter, { id: 9 });
  one.forward();
  assert.equal(one.shown(), 'convert');
});

test('Back to the answer with an unfinished quote says what to fix, and the next press goes on', async () => {
  const one = await answered();
  one.go('quotes');
  addQuote(one.app.state.quotes);
  one.back();
  assert.equal(one.shown(), 'quotes');
  assert.ok(one.app.state.tried.has('quotes'));
  one.back();
  assert.equal(one.shown(), 'plan');
});

test('cancelling a file, or keeping the old one, returns to where the new one was chosen', async () => {
  for (const [screen, shown] of [['answer', 'working'], ['quotes', 'quotes'], ['meter', 'meter']]) {
    const one = await answered();
    one.go(screen);
    one.choose('new.csv');
    one.app.keepPrevious();
    assert.deepEqual([one.shown(), one.app.state.file.name], [shown, 'old.csv'], `cancel on ${screen}`);
    await one.load(BAD, 'bad.csv');
    await one.load(BAD, 'worse.csv'); // still the first screen
    one.app.keepPrevious();
    assert.deepEqual([one.shown(), one.app.state.file.name], [shown, 'old.csv'], `keep on ${screen}`);
  }
  const none = page();
  none.go('plan');
  none.choose();
  none.app.keepPrevious();
  assert.deepEqual([none.shown(), none.app.state.reading], ['plan', null]);
});

test('after a reload the history still tells Back from Forward', () => {
  const one = page();
  one.go('plan');
  one.go('quotes');
  one.app.state = newState('Australia/Brisbane');
  const trail = createTrail(one.history);
  trail.start(one.app.state);
  assert.deepEqual(one.history.state, { screen: 'meter', example: false, at: 2 });
});

test('Back after a file with too little data was replaced does not go on to the next step', async () => {
  const one = page();
  await one.load(SHORT);
  await one.load(GOOD);
  assert.equal(one.app.state.screen, 'meter');
  one.back();
  assert.equal(one.app.state.screen, 'meter');
  assert.equal(one.app.state.file.name, 'home.csv');
});
