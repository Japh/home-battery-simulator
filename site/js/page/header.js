// The bar at the top of every screen. `app` is described in main.js.

import { el, jumpTo } from './dom.js';
import { button } from './forms.js';
import { meterInShort } from './meter-entry.js';
import { STEPS } from './page-state.js';
import { planInShort } from './plan-entry.js';
import { MOST_QUOTES, quotesInShort } from './quote-entry.js';

const NAMES = { meter: ['1. Meter data', 'Meter'], plan: ['2. Plan', 'Plan'], quotes: ['3. Quote', 'Quote'] };

const IN_SHORT = {
  meter: ({ state, derived }) => meterInShort(state.file.name, derived.meter.exam),
  plan: ({ state }) => planInShort(state.plan),
  quotes: ({ state }) => quotesInShort(state.quotes, state.plan.currency)
};

// Before the answer the buttons say how far each step is. On the answer they sum up what it is based on.
function stepButton(app, step) {
  const { state: { screen }, derived } = app;
  const isDone = derived[step].problems.length === 0;
  const [full, short] = NAMES[step];
  const open = () => app.goTo(step);
  if (screen === 'answer') {
    return el('button', { type: 'button', id: `to-${step}`, class: `pill about${isDone ? '' : ' unfinished'}`, click: open },
      el('span', { class: 'hidden-visually' }, 'Change '), el('strong', null, short), ' ', el('span', null, isDone ? IN_SHORT[step](app) : 'not finished'));
  }
  return el('button', { type: 'button', id: `to-${step}`, class: `pill${isDone ? '' : ' unfinished'}`, 'aria-current': screen === step ? 'step' : null, click: open },
    full, el('span', { class: 'hidden-visually' }, isDone ? ', finished' : ', not finished'));
}

export function barContents(app) {
  const { state: { typed, screen, quotes: { list } }, derived: { shown } } = app;
  const isUntouched = shown === 'start' && !typed;
  return [
    el('p', { class: 'site' }, 'Home Battery Simulator'),
    isUntouched ? el('a', { href: '#leaves-out', click: (event) => { event.preventDefault(); jumpTo('leaves-out-title'); } }, 'What this leaves out')
      : el('nav', { 'aria-label': screen === 'answer' ? 'Your details' : 'Steps' }, STEPS.map((step) => stepButton(app, step)),
        shown === 'answer' && list.length > 1 && list.length < MOST_QUOTES && button('Add another quote', app.addQuote, { id: 'add-quote' }))
  ];
}
