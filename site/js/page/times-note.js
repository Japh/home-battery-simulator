// The warning that the plan's times differ from the file's, on the plan ('plan') and at the top of the answer
// ('answer'). `app` is described in main.js.

import { el } from './dom.js';
import { bullets, button } from './forms.js';
import { describeDifference, REPLACED } from './plan-times.js';

// The warning, or the way back after its button was used, or null.
export function timesNote(app, where) {
  const { state: { plan, meter }, derived: { times } } = app;
  const kind = where === 'answer' ? 'card check-times' : 'note';
  if (plan.undo) {
    return el('div', { class: kind }, el('p', null, `${REPLACED} `,
      button('Undo', () => app.undoTimes(where), { kind: 'link', id: `${where}-times-undo`, 'aria-label': 'Undo using the times from the file' })));
  }
  const words = describeDifference(times, meter.zone);
  return words && el('div', { class: kind, id: `${where}-times-differ` },
    where === 'answer' ? [el('h2', null, words.title), el('p', null, words.text)] : el('p', null, el('strong', null, words.title), ` ${words.text}`),
    words.rates && bullets(words.rates), words.texts.map((text) => el('p', null, text)),
    el('div', { class: 'buttons' }, button('Use the times from the file', () => app.useTimes(where), { id: `${where}-use-times` })));
}
