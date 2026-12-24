// What an answer is based on, for a printed page. On the screen the buttons at the top say it. `app` is described in main.js.

import { el } from './dom.js';
import { middleCut } from './format.js';
import { facts, section } from './forms.js';
import { describeReadings, missingText } from './meter-entry.js';
import { summarisePlan } from './plan-entry.js';
import { isNamed, summariseQuotes } from './quote-entry.js';

function meterRows({ state: { file }, derived: { meter: { used: exam, separate } } }) {
  const leftOut = separate || (file.converted?.separateRows > 0 ? 1 : 0);
  return [
    ['File', middleCut(file.name)], exam.readings && ['Period', describeReadings(exam).split(', every')[0]], exam.quality && ['Missing', missingText(exam)],
    leftOut > 0 && ['Left out', leftOut === 1 ? '1 circuit' : `${leftOut} circuits`]
  ].filter(Boolean);
}

export function printedDetails(app) {
  const { state: { plan, quotes }, derived } = app;
  const { meter: { sendsPower }, times: { clocksMove } } = derived;
  // Without an answer these may still have to be entered.
  const orUnfinished = (step, rows) => (derived[step].problems.length === 0 ? facts(rows()) : el('p', null, 'Not finished.'));
  return section('details', 'What this is based on', { kind: 'print-only' },
    el('h3', null, 'Meter data'), facts(meterRows(app)),
    el('h3', null, 'Electricity plan'), orUnfinished('plan', () => summarisePlan(plan, { sendsPower, clocksMove })),
    el('h3', null, quotes.list.length > 1 ? 'Battery quotes' : 'Battery quote'), orUnfinished('quotes', () => summariseQuotes(quotes, plan.currency, { named: isNamed(quotes.list[0].name) })));
}
