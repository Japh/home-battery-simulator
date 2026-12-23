// The right-hand side: help before there is an answer, and the report after. `app` is described in main.js.

import { drawBill, drawCoverage, drawDay, drawMonths, hourAt } from './charts.js';
import { el, unbroken } from './dom.js';
import { currencyOf, dateTime, groupDigits, money, MONTHS, percent } from './format.js';
import { bullets, disclosure, selectField, table } from './forms.js';
import { longestGaps, monthShares } from './meter-entry.js';
import { centsText } from './plan-entry.js';
import { assumptions, quoteTexts } from './quote-entry.js';
import {
  billMonths, dataNotes, dayFigures, describeHour, describePoorMonths, describeQuality, gapLength, hasCredit, hourText, isWholeMonth, lessBought, monthlySavings, startingDays
} from './report-data.js';
import { timeZone } from '../time.js';
import { askInstaller, balanceText, describeBigger, describeWay, KIND_NAMES, oneWayText, paybackShort, WAYS } from './verdict-words.js';

const section = (id, title, ...contents) => el('section', { id, 'aria-labelledby': `${id}-title` }, el('h2', { id: `${id}-title` }, title), contents);

const HELP = {
  file: () => section('help-file', 'Get your meter file',
    el('p', null, 'Ask your electricity retailer, or the company that runs your local power network, for your interval meter data. Some let you download it when you sign in.'),
    bullets(['Ask for the last 12 months or more. The answer needs every season.', 'Ask for the NEM12 format. It is the standard format for Australian meter data.',
      'You need a meter that records use at least every hour, usually called a smart meter.'])),
  quote: () => section('help-quote', 'What to look for on a quote',
    el('p', null, 'You need four things: the installed price after rebates, the usable capacity in kWh, the continuous power in kW, and the battery warranty in years. If any are missing, ask the installer.')),
  find: () => section('help-find', 'What you will find out',
    el('p', null, 'The simulator replays your past usage with the quoted battery in place, interval by interval. It shows:'),
    bullets(['whether the battery pays for itself before its warranty ends', 'the most you could pay for it and still break even', 'your yearly bill with and without it']))
};

const leavesOut = () => section('leaves-out', 'What this leaves out',
  el('p', null, 'Any of these could change the answer.'),
  bullets(['Demand charges, which are based on your highest use in a short time.', 'Rates that rise or fall once you use a certain amount.',
    'Plans that follow the wholesale price.', 'Feed-in rates that change by time of day.', 'Payments for joining a virtual power plant.',
    'Quotes that include new solar panels.', 'Warranties that end early after a set amount of use.', 'Separately metered circuits, such as off-peak hot water.',
    'Price rises, interest, and any value after the warranty ends.', 'Backup power in a blackout.', 'Short peaks inside each reading, which the meter does not show.']));

function assumes({ state, derived }) {
  const { efficiency, wear } = assumptions(state.quotes);
  return section('assumes', 'What this assumes', bullets([
    'Your future use and solar are like the past.', 'Your rates stay the same.', `The battery returns ${efficiency} of the power put into it.`,
    `Savings fall by ${wear} each year as the battery wears.`, ...(derived.meter.exam?.quality?.missingMinutes > 0 ? ['Missing readings are spread evenly through each month.'] : [])
  ]));
}

function comparison(app, { quotes, words }, symbol, chosen) {
  const warranties = new Set(quotes.map(({ warrantyYears }) => warrantyYears));
  const bigger = describeBigger(quotes, symbol);
  return section('compared', 'Your quotes compared',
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
    selectField({
      id: 'details-for', label: 'Show details for', value: chosen.id, options: quotes.map(({ id, name }) => [id, name]),
      change: (quoteId) => app.look({ quoteId })
    }));
}

function yearlyBill(app, { result }, symbol, quote, forName) {
  const figures = quote.strategies[quote.best];
  const bills = [result.baseline.annualBill, figures.annualBill];
  const scale = { low: Math.min(...bills, 0), high: Math.max(...bills, 0), symbol };
  const bar = (name, value, kind) => [el('dt', null, name), el('dd', null,
    el('div', { class: 'chart', role: 'img', 'aria-label': money(value, symbol), draw: (node, width) => drawBill(node, width, { value, name: kind, ...scale }) }))];
  const separate = app.derived.meter.separate > 0 || app.state.file.converted?.separateRows > 0;
  return section('bill', 'Your yearly bill', forName(), el('p', null, lessBought(result, figures)),
    el('dl', { class: 'bills' }, bar('Without battery', bills[0], 'without'), bar('With battery', bills[1], 'with')),
    el('p', { class: 'small muted' }, `Includes the daily supply charge. Uses the rates you entered, not the rates you paid at the time.${separate ? ' Leaves out your separately metered circuits.' : ''}`));
}

function ways({ result, inputs: { plan } }, symbol, quote, forName) {
  if (result.strategies.length === 1) {
    return section('ways', 'Ways to run the battery', forName(), el('p', null, oneWayText(plan)));
  }
  return section('ways', 'Ways to run the battery', forName(),
    el('p', null, 'Many batteries let you choose how they run. The answer uses the way that saves the most.'),
    table({
      label: 'Ways to run the battery', head: ['Way to run it', 'Yearly bill', 'Saves in year 1', 'Payback', 'At end of warranty'],
      rows: result.strategies.map((way) => {
        const figures = quote.strategies[way];
        const best = way === quote.best && figures.annualSavings > 0;
        return {
          best, cells: [[el('span', { class: 'name' }, WAYS[way].name, best && [' ', el('span', { class: 'tag' }, 'Saves most')]), el('span', { class: 'about' }, describeWay(way, result.baseline))],
            money(figures.annualBill, symbol), money(figures.annualSavings, symbol), paybackShort(figures), balanceText(quote, figures, symbol)]
        };
      })
    }),
    quote.best === 'grid' && el('p', null, askInstaller()),
    el('p', { class: 'small muted' }, 'Grid charging follows a fixed rule: it fills the battery before every highest-rate period, whatever solar is coming. A smarter schedule could save more.'));
}

function months({ state: { view: { monthly } }, look }, { result }, symbol, quote, forName) {
  const figures = quote.strategies[quote.best];
  const list = monthlySavings(result, figures);
  if (list[0].without === null) return null;
  const estimated = list.some((month) => month.estimated);
  const isBills = monthly === 'bills';
  return section('months', 'Bills and savings through the year', forName(),
    el('div', { class: 'filters' }, selectField({
      id: 'months-show', label: 'Show', value: monthly, options: [['bills', 'Bills'], ['savings', 'Savings']], change: (value) => look({ monthly: value })
    })),
    el('p', null, isBills ? `Your bill in each month of a typical year, including the daily supply charge.${hasCredit(list) ? ` A bill below ${symbol}0 is a credit.` : ''}`
      : 'Savings in each month of a typical year, before wear.'),
    isBills && el('p', { class: 'key', 'aria-hidden': 'true' }, el('span', null, el('i', { class: 'swatch without' }), 'Without battery'), el('span', null, el('i', { class: 'swatch with' }), 'With battery')),
    el('div', {
      class: 'chart', role: 'img', 'aria-label': `${isBills ? 'Bills in each month, with and without the battery' : 'Savings in each month'}. The figures are in the table below.`,
      draw: (node, width) => drawMonths(node, width, list, symbol, monthly)
    }),
    estimated && el('p', { class: 'small muted' }, 'Months with a dashed outline are estimated from the months on either side.'),
    disclosure('months-table', 'Show as a table', table({
      label: 'Bills and savings in each month', stacked: false, head: ['Month', 'Bill without', 'Bill with', 'Saved'],
      rows: list.map(({ month, without, withBattery, saved, estimated: isEstimated }) =>
        [`${MONTHS[month - 1]}${isEstimated ? ' (estimated)' : ''}`, money(without, symbol), money(withBattery, symbol), money(saved, symbol)]),
      foot: ['Total', money(result.baseline.annualBill, symbol), money(figures.annualBill, symbol), money(figures.annualSavings, symbol)]
    })));
}

function typicalDay(app, answer, quote, forName) {
  const { view, plan: { currency } } = app.state;
  const { plan } = answer.inputs;
  const days = view.days ?? startingDays(plan);
  const { month, flow } = view;
  const figures = dayFigures(answer, quote, { month, days, flow });
  const rateName = (rate) => centsText(rate, currency);
  const words = (hour) => describeHour(figures, hour, flow, rateName);
  const verb = flow === 'import' ? 'bought' : 'sent';
  const hour = view.hour ?? figures.peak;

  // Moving through the hours changes only the chart, not the rest of the page.
  function show(node, next) {
    if (next === view.hour) return;
    view.hour = next;
    node.setAttribute('aria-valuenow', String(next));
    node.setAttribute('aria-valuetext', words(next));
    document.getElementById('day-readout').textContent = words(next);
    node.handlers.draw(node, node.clientWidth);
  }
  const KEYS = { ArrowLeft: (at) => at - 1, ArrowDown: (at) => at - 1, ArrowRight: (at) => at + 1, ArrowUp: (at) => at + 1, PageDown: (at) => at - 3, PageUp: (at) => at + 3, Home: () => 0, End: () => 23 };
  const point = (event) => show(event.currentTarget, hourAt(event.currentTarget, event.clientX));

  const none = figures.without.every((value) => value === null);
  return section('day', 'A typical day', forName(), el('p', null, `Average power ${flow === 'import' ? 'bought from' : 'sent to'} the grid in each hour.`),
    el('div', { class: 'filters' },
      selectField({
        id: 'day-month', label: 'Time of year', value: month ?? 0, options: [[0, 'All year'], ...MONTHS.map((name, m) => [m + 1, name])],
        change: (value) => app.look({ month: Number(value) || null, hour: null })
      }),
      selectField({
        id: 'day-days', label: 'Days', value: days, options: [['all', 'Every day'], ['weekdays', 'Monday to Friday'], ['weekends', 'Saturday and Sunday']],
        change: (value) => app.look({ days: value, hour: null })
      }),
      selectField({
        id: 'day-flow', label: 'Show', value: flow, options: [['import', 'Power bought'], ['export', 'Power sent']],
        change: (value) => app.look({ flow: value, hour: null })
      })),
    none ? el('p', null, 'There is no data for this choice.') : [
      el('p', { class: 'key', 'aria-hidden': 'true' }, el('span', null, el('i', { class: 'swatch dashes' }), 'Without battery'), el('span', null, el('i', { class: 'swatch solid' }), 'With battery')),
      el('p', { class: 'small muted' }, `kWh ${verb}`),
      el('div', {
        id: 'day-chart', class: 'chart day-chart', tabindex: '0', role: 'slider', 'aria-label': 'Hour of the day', 'aria-valuemin': '0', 'aria-valuemax': '23',
        'aria-valuenow': String(hour), 'aria-valuetext': words(hour), pointermove: point, pointerdown: point,
        keydown(event) {
          if (!Object.hasOwn(KEYS, event.key)) return;
          event.preventDefault();
          show(event.currentTarget, Math.min(23, Math.max(0, KEYS[event.key](view.hour ?? figures.peak))));
        },
        draw: (node, width) => drawDay(node, width, { figures, hour: view.hour ?? figures.peak, rateName })
      }),
      el('p', { class: 'readout', id: 'day-readout' }, words(hour)),
      disclosure('day-table', 'Show as a table', table({
        label: `Average kWh ${verb} in each hour`, stacked: false, head: ['Hour', 'Without battery', 'With battery'],
        rows: figures.without.map((value, at) => [hourText(at), value === null ? 'No data' : value.toFixed(2), value === null ? 'No data' : figures.withBattery[at].toFixed(2)])
      }))
    ]);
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
  return section('quality', 'How good is your data?',
    el('p', null, el('strong', null, quotes[0].verdict.doubtful ? 'Good enough for a rough answer.' : 'Good enough for an answer.'), ` ${describeQuality(exam)}`),
    notes.length > 0 && bullets(notes), exam.coverage.missingMinutes > 0 && coverage(exam), actualMonths(exam));
}

function answerReport(app) {
  const { currency } = app.state.plan;
  const { symbol } = currencyOf(currency);
  const answer = { ...app.answer(), inputs: app.derived.answer.inputs };
  const { quotes, words } = answer;
  const quote = quotes.find(({ id }) => id === app.state.view.quoteId) ?? words.featured;
  const several = quotes.length > 1;
  const forName = () => several && el('p', { class: 'muted' }, unbroken(quoteTexts(quote.name).figures));
  return [
    several && comparison(app, answer, symbol, quote), yearlyBill(app, answer, symbol, quote, forName), ways(answer, symbol, quote, forName),
    months(app, answer, symbol, quote, forName), typicalDay(app, app.derived.answer, quote, forName), quality(app, answer)
  ];
}

function cannotReport({ state, derived: { meter } }) {
  const { exam } = meter;
  const notes = dataNotes(meter, state.file.data.issues, [], state.file.converted?.warnings);
  const known = notes.length > 0 && section('notes', 'About your file', bullets(notes));
  if (exam.exportMissing) return known;
  return [
    section('missing', 'What is missing', coverage(exam)), known,
    section('why', 'Why there are no savings shown',
      el('p', null, 'A missing reading could be a day of heavy use or a day away from home. With this many missing, any figure here could be badly wrong.'))
  ];
}

export function reportContents(app) {
  const { state: { asked }, derived: { kind } } = app;
  const last = [leavesOut(), assumes(app)];
  if (kind === 'answer') return [answerReport(app), last];
  if (kind === 'cannot') return [cannotReport(app), last];
  if (kind === 'working') return last;
  return [!asked && HELP.file(), HELP.quote(), !asked && HELP.find(), last];
}
