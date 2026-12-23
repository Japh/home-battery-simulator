// The warning that the plan's times differ from the file's, in the form ('plan') and in the band ('band').
// `app` is described in main.js.

import { el } from './dom.js';
import { bullets, button } from './forms.js';
import { describeDifference, REPLACED } from './plan-times.js';

// The warning, or the way back after its button was used, or null.
export function timesNote(app, where) {
  const { state: { plan, meter }, derived: { times } } = app;
  const kind = where === 'band' ? 'care' : 'note';
  if (plan.undo) {
    const contents = [`${REPLACED} `, button('Undo', () => app.undoTimes(where), { kind: 'link', id: `${where}-times-undo`, 'aria-label': 'Undo using the times from the file' })];
    return where === 'band' ? el('div', { class: kind }, el('p', null, contents)) : el('p', null, contents);
  }
  const words = describeDifference(times, meter.zone);
  return words && el('div', { class: kind, id: `${where}-times-differ` },
    el('p', null, el('strong', null, words.title), ` ${words.text}`), words.rates && bullets(words.rates), words.texts.map((text) => el('p', null, text)),
    el('div', { class: 'buttons' }, button('Use the times from the file', () => app.useTimes(where), { id: `${where}-use-times` })));
}
