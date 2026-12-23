// The coloured part at the top of the answer, and of the screens in place of it. `app` is described in main.js.

import { drawRulerAxis, drawRulerRow } from './charts.js';
import { el, unbroken } from './dom.js';
import { currencyOf, dateRange, money, payback, shownDollars } from './format.js';
import { button, disclosure, table } from './forms.js';
import { periodLabels } from './meter-entry.js';
import { answerAt, pricePoints, triedPrice } from './price-range.js';
import { cannotRemedy } from './report-data.js';
import { describeSavings, drawSavings, savingsByYear, savingsLabel } from './savings-chart.js';
import { heading } from './step-frame.js';
import { timesNote } from './times-note.js';
import { describeRuler, NOT_ADVICE } from './verdict-words.js';
import { calculationErrorText, cannotSayText } from './words.js';

const lead = (text) => el('p', { class: 'lead' }, unbroken(text));

// How long each of several quotes takes to pay back, on one scale.
function rulers(found) {
  const { rows, years, key } = found;
  return el('div', { class: 'rulers' },
    rows.map((row) => el('div', { class: 'ruler-row' },
      el('p', { class: 'ruler-name' }, row.name), el('p', { class: 'ruler-text' }, el('span', null, `${row.paid}.`), ' ', el('span', null, `${row.ends}.`)),
      el('div', { class: 'chart ruler', role: 'img', 'aria-label': row.label, draw: (node, width) => drawRulerRow(node, width, row, years) }))),
    el('div', { class: 'chart ruler', 'aria-hidden': 'true', draw: (node, width) => drawRulerAxis(node, width, found) }),
    el('p', { class: 'key', 'aria-hidden': 'true' }, key.map(([name, text]) => el('span', null, el('i', { class: `swatch ${name}` }), text))));
}

const care = (words) => words.care.length > 0 && el('p', { class: 'care' }, el('strong', null, 'Treat this with care.'), ` ${words.care.join(' ')}`);

// The slider with other prices. It shows what an answer would be, and changes nothing that was entered.
function otherPrices(app, quoted, quote, symbol) {
  const { breakEvenPrice } = quoted.strategies[quoted.best];
  if (breakEvenPrice === null) return el('p', { class: 'small' }, 'No price would make this battery pay for itself, so there is no other price to try.');
  const points = pricePoints(quoted.price, breakEvenPrice);
  const isTried = quote.price !== quoted.price;
  const { payback: until } = quote.strategies[quote.best];
  const shown = money(quote.price, symbol);
  const said = `${shown}, ${isTried ? '' : 'your quote, '}${until === null ? 'never paid back' : `paid back in ${payback(until)}`}`;
  const go = (price) => app.tryPrice(price === quoted.price ? null : price);
  return el('div', { class: 'try-price' },
    el('p', { class: 'price-now' }, el('label', { for: 'price' }, 'Try another price'), el('span', { class: 'price' }, shown)),
    el('input', {
      id: 'price', type: 'range', min: '0', max: String(points.length - 1), step: '1', 'aria-valuetext': said, 'aria-describedby': 'price-about', value: String(points.indexOf(quote.price)),
      input: (event) => {
        const box = document.getElementById('said');
        const height = box.offsetHeight; // it may grow but not shrink, or the slider would jump about
        go(points[Number(event.target.value)]);
        if (box.offsetHeight < height) box.style.setProperty('min-height', `${height}px`);
      }
    }),
    el('div', { class: 'price-notes', id: 'price-about' }, el('span', null, 'Breaks even at ', el('strong', null, money(Math.floor(breakEvenPrice + 1e-6), symbol))),
      button('Back to your quote', () => {
        document.getElementById('said').style.removeProperty('min-height');
        go(quoted.price);
        app.focus('price');
      }, { kind: 'link', id: 'price-back' })),
    el('p', { class: 'small', id: 'price-tried' }, isTried ? el('strong', null, `This is not your quote, which is ${money(quoted.price, symbol)}.`) : 'This is the price you were quoted.'));
}

function savingsCard(quote, wear, symbol) {
  const { annualSavings, payback: until } = quote.strategies[quote.best];
  const chart = describeSavings(quote, wear, symbol);
  const first = annualSavings < 0 ? `${money(-annualSavings, symbol)} added to your bills in the first year` : `${money(annualSavings, symbol)} in the first year`;
  const then = shownDollars(annualSavings) === 0 ? '.' : wear === 0 ? ', and the same in every other year.' : `, then ${wear > 0.1 ? '' : 'a little '}less each year as the battery wears.`;
  return el('section', { class: 'card', id: 'savings', 'aria-labelledby': 'savings-title' },
    el('h2', { id: 'savings-title', class: 'quiet' }, 'What the battery saves you, added up'),
    el('div', { class: 'chart savings', role: 'img', 'aria-label': savingsLabel(chart, until, symbol), draw: (node, width) => drawSavings(node, width, chart, symbol) }),
    el('p', { class: 'small muted' }, `${first}${then} ${NOT_ADVICE}`),
    disclosure('savings-table', 'Show as a table', table({
      label: 'Savings by year', stacked: false, head: ['Year', 'Saved in the year', 'Saved so far'], rows: savingsByYear(chart).map(([year, saved, total]) => [String(year), money(saved, symbol), money(total, symbol)])
    })));
}

function oneTop(app) {
  const answer = app.answer();
  const { inputs } = app.derived.answer;
  const { symbol } = currencyOf(answer.currency);
  const tried = triedPrice(app);
  const { quotes: [quote], words } = tried === null ? answer : answerAt(answer, inputs, tried);
  return [
    el('div', { class: 'opening' }, el('div', { class: 'said', id: 'said' }, heading(words.headline), lead(words.lead), care(words)), otherPrices(app, answer.quotes[0], quote, symbol)),
    el('div', { class: 'beside' }, timesNote(app, 'answer'), savingsCard(quote, inputs.wear, symbol))
  ];
}

export function answerTop(app) {
  const { words, quotes } = app.answer();
  if (quotes.length === 1) return oneTop(app);
  const { label, price, text } = words.breakEven;
  return [
    el('div', { class: 'opening' }, heading(words.headline), lead(words.lead), care(words)),
    el('div', { class: 'beside' }, timesNote(app, 'answer'),
      el('div', { class: 'card' }, rulers(describeRuler(quotes)),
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
