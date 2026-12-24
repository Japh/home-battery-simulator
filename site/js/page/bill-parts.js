// The yearly bill by part, the savings of each month and the ways to run the battery. `context` is described in report.js.

import { chargesFromGrid } from '../battery.js';
import { comparedSavings } from '../results.js';
import { addsUp, billTitle, byMonth, describeMonths, partName } from './answer-words.js';
import { drawMonths } from './charts.js';
import { el } from './dom.js';
import { frame, rect, text, textWidth } from './draw.js';
import { capitalise, groupDigits, money, MONTHS, shownDollars, warranty } from './format.js';
import { bullets, disclosure, sectionHead, table } from './forms.js';
import { forecastRange, paybackText, savingsText } from './forecast-words.js';
import { centsText } from './plan-entry.js';
import { isNamed } from './quote-entry.js';
import { monthlySavings } from './report-data.js';
import { askInstaller, balanceText, describeWay, oneWayText, paybackShort, WAYS } from './verdict-words.js';
import { anyEarly, endsEarly, energyText, lengthText, limitText } from './warranty-words.js';

const heading = (id, title) => el('h2', { id: `${id}-title`, tabindex: '-1' }, title);

// ---- The bill

const BARS = { rate: ['bought-before', 'is-bought'], other: ['bought-before', 'is-bought'], supply: ['bought-before', 'is-bought'], credit: ['sent-before', 'sent-after'] };

// The bars have names, because which of the two colours stands out differs between light and dark. The names go above the
// bars where there is no room beside them, as with large text on a phone.
export function drawPart(node, width, { kind, without, with: withIt }, most) {
  const beside = textWidth('Without') + 6;
  const isBeside = width >= beside * 2.5;
  const [left, down, step] = isBeside ? [beside, 3, 18] : [0, 18, 34];
  const long = (value) => (most === 0 ? 0 : (Math.abs(value) / most) * (width - left));
  frame(node, width, step * 2, [['Without', without], ['With', withIt]].map(([name, value], i) =>
    [text(0, i * step + 13, 'start', name), rect(left, i * step + down, long(value), 11, BARS[kind][i], { rx: 2 })]));
}

export function billSection({ app, details: { parts }, result, figures, inputs: { plan }, currency: { id, symbol }, forName }) {
  const bills = { without: result.baseline.annualBill, with: figures.annualBill };
  const shown = parts.filter(({ kind, without, with: withIt }) => kind !== 'credit' || without !== 0 || withIt !== 0);
  const most = Math.max(...shown.flatMap((part) => [Math.abs(part.without), Math.abs(part.with)]));
  const isOnly = plan.periods.length === 0;
  const isSeparate = app.derived.meter.separate > 0 || app.state.file.converted?.separateRows > 0;
  const cell = (value, isNow) => el('td', { role: 'cell' }, isNow ? el('strong', null, money(value, symbol)) : money(value, symbol));
  return el('section', { id: 'bill', 'aria-labelledby': 'bill-title' }, heading('bill', billTitle(bills.without, bills.with, symbol)), forName(),
    el('table', { class: 'bill', role: 'table', 'aria-labelledby': 'bill-title' },
      el('thead', { role: 'rowgroup' }, el('tr', { role: 'row' }, ['What you pay for', 'Without', 'With'].map((name) => el('th', { role: 'columnheader', scope: 'col' }, name)))),
      el('tbody', { role: 'rowgroup' }, shown.map((part) => el('tr', { role: 'row' },
        el('th', { role: 'rowheader', scope: 'row' }, partName(part, isOnly), part.rate !== null && el('span', { class: 'per' }, ` ${centsText(part.rate, id)} a kWh`),
          el('div', { class: 'chart', 'aria-hidden': 'true', draw: (node, width) => drawPart(node, width, part, most) })),
        cell(part.without), cell(part.with, true)))),
      el('tfoot', { role: 'rowgroup' }, el('tr', { role: 'row' }, el('th', { role: 'rowheader', scope: 'row' }, 'Your yearly bill'), cell(bills.without), cell(bills.with, true)))),
    el('p', { class: 'small muted' }, 'This uses the rates you entered, not the rates you paid at the time.',
      isSeparate && ' It leaves out your separately metered circuits.', !addsUp(shown, bills) && ' Each amount is rounded, so they may not add up exactly.'));
}

// ---- Month by month

const FEW_DAYS = 7; // a month with less data says nothing

// kWh on an average day of each calendar month, null for one with too little data: { spare, stored, gives }.
export function flowsByMonth({ first, known, without, with: withIt, gridCharge, ownSolar, ownBought }) {
  const days = byMonth(first, known).map((minutes) => minutes / 1440);
  const average = (list) => byMonth(first, list).map((value, m) => (days[m] < FEW_DAYS ? null : value / days[m]));
  return {
    spare: average(without.export), stored: average(without.export.map((value, day) => value - withIt.export[day] - ownSolar[day])),
    gives: average(without.import.map((value, day) => value + gridCharge[day] + ownBought[day] - withIt.import[day]))
  };
}

export function monthsSection({ details: { days }, result, figures, seasons, currency: { symbol }, forName }) {
  const list = monthlySavings(result, figures);
  if (list[0].without === null) return null;
  const { title, reason } = describeMonths(list, seasons, flowsByMonth(days), symbol);
  // Bills below zero, or higher with the battery, cannot be stacked.
  const isStacked = list.every(({ withBattery, saved }) => withBattery >= 0 && saved >= 0);
  const [low, high] = [Math.min, Math.max].map((pick) => list.find(({ saved }) => saved === pick(...list.map((month) => month.saved))));
  return el('section', { id: 'months', 'aria-labelledby': 'months-title' }, heading('months', title), forName(),
    el('p', { class: 'key', 'aria-hidden': 'true' }, el('span', null, el('i', { class: 'swatch supplied' }), 'Saved'), isStacked && el('span', null, el('i', { class: 'swatch bought' }), 'Bill with the battery')),
    el('div', {
      class: 'chart', role: 'img',
      'aria-label': `Savings in each month of a typical year, from ${money(low.saved, symbol)} in ${MONTHS[low.month - 1]} to ${money(high.saved, symbol)} in ${MONTHS[high.month - 1]}. The figures are in the table below.`,
      draw: (node, width) => drawMonths(node, width, list, symbol, isStacked ? 'stacked' : 'savings')
    }),
    reason && el('p', null, reason),
    list.some((month) => month.estimated) && el('p', { class: 'small muted' }, 'Months with a dashed outline are estimated from the months on either side.'),
    disclosure('months-table', 'Show as a table', table({
      label: 'Bills and savings in each month', stacked: false, head: ['Month', 'Bill without', 'Bill with', 'Saved'],
      rows: list.map(({ month, without, withBattery, saved, estimated }) =>
        [`${MONTHS[month - 1]}${estimated ? ' (estimated)' : ''}`, money(without, symbol), money(withBattery, symbol), money(saved, symbol)]),
      foot: ['Total', money(result.baseline.annualBill, symbol), money(figures.annualBill, symbol), money(figures.annualSavings, symbol)]
    })));
}

// ---- Ways to run it

function drawSaved(node, width, saved, most, name) {
  frame(node, width, 22, rect(0, 0, most > 0 ? (Math.max(saved, 0) / most) * width : 0, 22, name, { rx: 4 }));
}

// What the ways with grid charging do and leave out. `ways` are those of the plan, and `ranged` those that show a range.
export function waysNote(ways, ranged) {
  const isBoth = ways.length > 1;
  const rule = isBoth ? 'when power is cheapest it fills the battery in time for the next use of stored power, whatever solar is coming'
    : 'it fills the battery before every highest-rate period, whatever solar is coming';
  if (ranged.length === 0) {
    return `Grid charging follows a fixed rule: ${rule}. Buying less, even with a perfect forecast of your use and solar, would save about the same. A smarter schedule could save more.`;
  }
  const inQuotes = (way) => `“${WAYS[way].name}”`;
  const others = ways.filter((way) => !ranged.includes(way));
  return [
    `${others.length > 0 ? inQuotes(ranged[0]) : 'Grid charging'} has a range.`,
    `The more cautious figures are for a fixed rule: ${rule}.`,
    'The better ones are for buying only what a perfect forecast of your use and solar says is worth it.',
    others.length > 0 && `For ${inQuotes(others[0])} a forecast would save about the same.`,
    `A smarter schedule could save more than ${ranged.length > 1 ? 'any of these' : 'either'}.`,
    'The bar, the yearly bill and the end of the warranty are for the fixed rule.'
  ].filter(Boolean).join(' ');
}

// Which way the answer uses, before the table of `ways`: { text, ranges, without, over }. `ranges` has those of the ways that show one, by
// way, and `without` says that the best way is only that without a forecast, or is ''. `over` says that it
// is so over the warranty, if another way saves more in the first year.
export function describeBest(quote, ways) {
  const ranges = new Map(ways.filter(chargesFromGrid).map((way) => [way, forecastRange(quote, way)]).filter(([, range]) => range !== null));
  const { annualSavings, warrantySavings } = quote.strategies[quote.best];
  const isSaving = warrantySavings > 0 || ways.some((way) => quote.strategies[way].annualSavings > 0);
  const most = (way) => shownDollars(comparedSavings(quote, ranges.get(way)?.better ?? quote.strategies[way]));
  const isOther = isSaving ? [...ranges.keys()].some((way) => way !== quote.best && most(way) > most(quote.best))
    : [...ranges.values()].some(({ better }) => better.annualSavings > 0);
  const without = isOther ? ' without a forecast' : '';
  // The table has the first year, in which another way can save more.
  const over = annualSavings > 0 && ways.every((way) => shownDollars(quote.strategies[way].annualSavings) <= shownDollars(annualSavings)) ? '' : ' over the warranty';
  // Ways that all cost money are compared over the quoted years, whenever the limit of each would be reached.
  const uses = warrantySavings > 0 || !anyEarly(quote) ? `${warrantySavings > 0 ? 'saves the most' : 'costs you the least'} over the warranty${without}`
    : `costs you the least over ${warranty(quote.warrantyYears)}${without}, as if the warranty had no energy limit`;
  return { ranges, without, over, text: isSaving ? `The answer above uses the way that ${uses}.` : `None of these ways would lower your bill${without}.` };
}

// How much each battery is used, as { about, head, rows }. `result` is from calculate().
export function describeCycles({ quotes }, ownUse) {
  const several = quotes.length > 1;
  const isLimited = quotes.some(({ warrantyEnergy }) => warrantyEnergy !== null);
  const limitOf = (quote) => (quote.warrantyEnergy === null ? 'None entered'
    : `${limitText(quote)}, ${endsEarly(quote) ? `reached after ${lengthText(quote)}` : `not reached within ${lengthText(quote)}`}`);
  return {
    about: `These are estimates, with ${several ? 'each battery' : 'the battery'} run the way its answer uses. A full cycle is its usable capacity emptied once. The energy is all that it gives out, to your home${ownUse > 0 ? ' and to run itself' : ''}, until its warranty ends.`,
    head: [several ? 'Quote' : 'Battery', 'Full cycles in the first year', 'Energy over the warranty', ...(isLimited ? ['Energy limit of the warranty'] : [])],
    rows: quotes.map((quote) => {
      const { cycles, warrantyGiven } = quote.strategies[quote.best];
      return [several || isNamed(quote.name) ? quote.name : 'This battery', cycles > 0 && cycles < 1 ? 'Less than 1' : `About ${groupDigits(cycles)}`, `About ${energyText(warrantyGiven)}`, ...(isLimited ? [limitOf(quote)] : [])];
    })
  };
}

function cyclesPart(result, ownUse) {
  const { about, head, rows } = describeCycles(result, ownUse);
  return disclosure('cycles', 'Estimated cycles and energy', el('p', null, about), table({ label: 'Estimated cycles and energy', head, rows }));
}

// `quote` may be at a price that is being tried, and `tried` says so.
export function waysSection({ result, inputs: { plan, ownUse }, currency: { symbol }, forName }, quote, tried) {
  const box = (...contents) => el('section', { id: 'ways', class: 'part', 'aria-labelledby': 'ways-title' }, contents);
  if (result.strategies.length === 1) return box(heading('ways', 'There is one way to run it'), forName(), el('p', null, oneWayText(plan)), cyclesPart(result, ownUse));
  const longest = Math.max(...result.strategies.map((way) => quote.strategies[way].annualSavings));
  const order = [...result.strategies].sort((a, b) => comparedSavings(quote, quote.strategies[b]) - comparedSavings(quote, quote.strategies[a]) || (b === quote.best) - (a === quote.best));
  const { ranges, without, over, text } = describeBest(quote, result.strategies);
  const isEarly = anyEarly(quote);
  return box(sectionHead({
    id: 'ways', title: 'How you run it matters',
    about: [forName(), el('p', null, `Many batteries let you choose. ${text}${tried ? ` Payback and the amounts at the end of the warranty are at ${money(quote.price, symbol)}, not the price you were quoted.` : ''}`)]
  }),
    el('div', { class: `card${ranges.size > 0 ? ' has-range' : ''}` }, table({
      label: 'Ways to run the battery', head: ['Way to run it', 'Saved in the first year', 'Yearly bill', 'Paid back', 'At end of warranty'], textual: [1],
      rows: order.map((way) => {
        const figures = quote.strategies[way];
        const range = ranges.get(way);
        const shown = range ? { saved: savingsText(range, symbol), time: capitalise(paybackText(range) ?? paybackShort(figures)) } : { saved: money(figures.annualSavings, symbol), time: paybackShort(figures) };
        const best = way === quote.best && figures.warrantySavings > 0;
        return {
          best, cells: [[el('span', { class: 'name' }, WAYS[way].name, best && el('span', { class: 'plain' }, ` (saves most${over}${without})`)), el('span', { class: 'about' }, describeWay(way, result.baseline))],
            el('div', { class: 'saved-bar' }, el('div', { class: 'chart', 'aria-hidden': 'true', draw: (node, width) => drawSaved(node, width, figures.annualSavings, longest, best ? 'is-supplied' : 'is-stored') }), el('strong', null, shown.saved)),
            money(figures.annualBill, symbol), shown.time, el('div', null, balanceText(quote, figures, symbol), isEarly && el('span', { class: 'about' }, `after ${lengthText(quote, figures)}`))]
        };
      })
    })),
    (chargesFromGrid(quote.best) || without) && bullets([askInstaller()]),
    el('p', { class: 'small muted' }, waysNote(result.strategies.filter(chargesFromGrid), [...ranges.keys()])),
    cyclesPart(result, ownUse));
}
