// The coloured part at the top of the answer, and of the screens in place of it. `app` is described in main.js.

import { drawRuler, drawRulerAxis, drawRulerRow } from './charts.js';
import { el, unbroken } from './dom.js';
import { dateRange } from './format.js';
import { button } from './forms.js';
import { periodLabels } from './meter-entry.js';
import { cannotRemedy } from './report-data.js';
import { heading } from './step-frame.js';
import { timesNote } from './times-note.js';
import { describeRuler, NOT_ADVICE } from './verdict-words.js';
import { calculationErrorText, cannotSayText } from './words.js';

const lead = (text) => el('p', { class: 'lead' }, unbroken(text));

function ruler(found) {
  const { rows, years, key } = found;
  if (rows.length === 1) return el('div', { class: 'chart ruler', role: 'img', 'aria-label': rows[0].label, draw: (node, width) => drawRuler(node, width, found) });
  return el('div', { class: 'rulers' },
    rows.map((row) => el('div', { class: 'ruler-row' },
      el('p', { class: 'ruler-name' }, row.name), el('p', { class: 'ruler-text' }, el('span', null, `${row.paid}.`), ' ', el('span', null, `${row.ends}.`)),
      el('div', { class: 'chart ruler', role: 'img', 'aria-label': row.label, draw: (node, width) => drawRulerRow(node, width, row, years) }))),
    el('div', { class: 'chart ruler', 'aria-hidden': 'true', draw: (node, width) => drawRulerAxis(node, width, found) }),
    el('p', { class: 'key', 'aria-hidden': 'true' }, key.map(([name, text]) => el('span', null, el('i', { class: `swatch ${name}` }), text))));
}

export function answerTop(app) {
  const { words, quotes } = app.answer();
  const found = describeRuler(quotes);
  const { label, price, text } = words.breakEven;
  return [
    el('div', { class: 'opening' }, heading(words.headline), lead(words.lead),
      words.care.length > 0 && el('p', { class: 'care' }, el('strong', null, 'Treat this with care.'), ` ${words.care.join(' ')}`)),
    el('div', { class: 'beside' }, timesNote(app, 'answer'),
      el('div', { class: 'card' }, found && ruler(found),
        el('div', { class: 'break-even' }, el('p', null, unbroken(label)), price && el('p', { class: 'price' }, price), el('p', null, text)),
        el('p', { class: 'small muted' }, NOT_ADVICE)))
  ];
}

export function cannotTop(app) {
  const { cannot, meter: { exam } } = app.derived;
  const period = exam.exportMissing ? '' : dateRange(...periodLabels(exam));
  const { texts, wholeFile, channel } = cannotRemedy(app.derived.meter);
  return el('div', { class: 'opening' },
    heading('There is not enough data to give you an answer.'), cannot.map((reason) => lead(cannotSayText(reason, period))), texts.map((text) => el('p', null, unbroken(text))),
    el('div', { class: 'buttons' },
      wholeFile && button('Use the whole file', app.useWholeFile, { kind: 'main', id: 'use-whole-file' }),
      channel && button('Check the meters', () => app.goTo('meter', channel), { kind: 'main', id: 'check-meters' }),
      button('Replace file', app.chooseFile, { kind: wholeFile || channel ? '' : 'main', id: 'choose-file' })));
}

export const workingTop = () => el('div', { class: 'opening' }, heading('Working out your answer.'));

export const failedTop = (app) => el('div', { class: 'opening' }, heading('Something went wrong working out your answer.'), lead(calculationErrorText(app.state.failed.error)));
