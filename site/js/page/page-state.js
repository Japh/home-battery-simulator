// Everything the page knows, and what follows from it. Nothing here touches the page itself.
//
// An answer is kept with a key made from every entry behind it. It is shown only while that key matches the
// entries on the page, so an answer to earlier entries can never look current.

import { checkMeterEntry, newChoices } from './meter-entry.js';
import { hasDaylightSaving, startPlace } from './places.js';
import { checkPlanEntry, newPlan } from './plan-entry.js';
import { compareWithFile, timesInFile } from './plan-times.js';
import { checkQuoteEntry, newQuoteOf, newQuotes } from './quote-entry.js';

export function newState(browserZone) {
  return {
    example: false,
    file: null, // { id, name, data, converted }: converted is null or the closed converter
    previous: null, // { file, meter } to go back to while a new file is read or refused
    reading: null, // { name } of the file being read
    refused: null, // { title, text } of a file that could not be used
    converter: null, // while it is open: { id, name, table, aurora, answers, ... }
    meter: { ...startPlace(browserZone), ...newChoices() },
    plan: newPlan(),
    quotes: newQuotes(),
    typed: false, // has anything been entered?
    touched: new Set(), // ids of fields that were changed and left
    asked: false, // has "Show the answer" been used?
    open: { meter: true, plan: true, quotes: true },
    answer: null, // { key, inputs, result }
    failed: null, // { key, error }
    view: newView()
  };
}

// What the person is looking at in the report.
const newView = () => ({ quoteId: null, monthly: 'bills', month: null, days: null, flow: 'import', hour: null, stripMonth: null });

const EXAMPLE_FILE = { id: 'example', name: 'Example home', converted: null };

// An invented plan and quote to go with the invented readings in example.js.
export function exampleState(data) {
  const state = newState('Australia/Brisbane');
  state.example = true;
  state.asked = true;
  state.file = { ...EXAMPLE_FILE, data };
  Object.assign(state.plan, { type: 'times', other: '27', clock: 'local', feedIn: '5', supply: '110' });
  const [peak] = state.plan.groups;
  peak.rate = '44';
  Object.assign(peak.times[0], { from: '15:00', to: '21:00' });
  Object.assign(state.quotes.list[0], { name: 'Example battery', price: '6100', capacity: '9.6', power: '4', warranty: '10' });
  state.open = { meter: false, plan: false, quotes: false };
  return state;
}

// Takes a new file in place of the old one, which is kept in case the new one cannot be used.
// Leaving the example clears everything, so no invented value reaches a real answer.
export function startReading(state, name, browserZone) {
  if (state.example) Object.assign(state, newState(browserZone));
  if (state.file) setAside(state);
  Object.assign(state, { reading: { name }, refused: null, converter: null });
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
  if (!state.asked) state.open = { meter: true, plan: true, quotes: true };
}

export function keepPrevious(state) {
  const { file, meter } = state.previous;
  Object.assign(state, { file, meter, previous: null, reading: null, refused: null, converter: null });
}

// What the band shows, one thing at a time.
function kindOf(state, { problems, cannot, answer, key }) {
  if (state.converter) return 'convert';
  if (state.reading) return 'reading';
  if (state.refused) return 'refused';
  if (cannot) return 'cannot';
  if (!state.asked) {
    if (!state.file && !state.typed) return 'start';
    return problems.length > 0 ? 'part' : 'ready';
  }
  if (problems.length > 0) return problems.every(({ id }) => newQuoteOf(state.quotes, id)) ? 'finish' : 'fix';
  if (answer) return 'answer';
  return state.failed?.key === key ? 'failed' : 'working';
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
  const cannot = meter.exam?.cannot ?? null;

  let inputs = null;
  let key = null;
  if (problems.length === 0 && !cannot) {
    inputs = { exam: meter.exam, plan: plan.plan, quotes: quotes.quotes, efficiency: quotes.efficiency, wear: quotes.wear };
    key = JSON.stringify([state.file.id, meter.exam.key, inputs.plan, inputs.quotes, inputs.efficiency, inputs.wear]);
  }
  const answer = key !== null && state.answer?.key === key ? state.answer : null;
  const derived = { meter, plan, times, quotes, problems, cannot, inputs, key, answer };
  return { ...derived, kind: kindOf(state, derived) };
}

// Problems are shown for fields that were changed and left, and once an answer was asked for in every field but
// those of a quote that was only just added.
export function shownProblem(state, { problems }, id) {
  return (state.asked && !newQuoteOf(state.quotes, id)) || state.touched.has(id) ? problems.find((problem) => problem.id === id)?.text ?? null : null;
}
