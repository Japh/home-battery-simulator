// Everything the page knows, and what follows from it. Nothing here touches the page itself.
//
// An answer is kept with a key made from every entry behind it. It is shown only while that key matches the
// entries on the page, so an answer to earlier entries can never look current.

import { checkMeterEntry, newChoices } from './meter-entry.js';
import { hasDaylightSaving, startPlace } from './places.js';
import { checkPlanEntry, newPlan } from './plan-entry.js';
import { compareWithFile, timesInFile } from './plan-times.js';
import { checkQuoteEntry, newQuoteOf, newQuotes } from './quote-entry.js';

// The steps in order. The screen after them is 'answer'.
export const STEPS = ['meter', 'plan', 'quotes'];

export function newState(browserZone) {
  return {
    screen: 'meter', // or 'plan', 'quotes' or 'answer'
    example: false,
    own: null, // in the example: the person's own state, to go back to
    file: null, // { id, name, data, converted }: converted is null or the closed converter
    previous: null, // { file, meter } to go back to while a new file is read or refused
    from: 'meter', // the screen a new file was chosen on
    reading: null, // { name } of the file being read
    refused: null, // { title, text } of a file that could not be used
    converter: null, // while it is open: { id, name, table, aurora, answers, ... }
    meter: { ...startPlace(browserZone), ...newChoices() },
    plan: newPlan(),
    quotes: newQuotes(),
    typed: false, // has anything been entered?
    touched: new Set(), // ids of fields that were changed and left
    tried: new Set(), // steps whose main button was used while something was wrong
    asked: false, // has "Show the answer" been used?
    answer: null, // { key, inputs, result }
    failed: null, // { key, error }
    view: newView()
  };
}

// What the person is looking at in the answer, and on the plan the month shown, the rate to paint with, the hour with the
// focus and what was in the way of painting.
// `price` is one being tried, as { key, value }. `year` and `weeks` are what the two charts of the whole file show, described in
// year-section.js and weeks-section.js. The key of each says what it belongs to. `season` is 'year' or an id of seasons.js, and gives way to `month`.
const newView = () => ({
  quoteId: null, price: null, year: null, weeks: null, season: 'year', month: null, days: null, hour: null,
  stripMonth: null, brush: null, cell: null, stuck: null
});

const EXAMPLE_FILE = { id: 'example', name: 'Example home', converted: null };

// An invented plan and quote to go with the invented readings in example.js. Everything in the example is apart from
// the person's own state, so no invented value reaches a real answer and nothing they entered is lost.
export function exampleState(data, own) {
  const state = newState('Australia/Brisbane');
  Object.assign(state, { example: true, own, asked: true, screen: 'answer' });
  state.file = { ...EXAMPLE_FILE, data };
  Object.assign(state.plan, { type: 'times', other: '27', clock: 'local', feedIn: '5', supply: '110' });
  const [peak] = state.plan.groups;
  peak.rate = '44';
  Object.assign(peak.times[0], { from: '15:00', to: '21:00' });
  Object.assign(state.quotes.list[0], { name: 'Example battery', price: '6100', capacity: '9.6', power: '4', warranty: '10' });
  return state;
}

// Takes a new file in place of the old one, which is kept in case the new one cannot be used.
export function startReading(state, name) {
  const isAgain = state.screen === 'meter' && (state.reading || state.refused || state.converter);
  if (!isAgain) state.from = state.screen;
  if (state.file) setAside(state);
  state.tried.delete('meter');
  Object.assign(state, { screen: 'meter', reading: { name }, refused: null, converter: null });
}

// Puts the current file away, to be able to go back to it.
export function setAside(state) {
  const { place, zone } = state.meter;
  state.plan.undo = null; // it was about this file
  Object.assign(state, { previous: { file: state.file, meter: state.meter }, file: null, meter: { ...newChoices(), place, zone } });
}

export function takeFile(state, file) {
  const { place, zone } = state.meter;
  Object.assign(state, { file, previous: null, reading: null, refused: null, converter: null });
  state.meter = { ...newChoices(), place, zone };
  state.tried.delete('meter');
  // Those of the person stay to be brought back.
  state.plan.kept = state.plan.kept.filter(({ timesFrom }) => timesFrom !== 'file');
}

export function keepPrevious(state) {
  const { file, meter } = state.previous;
  Object.assign(state, { file, meter, previous: null, reading: null, refused: null, converter: null });
}

// How far the question is, whatever screen is open.
function kindOf(state, { problems, cannot, answer, key }) {
  if (state.converter) return 'convert';
  if (state.reading) return 'reading';
  if (state.refused) return 'refused';
  if (cannot) return 'cannot';
  if (problems.length > 0) return 'fix';
  if (!state.asked) return 'ready';
  if (answer) return 'answer';
  return state.failed?.key === key ? 'failed' : 'working';
}

// What to show, a name in screens.js. A file that is not in use yet takes the place of the first step.
function shownOf({ screen, file }, kind) {
  if (screen === 'answer') return kind;
  if (screen !== 'meter') return screen;
  if (['convert', 'reading', 'refused'].includes(kind)) return kind;
  return file ? 'meter' : 'start';
}

// Everything that follows from the entries. `inputs` is what an answer needs, or null if there cannot be one.
export function derive(state, year = new Date().getFullYear()) {
  const meter = checkMeterEntry(state.file, state.meter);
  if (state.refused) meter.problems = [{ id: 'choose-file', text: 'Choose a different file.', link: 'Choose a different file' }];
  const clocksMove = hasDaylightSaving(state.meter.zone, year);
  const plan = checkPlanEntry(state.plan, { sendsPower: meter.sendsPower, clocksMove });
  const suggested = timesInFile(state, year);
  const times = { clocksMove, suggested, difference: compareWithFile(plan.plan, suggested, year) };
  const quotes = checkQuoteEntry(state.quotes, state.plan.currency);
  const problems = [...meter.problems, ...plan.problems, ...quotes.problems];
  const cannot = meter.used?.cannot ?? null;

  let inputs = null;
  let key = null;
  if (problems.length === 0 && !cannot) {
    inputs = { exam: meter.used, plan: plan.plan, quotes: quotes.quotes, efficiency: quotes.efficiency, ownUse: quotes.ownUse, reserve: quotes.reserve, wear: quotes.wear };
    key = JSON.stringify([state.file.id, meter.used.key, inputs.plan, inputs.quotes, inputs.efficiency, inputs.ownUse, inputs.reserve, inputs.wear]);
  }
  const answer = key !== null && state.answer?.key === key ? state.answer : null;
  const derived = { meter, plan, times, quotes, problems, cannot, inputs, key, answer };
  const kind = kindOf(state, derived);
  return { ...derived, kind, shown: shownOf(state, kind) };
}

// Problems are shown for fields that were changed and left. Once someone tried to go on from a step they are shown in
// all of it, except in a quote that was only just added.
export function shownProblem(state, derived, id) {
  const step = STEPS.find((one) => derived[one].problems.some((problem) => problem.id === id));
  if (!step || !(state.touched.has(id) || (state.tried.has(step) && !newQuoteOf(state.quotes, id)))) return null;
  return derived[step].problems.find((problem) => problem.id === id).text;
}
