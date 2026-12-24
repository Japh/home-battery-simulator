// Ties the page together. `app` holds the state, what follows from it and everything a person can do. Each
// action changes the state and calls render(), which makes the page match it at once. One that leads to another
// screen calls show(). Screens are listed in screens.js, and flow.js says how one leads to the next.

import { exampleNem12 } from '../example.js';
import { parseNem12 } from '../nem12.js';
import { createAnnouncer } from './announce.js';
import { createBackground } from './background.js';
import { createCloseUps, shownQuote } from './close-ups.js';
import { deriveConverter } from './converter.js';
import { fill, focusOn } from './dom.js';
import { drawCharts, watchCharts } from './draw.js';
import { createExampleYear } from './example-year.js';
import { addFileActions } from './files.js';
import { fixList, goOn, visit } from './flow.js';
import { barContents } from './header.js';
import { createHold } from './hold.js';
import { createLane, STALE } from './lane.js';
import { WHOLE } from './meter-entry.js';
import { derive, exampleState, newState, shownProblem } from './page-state.js';
import { fillInTimes, REPLACED, undoFileTimes, useFileTimes, warningNews } from './plan-times.js';
import { addQuote, noticeFinished } from './quote-entry.js';
import { refreshPrices } from './report.js';
import { SCREENS } from './screens.js';
import { createTrail } from './trail.js';
import { describeAnswer, rankQuotes } from './verdict-words.js';

const ANSWER_DELAY = 400; // ms after the last change
const TITLE = 'Home Battery Simulator';
const HEADING = 'screen-title'; // in every screen

const WITHOUT_TRIES = { hour: null, price: null }; // what a change of an entry ends in the view

const byId = (id) => document.getElementById(id);
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const createWorker = createBackground();
const answers = createLane(createWorker);
const announcer = createAnnouncer(byId('status'));
const trail = createTrail(history);

const app = { state: newState(browserZone()), derived: null, converting: null };

// ---- Showing the state

let shownPlace = null; // the screen, where the answer and what stands in for it count as one
let shownKind = null;
let shownReport = [];

// The report takes a while to build, so it is only built again if something in it changed.
function isReportNew() {
  const { state, derived } = app;
  const { hour, year, weeks, stripMonth, brush, cell, stuck, ...view } = state.view; // changes of these are shown by their own part
  const now = [derived.shown, derived.answer, app.closeUp(), derived.meter.exam, derived.meter.used, state.plan.currency, state.quotes.efficiency, state.quotes.wear, state.quotes.ownUse, state.quotes.reserve, JSON.stringify(view)];
  const isNew = now.length !== shownReport.length || now.some((value, i) => value !== shownReport[i]);
  shownReport = now;
  return isNew;
}

function render() {
  const { state } = app;
  app.derived = derive(state);
  app.converting = state.converter ? deriveConverter(state) : null;
  const { shown } = app.derived;
  const [top, contents] = [byId('top'), byId('contents')];
  const place = state.screen === 'answer' ? 'answer' : shown;
  const active = document.activeElement;
  const isMoved = place !== shownPlace;
  const before = !isMoved && contents.contains(active) ? active.getBoundingClientRect().top : null;
  const height = top.offsetHeight;

  document.title = state.example ? `Example: ${TITLE}` : TITLE;
  byId('example').hidden = !state.example;
  byId('privacy-short').hidden = shown === 'start'; // which has it in its own words
  fill(byId('bar'), barContents(app));
  if (isMoved) {
    fill(byId('top-contents')); // nothing is carried over from another screen
    fill(contents);
    shownReport = [];
  }
  const { top: topContents = null, band, contents: contentsOf } = SCREENS[shown];
  top.hidden = !topContents;
  fill(byId('top-contents'), topContents?.(app));
  fill(byId('band'), band?.(app));
  drawCharts(byId('band'));
  // While a new answer is on its way the top keeps its size, so that the page does not jump.
  if (shown !== 'working') top.style.minHeight = '';
  else if (shownKind === 'answer' && !isMoved) top.style.minHeight = `${height}px`;
  if (place !== 'answer' || isReportNew()) {
    fill(contents, contentsOf(app));
    drawCharts(contents);
  }
  drawCharts(top);
  shownPlace = place;
  shownKind = shown;

  if (active !== document.body && !active.isConnected) focusOn(HEADING);
  // The page changes height above and around the field someone is typing in.
  else if (before !== null) window.scrollBy(0, active.getBoundingClientRect().top - before);
}

// ---- Going from screen to screen

// Shows the screen in the state from its start.
function show() {
  render();
  trail.add(app.state);
  window.scrollTo(0, 0);
  focusOn(HEADING);
  answerSoon(0);
  isWaiting = app.derived.shown === 'working';
  announcer.stop();
  said.note = noteNow();
  // The start looks the same with and without this, and the focus is on its heading.
  const missing = app.derived.shown === 'start' && app.problem('choose-file');
  if (missing) announcer.say(missing);
}

app.render = render;
app.show = show;
app.focus = focusOn;

app.goTo = (screen, id = null) => {
  visit(app.state, screen);
  show();
  if (id) focusOn(id);
};

app.goOn = () => {
  goOn(app.state);
  show();
};

window.addEventListener('popstate', ({ state }) => {
  if (state?.screen && trail.travel(app, state)) show();
});

// ---- Announcements for screen readers

let isWaiting = false; // to announce an answer that is not there yet
const said = { difference: null, note: '' }; // what was announced last

function announce(text) {
  isWaiting = false;
  announcer.announce(text);
}

// What stands at the top of a step beside its heading.
function noteNow() {
  const { state, derived } = app;
  if (derived.shown === 'meter' && derived.cannot) return byId('meter-cannot').textContent;
  return ['meter', 'plan', 'quotes'].includes(derived.shown) ? fixList(state, derived, derived.shown)?.title ?? '' : '';
}

// The new answer, or what is still to fix, and any new warning about the plan's times.
function announceChange() {
  const { state: { screen }, derived: { shown, times: { difference } } } = app;
  isWaiting = shown === 'working';
  if (isWaiting) return;
  const news = warningNews(difference, said.difference);
  const note = noteNow();
  const texts = [shown === 'answer' && 'Answer updated.', screen === 'answer' && byId(HEADING).textContent, note !== said.note && note, news].filter(Boolean);
  Object.assign(said, { difference, note });
  if (texts.length > 0) announce(texts.join(' '));
}

// ---- Working out the answer

let answerTimer = null;

function answerSoon(delay = ANSWER_DELAY) {
  clearTimeout(answerTimer);
  if (app.derived.kind === 'working') answerTimer = setTimeout(work, delay);
}

async function work() {
  const { key, inputs, kind } = app.derived;
  if (kind !== 'working') return;
  const { state } = app;
  const { exam: { readings, coverage, zone }, ...rest } = inputs;
  const outcome = await answers.run('calculate', { readings, coverage, zone, ...rest });
  if (outcome === STALE || app.state !== state) return;
  // Kept with its key, so it is only shown if the entries are still the same.
  if (outcome.error) state.failed = { key, error: outcome.error };
  else state.answer = { key, inputs, result: outcome.result };
  render();
  if (isWaiting) announceChange();
}

let worded = null; // { answer, currency, words }

app.answer = () => {
  const { derived: { answer }, state: { plan: { currency } } } = app;
  if (worded?.answer !== answer || worded.currency !== currency) {
    const quotes = rankQuotes(answer.result);
    worded = { answer, currency, quotes, result: answer.result, words: describeAnswer(quotes, answer.result, answer.inputs, currency) };
  }
  return worded;
};

app.exampleYear = createExampleYear(createLane(() => createWorker({ orPage: false })), () => render());

const closeUps = createCloseUps(createLane(createWorker), () => render());

// The details behind the charts of the quote that is shown, or null if they are not there yet. See close-ups.js.
app.closeUp = () => (app.derived.shown === 'answer' ? closeUps(app.derived.answer, shownQuote(app.answer(), app.state.view)) : null);

// ---- Entries

app.problem = (id) => shownProblem(app.state, app.derived, id);

// Every change of an entry goes through here. `touched` is the id of a field that needs no leaving to be judged.
app.edit = (change, touched = null) => {
  const { quotes, plan } = app.state;
  const { removed } = quotes;
  const { undo } = plan;
  change();
  // Both can only be undone until the next change.
  if (quotes.removed === removed) quotes.removed = null;
  if (plan.undo === undo) plan.undo = null;
  app.state.typed = true;
  Object.assign(app.state.view, WITHOUT_TRIES);
  if (touched) app.state.touched.add(touched);
  render();
  noticeFinished(quotes, app.derived.quotes.problems);
  answerSoon();
  announcer.later(announceChange);
};

app.whenReleased = createHold(document, window);

app.touch = (id) => {
  const { touched } = app.state;
  app.whenReleased(() => {
    touched.add(id);
    render();
  });
};

app.remove = (focusId, name, change) => {
  app.edit(change);
  focusOn(focusId);
  announcer.say(`${name} removed.`);
};

// From the answer: goes to the quotes with a new one to fill in.
app.addQuote = () => {
  app.goTo('quotes');
  let quote;
  app.edit(() => { quote = addQuote(app.state.quotes); });
  focusOn(`quote-${quote.id}-price`);
};

app.look = (changes) => {
  Object.assign(app.state.view, changes);
  render();
};

// Shows the answer at another price, or at the quoted one for null. Only what depends on the price is drawn again.
app.tryPrice = (value) => {
  const { state: { view }, derived: { answer } } = app;
  view.price = value === null ? null : { key: answer.key, value };
  fill(byId('top-contents'), SCREENS.answer.top(app));
  drawCharts(byId('top'));
  refreshPrices(app);
  isReportNew(); // it has this price now
};

app.setPlace = (place, zone) => {
  const { meter } = app.state;
  const isMoved = meter.zone !== zone;
  if (isMoved) meter.clock = null;
  Object.assign(meter, { place, zone });
  if (app.state.converter) app.convertAt(isMoved);
  else app.edit(() => fillInTimes(app.state));
};

// A change made on the answer itself. If it leaves something to enter, such as a price, this goes to that step.
function editAnswer(change) {
  change();
  app.state.typed = true;
  Object.assign(app.state.view, WITHOUT_TRIES);
  visit(app.state, 'answer');
  show();
}

// The two buttons about the times in the file. `where` is 'plan' or 'answer', for the screen they are on.
app.useTimes = (where) => {
  if (where === 'answer') {
    editAnswer(() => useFileTimes(app.state));
    if (app.state.screen !== 'answer') announcer.say(REPLACED);
    return;
  }
  app.edit(() => useFileTimes(app.state));
  focusOn('plan-times-undo');
  announcer.say(REPLACED);
};

app.undoTimes = (where) => {
  if (where === 'answer') {
    editAnswer(() => undoFileTimes(app.state.plan));
    return;
  }
  app.edit(() => undoFileTimes(app.state.plan));
  if (!focusOn('plan-use-times')) focusOn('plan-check-title');
  announcer.say('Your times are back.');
};

app.useWholeFile = () => editAnswer(() => Object.assign(app.state.meter, { solar: 'no', period: WHOLE }));
app.useWholePeriod = () => editAnswer(() => { app.state.meter.period = WHOLE; });

// The choice of a period on the answer, which keeps its place and the focus. If there was no answer before it, a step may
// still have to be finished.
app.setPeriod = (period) => {
  app.state.meter.period = period;
  visit(app.state, 'answer');
  if (app.state.screen === 'answer') app.edit(() => {});
  else show();
};

// ---- Files and the example

app.chooseFile = () => byId('file').click();
addFileActions(app, { lane: createLane(createWorker), announce });

// The person's own state is put aside for the example, and comes back after it. These two show nothing yet.
app.openExample = () => {
  if (app.state.reading) app.giveUpFile();
  app.stopReading();
  app.state = exampleState(parseNem12(exampleNem12()), app.state);
};

app.closeExample = () => {
  app.state = app.state.own;
  app.resumeConverter();
};

app.showExample = () => {
  app.openExample();
  show();
};

function listenForFiles() {
  const input = byId('file');
  input.addEventListener('change', () => {
    const list = [...input.files];
    input.value = ''; // so that the same file can be chosen again
    app.takeFiles(list);
  });
  // The whole page takes a dropped file. Otherwise one that misses the box would replace the page.
  const hasFiles = (event) => event.dataTransfer?.types.includes('Files');
  const mark = (on) => document.body.classList.toggle('dropping', on);
  document.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    mark(true);
  });
  document.addEventListener('dragleave', (event) => { if (!event.relatedTarget) mark(false); });
  document.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    mark(false);
    app.takeFiles([...event.dataTransfer.files]);
  });
}

// ---- Starting

window.addEventListener('beforeunload', (event) => {
  const { file, previous, converter, typed } = app.state.own ?? app.state;
  if (file || previous || converter || typed) event.preventDefault();
});
byId('leave-example').addEventListener('click', () => {
  app.closeExample();
  show();
});
byId('skip').addEventListener('click', (event) => {
  event.preventDefault(); // an address with #main would be one more place to go back to
  byId('main').focus();
});
listenForFiles();
history.scrollRestoration = 'manual';
trail.start(app.state);
watchCharts(document.documentElement, window);

// The words of an answer keep their height while prices are tried, but only at the width they were measured at.
let shownWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === shownWidth) return;
  shownWidth = window.innerWidth;
  byId('said')?.style.removeProperty('min-height');
});
render();
