// The band at the top, which always holds the state of the question. `app` is described in main.js.

import { drawRuler, drawRulerAxis, drawRulerRow } from './charts.js';
import { el, unbroken } from './dom.js';
import { capitalise, dateRange, groupDigits, list, middleCut, numberWord } from './format.js';
import { button } from './forms.js';
import { periodLabels } from './meter-entry.js';
import { quoteName } from './quote-entry.js';
import { cannotRemedy } from './report-data.js';
import { describeRuler, NOT_ADVICE } from './verdict-words.js';
import { calculationErrorText, cannotSayText } from './words.js';

const START = {
  meter: ['Your meter data', 'Choose a file to start'],
  plan: ['Your electricity plan', 'Rates from your bill'],
  quotes: ['Your battery quote', 'Price, size and warranty']
};

const problemsOf = ({ derived }, step) => derived[step].problems;

function stepList(app) {
  const { state: { asked, file, refused }, derived: { kind } } = app;
  return el('ol', { class: 'steps' }, Object.entries(START).map(([step, [name, start]]) => {
    const [first] = problemsOf(app, step);
    const isNamed = kind !== 'start' && first && (asked || (step === 'meter' && (file || refused)));
    const status = !first ? 'Done' : isNamed ? el('a', { href: `#${first.id}`, click: (event) => { event.preventDefault(); app.goTo(step, first.id); } }, first.link) : start;
    return el('li', { class: !first ? 'done' : isNamed ? 'fix' : null }, el('strong', null, name), el('span', null, status));
  }));
}

// Always one element, so that focus stays on it while the words change.
const headline = (text) => el('h2', { id: 'headline', tabindex: '-1' }, unbroken(text));
const lead = (...parts) => el('p', { class: 'lead' }, ...parts);

function ruler(app, quotes) {
  const found = describeRuler(quotes);
  if (!found) return null;
  const { rows, years } = found;
  if (rows.length === 1) return el('div', { class: 'chart ruler', role: 'img', 'aria-label': rows[0].label, draw: (node, width) => drawRuler(node, width, found) });
  return el('div', { class: 'rulers' },
    rows.map((row) => el('div', { class: 'ruler-row' },
      el('p', { class: 'ruler-name' }, row.name), el('p', { class: 'ruler-text' }, el('span', null, `${row.paid}.`), ' ', el('span', null, `${row.ends}.`)),
      el('div', { class: 'chart ruler', role: 'img', 'aria-label': row.label, draw: (node, width) => drawRulerRow(node, width, row, years) }))),
    el('div', { class: 'chart ruler', 'aria-hidden': 'true', draw: (node, width) => drawRulerAxis(node, width, years) }),
    el('p', { class: 'key', 'aria-hidden': 'true' }, [['paid', 'Paying off the price'], ['ahead', 'Ahead'], ['still-paying', 'Still paying after the warranty'], ['post', 'Warranty ends']]
      .map(([name, text]) => el('span', null, el('i', { class: `swatch ${name}` }), text))));
}

function answer(app) {
  const { words, quotes } = app.answer();
  return [
    headline(words.headline), lead(words.lead),
    words.care.length > 0 && el('p', { class: 'care' }, el('strong', null, 'Treat this with care.'), ` ${words.care.join(' ')}`),
    ruler(app, quotes),
    el('div', { class: 'figures' },
      el('div', { class: 'break-even' }, el('p', null, words.breakEven.label), words.breakEven.price && el('p', { class: 'price' }, words.breakEven.price), el('p', null, words.breakEven.text)),
      el('dl', null, words.figures.map(([name, value]) => el('div', null, el('dt', null, unbroken(name)), el('dd', null, value))))),
    el('p', { class: 'fine' }, NOT_ADVICE)
  ];
}

function cannotSay(app) {
  const { cannot, meter: { exam } } = app.derived;
  const period = exam.exportMissing ? '' : dateRange(...periodLabels(exam));
  const { texts, wholeFile, channel } = cannotRemedy(app.derived.meter);
  return [
    headline('There is not enough data to give you an answer.'), cannot.map((reason) => lead(cannotSayText(reason, period))),
    texts.map((text) => lead(text)),
    el('div', { class: 'buttons' },
      wholeFile && button('Use the whole file', app.useWholeFile, { kind: 'main', id: 'band-whole-file' }),
      channel && button('Check the meters', () => app.goTo('meter', channel), { kind: 'main', id: 'band-channels' }),
      button('Replace file', app.chooseFile, { kind: wholeFile || channel ? '' : 'main', id: 'band-replace' }))
  ];
}

const CONTENTS = {
  start: (app) => [
    headline('Does this battery make financial sense for you?'), lead('See what a battery would have saved you, using your own meter data.'), stepList(app),
    el('div', { class: 'buttons' }, button('Choose meter file', app.chooseFile, { kind: 'main', id: 'band-choose' }), button('Try with example data', app.showExample, { id: 'band-example' })),
    el('p', { class: 'fine' }, 'Your meter file is processed in your browser. It is not uploaded.')
  ],
  part(app) {
    const left = Object.keys(START).filter((step) => problemsOf(app, step).length > 0).length;
    return [headline(left === 1 ? 'One thing left before your answer.' : `${capitalise(numberWord(left))} things left before your answer.`), stepList(app)];
  },
  ready: (app) => [headline('Ready to work out your answer.'), el('div', { class: 'buttons' }, button('Show the answer', app.showAnswer, { kind: 'main', id: 'band-show' }))],
  reading: (app) => [headline('Reading your file.'), lead(middleCut(app.state.reading.name)), el('div', { class: 'buttons' }, button('Cancel', app.cancelReading, { id: 'band-cancel' }))],
  convert: (app) => [
    headline(app.state.converter.aurora ? 'Check your file to continue.' : 'Convert your file to continue.'),
    lead(app.state.converter.aurora ? 'This is an Aurora Energy file, so the questions are answered for you. Check the result, then continue.'
      : 'The simulator reads NEM12, the standard format for Australian meter data. This file is something else. Answer the questions below and it will be converted here in your browser.')
  ],
  fix(app) {
    const count = app.derived.problems.length;
    return [headline(count === 1 ? 'Fix one entry to see the answer.' : `Fix ${groupDigits(count)} entries to see the answer.`), stepList(app)];
  },
  finish(app) {
    const { quotes } = app.state;
    const names = quotes.list.flatMap((quote, index) => (quote.isNew && problemsOf(app, 'quotes').some(({ id }) => id.startsWith(`quote-${quote.id}-`)) ? [quoteName(quote, index)] : []));
    return [headline(`Finish ${list(names)} to update the answer.`)];
  },
  refused: (app) => [headline(app.state.refused.title), lead(app.state.asked ? 'Choose a different file to see the answer.' : 'Choose a different file.'), stepList(app)],
  working: () => [headline('Working out your answer.')],
  failed: (app) => [headline('Something went wrong working out your answer.'), lead(calculationErrorText(app.state.failed.error))],
  answer, cannot: cannotSay
};

export const bandContents = (app) => CONTENTS[app.derived.kind](app);
