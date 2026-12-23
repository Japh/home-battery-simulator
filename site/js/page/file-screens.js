// What stands in for the first step while a file is being read, or after it was refused. `app` is described in main.js.

import { el, svg } from './dom.js';
import { middleCut } from './format.js';
import { button, section } from './forms.js';
import { heading, screenTitle } from './step-frame.js';

export const readingContents = (app) => el('div', { class: 'page' }, screenTitle('Reading your file', middleCut(app.state.reading.name)),
  el('div', { class: 'buttons' }, button('Cancel', app.keepPrevious, { id: 'cancel-reading' })));

const drawing = (...shapes) => svg('svg', { viewBox: '0 0 80 90', 'aria-hidden': 'true', focusable: 'false' }, shapes);
const path = (d, name = null) => svg('path', { d, class: name });

// How to get a CSV file out of a spreadsheet. The words next to it say the same.
const spreadsheetSteps = () => el('div', { class: 'steps-to-csv', 'aria-hidden': 'true' }, [
  [drawing(svg('rect', { x: '2', y: '2', width: '76', height: '86', rx: '8' }), path('M2 28H78M2 48H78M2 68H78M27 2V88M53 2V88')), 'Open it'],
  [drawing(path('M10 2H56L78 24V88H10Q2 88 2 80V10Q2 2 10 2ZM56 2V24H78'), svg('text', { x: '40', y: '66', 'text-anchor': 'middle' }, 'CSV')), 'Save as CSV'],
  [drawing(svg('rect', { x: '2', y: '2', width: '76', height: '86', rx: '8', class: 'dashed' }), path('M40 68V26M25 40L40 25L55 40', 'up')), 'Choose that file']
].map(([picture, name]) => el('div', null, picture, el('span', null, name))));

export function refusedTop(app) {
  const { refused, previous, typed } = app.state;
  return [
    el('div', { class: 'opening' }, heading('Choose a different file to continue.'),
      el('p', { class: 'lead' }, `${typed || previous ? 'Anything you had already entered is still here. ' : ''}Nothing was uploaded.`)),
    el('section', { class: 'card bad', id: 'refused', 'aria-labelledby': 'refused-title' },
      el('div', { class: 'marked' }, el('div', null, el('h2', { id: 'refused-title' }, refused.title), refused.name && el('p', { class: 'muted' }, middleCut(refused.name)))),
      refused.isSpreadsheet && spreadsheetSteps(),
      refused.text && el('p', null, refused.text),
      el('div', { class: 'buttons' }, button('Choose a different file', app.chooseFile, { kind: 'main', id: 'choose-file' }),
        previous && button(`Keep using ${middleCut(previous.file.name, 40)}`, app.keepPrevious, { kind: 'link', id: 'keep-previous' })))
  ];
}

export const refusedContents = () => el('div', { class: 'page' }, el('div', { class: 'ending unlined' },
  section('ask-for', 'What to ask for', {}, el('p', null,
    'Ask your electricity retailer, or the company that runs your local power network, for your interval meter data. Ask for the last 12 months or more, in the NEM12 format.')),
  section('not-sure', 'Not sure what you have?', {}, el('p', null, 'Try it here. A CSV file with a reading at least every hour can usually be converted.'))));
