// Step 3: the battery quotes. `app` is described in main.js.

import { el, unbroken } from './dom.js';
import { currencyOf } from './format.js';
import { button, disclosure, facts, textField } from './forms.js';
import { addQuote, ASSUMED, assumptions, isNamed, MOST_QUOTES, NAME_LENGTH, nameInText, quoteName, quoteTexts, removeQuote, summariseQuotes, undoRemove } from './quote-entry.js';

function quoteFields(app, quote, index) {
  const { quotes, plan } = app.state;
  const several = quotes.list.length > 1;
  const name = quoteName(quote, index);
  const { remove } = quoteTexts(name);
  const field = (key, label, rest) => textField({
    id: `quote-${quote.id}-${key}`, label, value: quote[key], error: app.problem(`quote-${quote.id}-${key}`),
    input: (text) => app.edit(() => { quote[key] = text; }), change: () => app.touch(`quote-${quote.id}-${key}`), ...rest
  });
  const fields = [
    several && field('name', 'Name', { wide: true, most: NAME_LENGTH, numeric: false }),
    field('price', 'Installed price', { hint: 'The full price you would pay, after rebates.', before: currencyOf(plan.currency).symbol }),
    field('capacity', 'Usable capacity', { hint: 'How much power it can store and use. This can be less than its total capacity.', unit: 'kWh' }),
    field('power', 'Power limit', { hint: 'The most the whole system can charge or supply at once. Look for “continuous power”.', unit: 'kW' }),
    field('warranty', 'Warranty', { unit: 'years' }),
    several && button(remove, () => app.remove('quotes-undo', nameInText(name), () => removeQuote(quotes, quote.id)), { kind: 'link' })
  ];
  const id = `quote-${quote.id}`;
  return several ? el('fieldset', { class: 'stack rule', id }, el('legend', { class: 'heading' }, name), fields) : el('div', { class: 'stack', id }, fields);
}

function assumptionFields(app) {
  const { quotes } = app.state;
  const now = assumptions(quotes);
  const field = (key, label, hint) => textField({
    id: `quotes-${key}`, label, hint, value: quotes[key], unit: '%', error: app.problem(`quotes-${key}`),
    input: (text) => app.edit(() => { quotes[key] = text; }), change: () => app.touch(`quotes-${key}`)
  });
  return disclosure('quotes-assumptions', `Assumptions: ${now.efficiency} efficiency, ${now.wear} wear a year`,
    field('efficiency', 'Round-trip efficiency', 'The share of stored power you get back. 88% is an assumption. Use the figure on the quote if it has one.'),
    field('wear', 'Wear each year', 'How much less the battery saves each year as it ages. 2.5% is an assumption.'),
    (now.efficiencyChanged || now.wearChanged) && button('Reset to assumptions', () => {
      app.edit(() => Object.assign(quotes, ASSUMED));
      app.focus('quotes-efficiency');
    }, { kind: 'link' }));
}

export function quotesForm(app) {
  const { quotes } = app.state;
  const { removed } = quotes;
  const texts = removed && quoteTexts(quoteName(removed.quote, removed.index));
  return el('div', { class: 'stack' },
    el('p', { class: 'small muted' }, 'If a quote has several batteries, enter the whole system: the total usable capacity, and the continuous power of all of it together. Power does not always rise with each battery, because some share one inverter.'),
    quotes.list.map((quote, index) => quoteFields(app, quote, index)),
    removed && el('p', null, unbroken(texts.removed), ' ', button('Undo', () => {
      app.edit(() => undoRemove(quotes));
      app.focus(`quote-${removed.quote.id}-price`);
    }, { kind: 'link', id: 'quotes-undo', 'aria-label': texts.undo })),
    quotes.list.length < MOST_QUOTES ? button('Add another quote', () => {
      let quote;
      app.edit(() => { quote = addQuote(quotes); });
      app.focus(`quote-${quote.id}-price`);
    }, { kind: 'full', id: 'quotes-add' }) : el('p', { class: 'small' }, `You can compare up to ${MOST_QUOTES} quotes.`),
    assumptionFields(app));
}

export function quotesSummary(app) {
  const { quotes, plan } = app.state;
  return facts(summariseQuotes(quotes, plan.currency, { named: isNamed(quotes.list[0].name) }));
}
