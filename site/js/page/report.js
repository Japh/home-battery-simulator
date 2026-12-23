// What is below the top of an answer, or of the screens in place of it. `app` is described in main.js.

import { billSection, monthsSection, waysSection } from './bill-parts.js';
import { drawCoverage } from './charts.js';
import { shownQuote } from './close-ups.js';
import { printedDetails } from './details.js';
import { el, fill, unbroken } from './dom.js';
import { drawCharts } from './draw.js';
import { currencyOf, dateTime, groupDigits, money, MONTHS, percent } from './format.js';
import { bullets, disclosure, section, selectField, table } from './forms.js';
import { leavesOutList } from './leaves-out.js';
import { longestGaps, monthShares } from './meter-entry.js';
import { answerAt, triedPrice } from './price-range.js';
import { assumptions, quoteTexts } from './quote-entry.js';
import { billMonths, dataNotes, describePoorMonths, describeQuality, gapLength, isWholeMonth } from './report-data.js';
import { seasonsOf } from './seasons.js';
import { timeZone } from '../time.js';
import { daySection } from './typical-day.js';
import { balanceText, describeBigger, KIND_NAMES, paybackShort } from './verdict-words.js';
import { daysSection, yearSection } from './whole-period.js';

const CARD = { kind: 'card' };

const block = (id, title, ...contents) => el('section', { id, 'aria-labelledby': `${id}-title` }, el('h2', { id: `${id}-title`, tabindex: '-1' }, title), contents);

const leavesOut = () => block('leaves-out', 'What this leaves out',
  el('p', { class: 'screen-only' }, 'Any of these could change the answer: demand charges, rates that change with use or the wholesale price, virtual power plant payments, new solar panels and backup power.'),
  disclosure('leaves-out-all', 'See the full list', leavesOutList()),
  el('div', { class: 'print-only' }, el('p', null, 'Any of these could change the answer.'), leavesOutList()));

function assumes({ state, derived }) {
  const { efficiency, wear } = assumptions(state.quotes);
  return block('assumes', 'What this assumes', el('p', null, 'Your use, solar and rates stay the same.',
    ` The battery returns ${efficiency} of the power put into it, and savings ${wear === '0%' ? 'do not fall as it wears' : `fall by ${wear} each year as it wears`}.`,
    derived.meter.exam?.quality?.missingMinutes > 0 && ' Missing readings are spread evenly through each month.'));
}

function comparison(app, { quotes, words }, symbol, chosen) {
  const warranties = new Set(quotes.map(({ warrantyYears }) => warrantyYears));
  const bigger = describeBigger(quotes, symbol);
  return section('compared', 'Your quotes compared', CARD,
    el('p', null, `Each battery is judged over its own warranty.${warranties.size > 1 ? ' A longer warranty gives a battery more time to pay for itself.' : ''}`),
    table({
      label: 'Your quotes compared', head: ['Quote', 'Price', 'Break-even price', 'Saves in year 1', 'Payback', 'At end of warranty'],
      rows: quotes.map((quote) => {
        const figures = quote.strategies[quote.best];
        const saves = quote.verdict.kind !== 'does-not-save';
        return {
          best: quote === words.featured && saves, // the one the headline is about
          cells: [[el('span', { class: 'name' }, unbroken(quote.name)), el('span', { class: 'about' }, KIND_NAMES[quote.verdict.kind])], money(quote.price, symbol),
            saves ? money(Math.floor(figures.breakEvenPrice + 1e-6), symbol) : 'None', money(figures.annualSavings, symbol), paybackShort(figures), balanceText(quote, figures, symbol)]
        };
      })
    }),
    bigger && [
      el('h3', null, 'What a bigger battery adds'), el('p', null, 'From the smallest usable capacity to the largest. Savings are for the first year.'),
      bullets(bigger.steps), bigger.leftOut.map((text) => el('p', { class: 'small muted' }, unbroken(text)))
    ],
    el('div', { class: 'screen-only' }, selectField({
      id: 'details-for', label: 'Show details for', value: chosen.id, options: quotes.map(({ id, name }) => [id, name]),
      change: (quoteId) => app.look({ quoteId })
    })),
    el('p', { class: 'print-only' }, 'The details that follow are for ', el('strong', null, chosen.name), '.'));
}

function coverage(exam) {
  const shares = monthShares(exam);
  const poor = describePoorMonths(shares);
  const gaps = longestGaps(exam);
  const { toLocal } = timeZone(exam.zone);
  return [
    el('p', null, `The share of readings present in each month.${poor ? ` Grey months are missing more than 10%: ${poor}` : ''}`),
    el('div', { class: 'chart', role: 'img', 'aria-label': 'Share of readings present in each month. The figures are in the table below.', draw: (node, width) => drawCoverage(node, width, shares) }),
    disclosure('coverage-table', 'Show as a table', table({ label: 'Share of readings present', stacked: false, head: ['Month', 'Present'], rows: shares.map((share, m) => [MONTHS[m], percent(share)]) })),
    gaps.length > 0 && [el('h3', null, 'Longest gaps'), table({
      label: 'Longest gaps', head: ['From', 'To', 'Length'], rows: gaps.map(({ start, end }) => [dateTime(toLocal(start)), dateTime(toLocal(end)), gapLength({ start, end }, exam.zone)])
    })]
  ];
}

const actualMonths = (exam) => disclosure('real-months', 'Compare with your bills', el('p', null, 'These should match the kWh on your bills.'),
  table({
    label: 'Power bought and sent in each month', stacked: false, head: ['Month', 'Power bought', 'Power sent'],
    rows: billMonths(exam).map(({ year, month, import: bought, export: sent }) =>
      [`${MONTHS[month - 1]} ${year}${isWholeMonth({ year, month }, exam) ? '' : ' (part)'}`, `${groupDigits(bought)} kWh`, `${groupDigits(sent)} kWh`])
  }));

function quality(app, { quotes, result }) {
  const { exam } = app.derived.meter;
  const notes = dataNotes(app.derived.meter, app.state.file.data.issues, result.issues, app.state.file.converted?.warnings);
  return block('quality', quotes[0].verdict.doubtful ? 'Good enough data for a rough answer' : 'Good data for an answer',
    el('p', null, describeQuality(exam)), notes.length > 0 && bullets(notes), actualMonths(exam));
}

const figuresOf = ({ figures }) => el('dl', { class: 'figures' }, figures.map(([name, value]) => el('div', null, el('dt', null, unbroken(name)), el('dd', null, value))));

const remembered = new WeakMap(); // the details of a battery -> what was worked out from them for the page

// What the sections of an answer need: `quote` and its `figures`, `details` from examineBattery(), and once(), which keeps
// what it is given as long as the details.
function contextOf(app) {
  const answer = app.answer();
  const quote = shownQuote(answer, app.state.view);
  const { details = null, failed = false } = app.closeUp() ?? {};
  if (details && !remembered.has(details)) remembered.set(details, new Map());
  const memory = remembered.get(details);
  const { inputs } = app.derived.answer;
  const id = app.state.plan.currency;
  return {
    app, answer, quote, details, failed, inputs, result: answer.result, figures: quote.strategies[quote.best],
    currency: { id, symbol: currencyOf(id).symbol }, seasons: seasonsOf(inputs.exam.zone),
    forName: () => answer.quotes.length > 1 && el('p', { class: 'muted' }, unbroken(quoteTexts(quote.name).figures)),
    once(key, work) {
      if (!memory.has(key)) memory.set(key, work());
      return memory.get(key);
    }
  };
}

function ways(context) {
  const { app, inputs, answer, quote } = context;
  const tried = answer.quotes.length === 1 ? triedPrice(app) : null;
  return waysSection(context, tried === null ? quote : answerAt(answer, inputs, tried).quotes[0], tried !== null);
}

// Brings the figures below the top that depend on the price up to date, while a price is being tried.
export function refreshPrices(app) {
  const old = document.getElementById('ways');
  const fresh = ways(contextOf(app));
  fill(old, [...fresh.childNodes]);
  drawCharts(old);
}

function answerReport(app) {
  const context = contextOf(app);
  const { answer, quote, details, failed, currency: { symbol }, inputs: { exam } } = context;
  const several = answer.quotes.length > 1;
  return [
    several && figuresOf(answer.words), printedDetails(app), several && comparison(app, answer, symbol, quote),
    details ? [yearSection(context), daysSection(context), daySection(context)]
      : el('section', { id: 'close-ups', class: 'pending' }, el('p', null, failed ? 'Something went wrong drawing the charts of every day. The answer above is not affected.' : 'Drawing every day in your file.')),
    details && el('div', { class: 'halves wide-gap' }, billSection(context), monthsSection(context)),
    ways(context),
    exam.coverage.missingMinutes > 0 && section('missing', 'Where readings are missing', CARD, coverage(exam))
  ];
}

function cannotReport({ state, derived: { meter } }) {
  const { exam } = meter;
  const notes = dataNotes(meter, state.file.data.issues, [], state.file.converted?.warnings);
  const known = notes.length > 0 && section('notes', 'About your file', CARD, bullets(notes));
  if (exam.exportMissing) return known;
  return [
    section('missing', 'What is missing', CARD, coverage(exam)), known,
    section('why', 'Why there are no savings shown', CARD,
      el('p', null, 'A missing reading could be a day of heavy use or a day away from home. With this many missing, any figure here could be badly wrong.'))
  ];
}

export function reportContents(app) {
  const { shown } = app.derived;
  return el('div', { class: 'page report' },
    shown === 'answer' && answerReport(app), shown === 'cannot' && [printedDetails(app), cannotReport(app)],
    el('div', { class: `ending${shown === 'answer' ? ' three' : ''}` }, shown === 'answer' && quality(app, app.answer()), assumes(app), leavesOut()));
}
