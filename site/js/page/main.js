// Ties the page together. `app` holds the state, what follows from it and everything a person can do. Each
// action changes the state and calls render(), which makes the page match it at once.

import { exampleNem12 } from '../example.js';
import { parseNem12 } from '../nem12.js';
import { createBackground } from './background.js';
import { bandContents } from './band.js';
import { drawCharts } from './charts.js';
import { downloadName } from './conversion.js';
import { fileDoubt, startAnswers, startAuroraAnswers } from './convert-entry.js';
import { converterContents, deriveConverter, placeChanged } from './converter.js';
import { el, fill, focusOn } from './dom.js';
import { middleCut, plural } from './format.js';
import { button } from './forms.js';
import { createLane, STALE } from './lane.js';
import { describeReadings } from './meter-entry.js';
import { derive, exampleState, keepPrevious, newState, setAside, shownProblem, startReading, takeFile } from './page-state.js';
import { noticeFinished, startJudging } from './quote-entry.js';
import { reportContents } from './report.js';
import { meterForm, meterSummary } from './step-meter.js';
import { planForm, planSummary } from './step-plan.js';
import { quotesForm, quotesSummary } from './step-quotes.js';
import { describeAnswer, rankQuotes } from './verdict-words.js';
import { refusedText } from './words.js';

const ANSWER_DELAY = 400; // ms after the last change
const CONVERT_DELAY = 300;
const ANNOUNCE_DELAY = 1000;
const TITLE = 'Home Battery Simulator';

const byId = (id) => document.getElementById(id);
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const createWorker = createBackground();

const files = createLane(createWorker); // reading and converting
const answers = createLane(createWorker);
let heldTable = null; // id of the table that the worker for files has
let nextId = 1;

const STEPS = [
  { key: 'meter', title: () => 'Your meter data', form: meterForm, summary: meterSummary },
  { key: 'plan', title: () => 'Your electricity plan', form: planForm, summary: planSummary },
  { key: 'quotes', title: ({ quotes }) => (quotes.list.length > 1 ? 'Your battery quotes' : 'Your battery quote'), form: quotesForm, summary: quotesSummary }
];

const app = { state: newState(browserZone()), derived: null, converting: null };

// ---- Showing the state

function stepFoot(key) {
  const { state: { asked, file }, derived: { kind } } = app;
  if (!file) return key === 'quotes' && !asked && button('Show the answer', app.showAnswer, { kind: 'main full', id: 'show-answer' });
  if (asked || kind === 'cannot') return button('Back to the answer', () => app.closeStep(key), { kind: 'main full' });
  return key === 'quotes' && button('Show the answer', app.showAnswer, { kind: 'main full', id: 'show-answer' });
}

function stepContents({ key, title, form, summary }, index) {
  const name = title(app.state);
  const isOpen = app.state.open[key];
  return el('section', { class: 'step', id: `step-${key}`, 'aria-labelledby': `${key}-title` },
    el('div', { class: 'step-head' },
      el('h2', { id: `${key}-title`, tabindex: '-1' }, el('span', { class: 'number' }, String(index + 1)), ' ', name),
      !isOpen && button('Change', () => app.openStep(key), { kind: 'link', 'aria-label': `Change ${name.toLowerCase()}` })),
    el('div', { class: 'summary', hidden: isOpen }, app.derived[key].problems.length > 0 ? el('p', { class: 'muted' }, 'Not finished yet.') : summary(app)),
    el('div', { class: 'form stack', hidden: !isOpen }, form(app), stepFoot(key)));
}

let shownReport = [];

function renderReport() {
  const { state, derived } = app;
  const { hour, stripMonth, ...view } = state.view;
  const now = [derived.kind, derived.answer, derived.meter.exam, state.asked, state.plan.currency, state.quotes.efficiency, state.quotes.wear, JSON.stringify(view)];
  if (now.length === shownReport.length && now.every((value, i) => value === shownReport[i])) return;
  shownReport = now;
  fill(byId('report'), reportContents(app));
  drawCharts(byId('report'));
}

let shownKind = 'start';

function render() {
  const { state } = app;
  const active = document.activeElement;
  const inMain = byId('main').contains(active);
  const before = inMain ? active.getBoundingClientRect().top : 0;
  const band = byId('band');
  const height = band.offsetHeight;

  app.derived = derive(state);
  app.converting = state.converter ? deriveConverter(state) : null;
  const { kind } = app.derived;
  document.title = state.example ? `Example: ${TITLE}` : TITLE;
  byId('example').hidden = !state.example;
  fill(byId('band-state'), bandContents(app));
  // While a new answer is on its way the band keeps its size, so that the page does not jump.
  if (kind !== 'working') band.style.minHeight = '';
  else if (shownKind === 'answer') band.style.minHeight = `${height}px`;
  shownKind = kind;
  byId('to-leaves-out').hidden = kind === 'convert';
  byId('details').hidden = kind === 'convert';
  byId('converter').hidden = kind !== 'convert';
  fill(byId('converter'), state.converter && converterContents(app));
  if (!state.converter) {
    fill(byId('inputs'), STEPS.map(stepContents));
    renderReport();
  }
  drawCharts(band);
  drawCharts(byId('inputs'));

  if (active !== document.body && !active.isConnected) focusOn('headline');
  // The band and the report change height above and around the field someone is typing in.
  else if (inMain) window.scrollBy(0, active.getBoundingClientRect().top - before);
}

// ---- Announcements for screen readers

let announceTimer = null;
let isWaiting = false; // to announce an answer that is not there yet

function announce(text) {
  clearTimeout(announceTimer);
  isWaiting = false;
  byId('status').textContent = '';
  announceTimer = setTimeout(() => { byId('status').textContent = text; }, 50);
}

function announceBand() {
  const { kind } = app.derived;
  isWaiting = kind === 'working';
  if (isWaiting) return;
  announce(kind === 'answer' ? `Answer updated. ${byId('headline').textContent}` : byId('headline').textContent);
}

function announceSoon() {
  if (!app.state.asked && app.derived.kind !== 'cannot') return;
  clearTimeout(announceTimer);
  byId('status').textContent = ''; // it may be about an earlier answer
  announceTimer = setTimeout(announceBand, ANNOUNCE_DELAY);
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
  const { exam: { readings, coverage, zone }, ...rest } = inputs;
  const outcome = await answers.run('calculate', { readings, coverage, zone, ...rest });
  if (outcome === STALE) return;
  // Kept with its key, so it is only shown if the entries are still the same.
  if (outcome.error) app.state.failed = { key, error: outcome.error };
  else app.state.answer = { key, inputs, result: outcome.result };
  render();
  if (isWaiting) announceBand();
}

let worded = null; // { answer, currency, words }

app.answer = () => {
  const { derived: { answer }, state: { plan: { currency } } } = app;
  if (worded?.answer !== answer || worded.currency !== currency) {
    const quotes = rankQuotes(answer.result);
    worded = { answer, currency, quotes, result: answer.result, words: describeAnswer(quotes, answer.result, answer.inputs.plan, currency) };
  }
  return worded;
};

app.showAnswer = () => {
  app.state.asked = true;
  startJudging(app.state.quotes);
  render();
  if (app.derived.problems.length === 0) app.state.open = { meter: false, plan: false, quotes: false };
  render();
  answerSoon(0);
  focusOn('headline');
  isWaiting = app.derived.kind === 'working';
};

// ---- Entries

app.render = render;
app.problem = (id) => shownProblem(app.state, app.derived, id);
app.focus = focusOn;

// Every change of an entry goes through here. `touched` is the id of a field that needs no leaving to be judged.
app.edit = (change, touched = null) => {
  const { quotes } = app.state;
  const { removed } = quotes;
  change();
  if (quotes.removed === removed) quotes.removed = null; // it can only be undone until the next change
  app.state.typed = true;
  app.state.view.hour = null;
  if (touched) app.state.touched.add(touched);
  render();
  noticeFinished(quotes, app.derived.quotes.problems);
  answerSoon();
  announceSoon();
};

app.touch = (id) => {
  app.state.touched.add(id);
  render();
};

app.remove = (focusId, name, change) => {
  app.edit(change);
  focusOn(focusId);
  announce(`${name} removed.`);
};

app.look = (changes) => {
  Object.assign(app.state.view, changes);
  render();
};

app.setPlace = (place, zone) => {
  const { meter } = app.state;
  const isMoved = meter.zone !== zone;
  if (isMoved) meter.clock = null;
  Object.assign(meter, { place, zone });
  if (app.state.converter) app.convertEdit(() => { if (isMoved) placeChanged(app.state); });
  else app.edit(() => {});
};

app.openStep = (key) => {
  app.state.open[key] = true;
  render();
  byId(`step-${key}`).querySelector('.form :is(input, select, button)')?.focus();
};

app.closeStep = (key) => {
  startJudging(app.state.quotes);
  const [first] = app.derived.kind === 'cannot' ? [] : app.derived.problems;
  if (first) {
    app.goTo(STEPS.find((step) => app.derived[step.key].problems.length > 0).key, first.id);
    return;
  }
  app.state.open[key] = false;
  render();
  focusOn('headline');
};

app.goTo = (key, id) => {
  if (key === 'quotes') startJudging(app.state.quotes);
  app.state.open[key] = true;
  render();
  focusOn(id);
};

// ---- Files

app.chooseFile = () => byId('file').click();

async function readFile(file) {
  const { name } = file;
  startReading(app.state, name, browserZone());
  const { state } = app;
  const { reading } = state;
  files.stop();
  heldTable = null;
  render();
  const slow = setTimeout(() => announce(`Reading ${middleCut(name)}.`), 300);
  const id = nextId++;
  const outcome = await files.run('read', { id, file, zone: state.meter.zone });
  clearTimeout(slow);
  if (outcome === STALE || app.state !== state || state.reading !== reading) return;
  if (outcome.error) refuse(refusedText(outcome.error, name));
  else if (outcome.result.kind === 'nem12') useFile({ id, name, data: outcome.result.data, converted: null });
  else {
    heldTable = id;
    openConverter({ id, name, ...outcome.result });
  }
}

function refuse(words) {
  Object.assign(app.state, { reading: null, refused: words });
  app.state.open.meter = true;
  render();
  focusOn('refused');
}

function useFile(file) {
  const { state } = app;
  takeFile(state, file);
  render();
  const { kind, meter } = app.derived;
  const questions = meter.problems.length;
  const read = `${middleCut(file.name)} read.`;
  if (kind === 'cannot') {
    state.open = { meter: false, plan: false, quotes: false };
    render();
    focusOn('headline');
    return;
  }
  state.open.meter = questions > 0 || !state.asked;
  render();
  focusOn(questions > 0 ? meter.problems[0].id : 'meter-title');
  announce(questions > 0 ? `${read} ${plural(questions, 'question')} to answer.` : `${read} ${describeReadings(meter.exam)}.`);
  answerSoon(0);
}

function takeFiles(list) {
  if (list.length === 1) readFile(list[0]);
  else if (list.length > 1) {
    startReading(app.state, '', browserZone());
    refuse({ title: 'Choose one file at a time.', text: '' });
  }
}

app.cancelReading = () => {
  files.stop();
  heldTable = null;
  if (app.state.previous) app.keepPrevious();
  else {
    app.state.reading = null;
    render();
    focusOn('headline');
  }
};

app.useWholeFile = () => {
  app.edit(() => { app.state.meter.solar = 'no'; });
  focusOn('headline');
};

app.keepPrevious = () => {
  keepPrevious(app.state);
  render();
  answerSoon(0);
  focusOn('headline');
};

// ---- The converter

let convertTimer = null;

function openConverter({ id, name, table, aurora, suggestion }) {
  const { state } = app;
  if (aurora) Object.assign(state.meter, { place: 'tas', zone: 'Australia/Hobart' });
  state.reading = null;
  const started = aurora ? startAuroraAnswers(table) : startAnswers(table, state.meter.zone, suggestion);
  state.converter = {
    id, name, table, aurora, answers: started, doubt: aurora ? null : fileDoubt(table, started), dates: null, datesUnsure: false, datesMatter: false, datesSample: null, midnight: null, asked: false, touched: new Set(), view: 0, result: null, downloaded: false, next: null
  };
  render();
  convertSoon(0);
  focusOn('convert-title');
}

app.reopenConverter = () => {
  const { state } = app;
  const { converted } = state.file;
  setAside(state);
  state.converter = { ...converted, answers: { ...converted.answers, roles: new Map(converted.answers.roles) }, asked: false, next: null };
  render();
  convertSoon(0);
  focusOn('convert-title');
};

app.convertEdit = (change) => {
  app.state.converter.next = null;
  change();
  render();
  convertSoon();
};

function convertSoon(delay = CONVERT_DELAY) {
  clearTimeout(convertTimer);
  convertTimer = setTimeout(convertNow, delay);
}

async function convertNow() {
  clearTimeout(convertTimer);
  const { state: { converter }, converting } = app;
  if (!converter || !converting.mapping || converting.value || converting.error) return;
  const { mapping, key, aurora } = converting;
  const outcome = await files.run('convert', { id: converter.id, table: heldTable === converter.id ? null : converter.table, mapping, aurora, dates: converter.dates });
  if (outcome === STALE || app.state.converter !== converter) return;
  heldTable = outcome.error && !outcome.error.code ? null : converter.id;
  converter.result = { key, value: outcome.result ?? null, error: outcome.error ?? null };
  if (outcome.result) {
    converter.midnight = outcome.result.summary.midnight;
    if (aurora) {
      const { datesUnsure, datesSample, datesMoved } = outcome.result;
      Object.assign(converter, { datesUnsure, datesSample, datesMatter: datesMoved || (datesUnsure && converter.dates !== 'written') });
    }
  }
  render();
  converter.next?.();
}

// Goes on with a finished conversion, or shows what is in the way. If it is still running, goes on after it.
function withConversion(action) {
  const { converter } = app.state;
  converter.asked = true;
  converter.next = null;
  render();
  const { problems, value } = app.converting;
  if (problems.length > 0) {
    focusOn('convert-problems');
  } else if (value) {
    action(converter, value);
  } else {
    converter.next = () => withConversion(action);
    convertNow();
  }
}

app.useConversion = () => withConversion((converter, value) => {
  const { id, name } = converter;
  // Its own id, as the same file may be converted again in another way.
  useFile({ id: `${id}-${nextId++}`, name, data: value.data, converted: {
    ...converter, separateRows: value.summary.rows.leftOut.separate, warnings: value.issues.filter(({ code }) => code === 'extra-cells')
  } });
});

app.downloadConversion = () => withConversion((converter, { nem12 }) => {
  const name = downloadName(converter.name);
  const url = URL.createObjectURL(new Blob([nem12], { type: 'text/csv' }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  converter.downloaded = true;
  render();
  announce(`Downloaded ${name}.`);
});

// ---- Example data

app.showExample = () => {
  files.stop();
  heldTable = null;
  app.state = exampleState(parseNem12(exampleNem12()));
  render();
  answerSoon(0);
  focusOn('headline');
  isWaiting = true;
};

function leaveExample() {
  clearTimeout(answerTimer);
  app.state = newState(browserZone());
  render();
  focusOn('headline');
}

// ---- Starting

function listenForFiles() {
  const input = byId('file');
  input.addEventListener('change', () => {
    const list = [...input.files];
    input.value = ''; // so that the same file can be chosen again
    takeFiles(list);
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
    takeFiles([...event.dataTransfer.files]);
  });
}

window.addEventListener('beforeunload', (event) => {
  const { example, file, converter, typed } = app.state;
  if (!example && (file || converter || typed)) event.preventDefault();
});
byId('leave-example').addEventListener('click', leaveExample);
listenForFiles();
render();
