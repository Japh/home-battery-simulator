// What stands in for the first step while a file is being read, or after it was refused. `app` is described in main.js.

import { el } from './dom.js';
import { middleCut } from './format.js';
import { button, section } from './forms.js';
import { heading, screenTitle } from './step-frame.js';

export const readingContents = (app) => el('div', { class: 'page' }, screenTitle('Reading your file', middleCut(app.state.reading.name)),
  el('div', { class: 'buttons' }, button('Cancel', app.keepPrevious, { id: 'cancel-reading' })));

export function refusedTop(app) {
  const { refused, previous, typed } = app.state;
  return [
    el('div', { class: 'opening' }, heading('Choose a different file to continue.'),
      el('p', { class: 'lead' }, `${typed || previous ? 'Anything you had already entered is still here. ' : ''}Nothing was uploaded.`)),
    el('section', { class: 'card bad', id: 'refused', 'aria-labelledby': 'refused-title' },
      el('div', { class: 'marked' }, el('div', null, el('h2', { id: 'refused-title' }, refused.title), refused.name && el('p', { class: 'muted' }, middleCut(refused.name)))),
      refused.text && el('p', null, refused.text),
      el('div', { class: 'buttons' }, button('Choose a different file', app.chooseFile, { kind: 'main', id: 'choose-file' }),
        previous && button(`Keep using ${middleCut(previous.file.name, 40)}`, app.keepPrevious, { kind: 'link', id: 'keep-previous' })))
  ];
}

export const refusedContents = () => el('div', { class: 'page' }, el('div', { class: 'ending' },
  section('ask-for', 'What to ask for', {}, el('p', null,
    'Ask your electricity retailer, or the company that runs your local power network, for your interval meter data. Ask for the last 12 months or more, in the NEM12 format.')),
  section('not-sure', 'Not sure what you have?', {}, el('p', null, 'Try it here. A CSV file with a reading at least every hour can usually be converted.'))));
