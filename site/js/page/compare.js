// Several quotes next to each other: a card for each, when each one gets back to even, what going bigger adds and a table.
// `app` is described in main.js.

import { forecastText, otherPrices, savingsCard } from './answer-top.js';
import { el, jumpTo, svg, unbroken } from './dom.js';
import { px, rect } from './draw.js';
import { money, warranty } from './format.js';
import { button, choice, disclosure, section, sectionHead, table } from './forms.js';
import { answerAt, triedPrice } from './price-range.js';
import { nameInText } from './quote-entry.js';
import { describeQuoteLines, drawQuotes, letterOf, quoteLinesLabel, quotesByYear } from './quotes-chart.js';
import { balanceText, cardForecast, changeText, describeBigger, describeCard, KIND_NAMES, NOT_ADVICE, paybackShort, repeatsText } from './verdict-words.js';
import { earlyText, endsEarly, lengthText } from './warranty-words.js';

const TALL = 130; // px, the inside of the largest battery

// A battery whose inside is as tall as its capacity, next to `most` of the largest one.
function batteryPicture(capacity, most) {
  const inside = most > 0 ? Math.max((capacity / most) * TALL, 2) : 2;
  const top = TALL - inside;
  return svg('svg', { class: 'to-scale', viewBox: `0 0 92 ${TALL + 30}`, 'aria-hidden': 'true', focusable: 'false' },
    rect(29, top, 34, 12, 'case', { rx: 4 }), rect(2.5, top + 11.5, 87, inside + 16, 'outline', { rx: 11 }), rect(10, top + 19, 72, inside, 'inside', { rx: Math.min(4, inside / 2) }));
}

const letter = (index) => el('span', { class: `letter-tag quote-${index + 1}`, 'aria-hidden': 'true' }, letterOf(index));

function quoteCard(app, quote, { index, most, symbol, mark }) {
  const words = describeCard(quote, symbol);
  const it = nameInText(quote.name);
  const forecast = cardForecast(quote, symbol);
  return el('li', { class: `card quote-card quote-${index + 1}${mark ? ' first' : ''}` },
    batteryPicture(quote.capacity, most),
    el('div', null,
      mark && el('p', { class: 'mark' }, mark),
      el('h2', { class: 'quiet' }, letter(index), ' ', quote.name),
      el('p', null, el('span', { class: 'time' }, words.time), ' ', words.toDo),
      el('p', null, el('strong', null, words.left), ` ${words.after}`),
      el('p', { class: 'small muted' }, words.about),
      earlyText(quote) && el('p', { class: 'small' }, unbroken(earlyText(quote))),
      forecast && el('p', { class: 'small' }, unbroken(forecast)),
      el('div', { class: 'buttons' },
        button('See details', () => {
          app.look({ quoteId: quote.id, price: null });
          jumpTo('chosen-title');
        }, { kind: 'link', 'aria-label': `See details of ${it}` }),
        button('Change', () => app.goTo('quotes', `quote-${quote.id}-price`), { kind: 'link', 'aria-label': `Change ${it}` }))));
}

// A piece of the line of a quote, for the key.
const sample = (index) => svg('svg', { class: `sample quote-line quote-${index + 1}`, viewBox: '0 0 48 10', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M0 5H48' }));

function backToEven(chart, words, wear, symbol) {
  const { lines, shared } = chart;
  const marked = words.marked.map(({ id }) => id);
  return section('even', 'When each one gets you back to even', {},
    el('p', null, 'Every battery starts behind by its price, then moves by what it saves. Crossing the line marked “Even” means it has paid for itself.'),
    el('div', { class: 'card' },
      el('div', {
        class: 'chart quote-lines', role: 'img', 'aria-label': quoteLinesLabel(chart),
        // Where there is room for the names in the chart, the key is not needed.
        draw: (node, width) => { node.nextElementSibling.hidden = drawQuotes(node, width, chart, symbol, marked).isWide; }
      }),
      el('ul', { class: 'line-key', 'aria-hidden': 'true' }, lines.map(({ quote, index, name, words: said, lasts }) => el('li', null, sample(index), letter(index),
        el('span', null, el('strong', null, `${name}:`), ` ${said.charAt(0).toLowerCase()}${said.slice(1)}.${shared === null ? ` Its warranty ${lasts === warranty(quote.warrantyYears) ? 'lasts' : 'would last'} ${lasts}.` : ''}`)))),
      el('p', { class: 'small muted' }, shared === null ? 'A diamond marks where the warranty of that battery ends. After it, the line is thinner. ' : 'The dotted line is where the warranties end. After it, the lines are thinner. ', `${repeatsText(wear)} ${NOT_ADVICE}`),
      disclosure('even-table', 'Show as a table', table({
        label: 'How far ahead or behind each quote leaves you', head: ['After', ...lines.map(({ name }) => name)],
        rows: quotesByYear(chart).map(([year, ...left]) => [year === 0 ? 'Today' : warranty(year), ...left.map((value) => `${money(Math.abs(value), symbol)} ${Math.round(value) < 0 ? 'behind' : 'ahead'}`)])
      }))));
}

function goingBigger(quotes, symbol) {
  const bigger = describeBigger(quotes, symbol);
  if (!bigger) return null;
  const { steps, leftOut } = bigger;
  const most = Math.max(1, ...steps.flatMap(({ costs, adds }) => [Math.abs(costs), Math.abs(adds)]));
  const row = (name, amount, kind) => el('div', null, el('dt', null, name),
    el('dd', null, svg('svg', { class: 'amount-bar', viewBox: '0 0 100 24', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' },
      amount !== 0 && svg('rect', { width: px(Math.max((Math.abs(amount) / most) * 100, 1)), height: 24, class: amount < 0 ? `${kind} less` : kind })),
    el('strong', null, changeText(amount, symbol))));
  return section('bigger', 'What going bigger adds', {},
    el('p', null, 'From the smallest usable capacity to the largest. Yearly amounts are for the first year.'),
    el('div', { class: 'cards' }, steps.map(({ title, text, costs, adds, addsLabel, isBills, notes }) => el('div', { class: 'card bigger' },
      el('h3', null, title), el('dl', null, row('Costs', costs, 'costs'), row(addsLabel, adds, isBills ? 'costs' : 'saves')),
      el('p', null, unbroken(text)), el('p', null, unbroken(notes.join(' ')))))),
    leftOut.map((text) => el('p', { class: 'small muted' }, unbroken(text))));
}

function sideBySide({ quotes, words }, symbol) {
  const lasts = quotes.map((quote) => lengthText(quote));
  const isMixed = lasts.some((one) => one !== lasts[0]);
  const isEarly = quotes.some((quote) => endsEarly(quote));
  return section('compared', 'Your quotes compared', { kind: 'card' },
    el('p', null, `Each battery is judged over its own warranty.${isMixed ? ' A longer warranty gives a battery more time to pay for itself.' : ''}`),
    table({
      label: 'Your quotes compared', head: ['Quote', 'Price', 'Break-even price', 'Saves in year 1', 'Payback', 'At end of warranty'],
      rows: quotes.map((quote, i) => {
        const figures = quote.strategies[quote.best];
        const { breakEvenPrice } = figures;
        return {
          best: words.marked.includes(quote),
          cells: [[el('span', { class: 'name' }, unbroken(quote.name)), el('span', { class: 'about' }, KIND_NAMES[quote.verdict.kind])], money(quote.price, symbol),
            breakEvenPrice !== null ? money(Math.floor(breakEvenPrice + 1e-6), symbol) : 'None', money(figures.annualSavings, symbol), paybackShort(figures), el('div', null, balanceText(quote, figures, symbol), isEarly && el('span', { class: 'about' }, `after ${lasts[i]}`))]
        };
      })
    }));
}

export function comparison(app, answer, symbol) {
  const { result, quotes, words } = answer;
  const { wear } = app.derived.answer.inputs;
  const most = Math.max(...quotes.map(({ capacity }) => capacity));
  const indexOf = (quote) => result.quotes.findIndex(({ id }) => id === quote.id);
  return [
    el('ul', { class: 'quote-cards', 'aria-label': 'Your quotes' }, quotes.map((quote) =>
      quoteCard(app, quote, { index: indexOf(quote), most, symbol, mark: words.marked.includes(quote) ? words.mark : null }))),
    backToEven(describeQuoteLines(result.quotes, symbol), words, wear, symbol), goingBigger(quotes, symbol), sideBySide(answer, symbol)
  ];
}

// The start of the details of one quote: which it is, and what it would come to at another price. What is above it stays at
// the quoted prices.
export function chosenQuote({ app, answer, quote, inputs, currency: { symbol } }) {
  const { result, currency } = answer;
  const { quotes: [now], words } = answerAt({ result, currency }, inputs, triedPrice(app), quote);
  const quoted = result.quotes.find(({ id }) => id === quote.id);
  return el('section', { id: 'chosen', class: 'part', 'aria-labelledby': 'chosen-title' },
    sectionHead({ title: unbroken(`The details of ${nameInText(quote.name)}`), id: 'chosen' }),
    choice('Show the details of', result.quotes.map(({ id, name }) => [id, name]), quote.id, (quoteId) => app.look({ quoteId, price: null })),
    el('div', { class: 'halves chosen-price' },
      el('div', { class: 'stack' }, el('div', { class: 'stack', id: 'said' }, el('h3', null, words.headline), el('p', null, unbroken(words.lead)), forecastText(words, { note: false })), otherPrices(app, quoted, now, symbol),
        quoted.strategies[quoted.best].breakEvenPrice !== null && el('p', { class: 'small muted screen-only' }, 'Trying a price changes only the details of this quote. The comparison above stays at the quoted prices.')),
      savingsCard(now, inputs.wear, symbol)));
}
