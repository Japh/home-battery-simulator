// What is below the top of an answer, or of the screens in place of it. `app` is described in main.js.

import { ownUseIn } from '../battery.js';
import { DAYS_IN_YEAR } from '../results.js';
import { billSection, monthsSection, waysSection } from './bill-parts.js';
import { drawCoverage } from './charts.js';
import { shownQuote } from './close-ups.js';
import { chosenQuote, comparison } from './compare.js';
import { printedDetails } from './details.js';
import { el, fill, unbroken } from './dom.js';
import { drawCharts } from './draw.js';
import { currencyOf, dateTime, groupDigits, MONTHS, percent } from './format.js';
import { bullets, disclosure, section, table } from './forms.js';
import { leavesOutList } from './leaves-out.js';
import { missingReport, whyNothingShown } from './missing.js';
import { lengthsOf, longestGaps, monthShares, sourceName } from './meter-entry.js';
import { periodSection } from './period-choice.js';
import { fileKey } from './periods.js';
import { answerAt, triedPrice } from './price-range.js';
import { assumptions, quoteTexts } from './quote-entry.js';
import { billMonths, dataNotes, describePoorMonths, describeQuality, gapLength, isWholeMonth } from './report-data.js';
import { seasonsOf } from './seasons.js';
import { DAY, timeZone } from '../time.js';
import { daySection } from './typical-day.js';
import { weeksSection } from './weeks-section.js';
import { yearSection } from './year-section.js';

const CARD = { kind: 'card' };

const block = (id, title, ...contents) => el('section', { id, 'aria-labelledby': `${id}-title` }, el('h2', { id: `${id}-title`, tabindex: '-1' }, title), contents);

const leavesOut = (minutes) => block('leaves-out', 'What this leaves out',
  el('p', { class: 'screen-only' }, 'Any of these could change the answer: demand charges, rates that change with use or the wholesale price, virtual power plant payments, new solar panels and backup power.'),
  disclosure('leaves-out-all', 'See the full list', leavesOutList(minutes)),
  el('div', { class: 'print-only' }, el('p', null, 'Any of these could change the answer.'), leavesOutList(minutes)));

function assumes({ state, derived }) {
  const { efficiency, wear, ownUse, reserve } = assumptions(state.quotes);
  const { ownUse: watts, reserve: kept } = derived.quotes;
  return block('assumes', 'What this assumes', el('p', null, 'The same use, solar and rates repeat every year.',
    ` The battery returns ${efficiency} of the power put into it, and ${wear === '0%' ? 'never holds less' : `holds ${wear} less each year`} as it wears.`,
    watts > 0 ? ` It uses ${ownUse} all the time to run itself, about ${groupDigits(ownUseIn(watts, DAY) * DAYS_IN_YEAR)} kWh a year.` : watts === 0 && ' Power it uses to run itself is left out.',
    kept > 0 && ` ${reserve} of its capacity is kept for blackouts and never used from day to day.`,
    derived.meter.used?.quality?.missingMinutes > 0 && ' Missing readings are spread evenly through each month.'));
}

function coverage(exam) {
  const shares = monthShares(exam);
  const poor = describePoorMonths(shares);
  const gaps = longestGaps(exam);
  const { toLocal } = timeZone(exam.zone);
  return [
    el('p', null, `The share of readings present in each month.${poor ? ` Where more than 10% is missing: ${poor}` : ''}`),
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
  const { used } = app.derived.meter;
  const notes = dataNotes(app.derived.meter, app.state.file.data.issues, result.issues, app.state.file.converted?.warnings);
  return block('quality', quotes[0].verdict.doubtful ? 'Good enough data for a rough answer' : 'Good data for an answer',
    el('p', null, describeQuality(used)), notes.length > 0 && bullets(notes), actualMonths(used));
}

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
    app, answer, quote, details, failed, inputs, result: answer.result, figures: quote.strategies[quote.best], key: fileKey(app.state.file, inputs.exam),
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
  const tried = triedPrice(app);
  return waysSection(context, tried === null ? quote : answerAt(answer, inputs, tried, quote).quotes[0], tried !== null);
}

// Brings the figures below the top that depend on the price up to date, while a price is being tried.
export function refreshPrices(app) {
  const context = contextOf(app);
  for (const fresh of [ways(context), context.answer.quotes.length > 1 && chosenQuote(context)].filter(Boolean)) {
    const old = document.getElementById(fresh.id);
    fill(old, [...fresh.childNodes]);
    drawCharts(old);
  }
}

function answerReport(app) {
  const context = contextOf(app);
  const { answer, details, failed, currency: { symbol }, inputs: { exam } } = context;
  const several = answer.quotes.length > 1;
  return [
    several && comparison(app, answer, symbol), printedDetails(app), several && chosenQuote(context),
    details ? [yearSection(context), weeksSection(context), daySection(context)]
      : el('section', { id: 'close-ups', class: 'pending' }, el('p', null, failed ? 'Something went wrong drawing the charts of every day. The answer above is not affected.' : `Drawing every day in ${sourceName(exam)}.`)),
    details && el('div', { class: 'halves wide-gap' }, billSection(context), monthsSection(context)),
    ways(context),
    exam.coverage.missingMinutes > 0 && section('missing', 'Where readings are missing', CARD, coverage(exam))
  ];
}

function cannotReport(app) {
  const { state, derived: { meter } } = app;
  const { used } = meter;
  const notes = dataNotes(meter, state.file.data.issues, [], state.file.converted?.warnings);
  const known = notes.length > 0 && section('notes', 'About your file', CARD, bullets(notes));
  return [missingReport(used), known, section('why', 'Why there are no savings shown', {}, whyNothingShown(used.cannot).map((text) => el('p', null, text)))];
}

export function reportContents(app) {
  const { shown } = app.derived;
  return el('div', { class: 'page report' }, app.derived.meter.used?.readings && periodSection(app),
    shown === 'answer' && answerReport(app), shown === 'cannot' && [printedDetails(app), cannotReport(app)],
    el('div', { class: `ending${shown === 'answer' ? ' three' : ''}` }, shown === 'answer' && quality(app, app.answer()), assumes(app), leavesOut(app.derived.meter.used?.readings && lengthsOf(app.derived.meter.used.readings))));
}
