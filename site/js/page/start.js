// The first thing anyone sees. `app` is described in main.js.

import { el } from './dom.js';
import { button, disclosure, section } from './forms.js';
import { leavesOutList } from './leaves-out.js';
import { batteryPicture, meterPicture, planPicture } from './start-pictures.js';
import { heading } from './step-frame.js';

export function startTop(app) {
  const missing = app.problem('choose-file');
  return [
    el('div', { class: 'opening' }, heading('Would a battery pay for itself at your place?'),
      el('p', { class: 'lead' }, 'Replay the past year with your quoted battery in place, using your own meter data.')),
    el('div', { class: 'drop' },
      el('h2', null, el('span', { class: 'drop-rest' }, 'Drop your meter file here'), el('span', { class: 'drop-over' }, 'Drop to read this file')),
      el('p', null, 'NEM12 files work straight away. Other CSV files can be converted here.'),
      missing && el('p', { class: 'error', id: 'choose-file-error' }, el('span', null, missing)),
      button('Choose meter file', app.chooseFile, { kind: 'main', id: 'choose-file', 'aria-describedby': missing ? 'choose-file-error' : null }),
      button('See it with example data', app.showExample, { id: 'show-example' }),
      el('p', { class: 'small' }, 'Your file stays in your browser. It is not uploaded.'))
  ];
}

const thing = (picture, title, text, action) => el('div', { class: 'thing' }, picture, el('h3', null, title), el('p', null, text), action);

export function startContents(app) {
  return el('div', { class: 'page start' },
    section('ready', 'Have three things ready', {},
      el('div', { class: 'things' },
        thing(meterPicture(), '1. Your meter data', 'Ask your electricity retailer or network company for your interval meter data. Ask for the last 12 months or more, in the NEM12 format. You need a smart meter.'),
        thing(planPicture(), '2. Your electricity plan', 'Copy your rates from a recent bill: what you pay for power and when, what you are paid for solar, and the daily supply charge.',
          button('Enter your plan now', () => app.goTo('plan'), { kind: 'link', id: 'start-plan' })),
        thing(batteryPicture(), '3. Your battery quote', 'You need the installed price after rebates, the usable capacity in kWh, the continuous power in kW, and the warranty in years.',
          button('Enter your quote now', () => app.goTo('quotes'), { kind: 'link', id: 'start-quote' })))),
    el('div', { class: 'ending' },
      section('leaves-out', 'What this leaves out', {},
        el('p', null, 'Demand charges, rates that change with use or the wholesale price, virtual power plant payments, new solar panels and backup power. Any of these could change the answer.'),
        disclosure('leaves-out-all', 'See the full list', leavesOutList())),
      section('privacy', 'Privacy', {},
        el('p', null, 'Closing or reloading this page clears everything you entered. GitHub hosts the page and logs the IP address of each visitor. This is an estimate, not financial advice.'))));
}
