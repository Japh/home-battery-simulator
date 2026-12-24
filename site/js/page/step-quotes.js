// The third step: the battery quotes. `app` is described in main.js.

import { checkAmount } from './amounts.js';
import { el, unbroken } from './dom.js';
import { currencyOf } from './format.js';
import { button, disclosure, textField } from './forms.js';
import { addQuote, ASSUMED, assumptions, MOST_QUOTES, NAME_LENGTH, nameInText, quoteName, quoteTexts, removeQuote, undoRemove } from './quote-entry.js';
import { sizeCard } from './size-chart.js';
import { stepPage } from './step-frame.js';
import { limitText } from './warranty-words.js';

function quoteFields(app, quote, index) {
  const { quotes, plan } = app.state;
  const several = quotes.list.length > 1;
  const name = quoteName(quote, index);
  const { remove } = quoteTexts(name);
  const field = (key, label, rest) => textField({
    id: `quote-${quote.id}-${key}`, label, value: quote[key], error: app.problem(`quote-${quote.id}-${key}`),
    input: (text) => app.edit(() => { quote[key] = text; }), change: () => app.touch(`quote-${quote.id}-${key}`), ...rest
  });
  const four = el('div', { class: 'four' },
    field('price', 'Installed price', { hint: 'The full price, after rebates.', before: currencyOf(plan.currency).symbol, big: true }),
    field('warranty', 'Warranty', { hint: 'For the battery itself.', unit: 'years', big: true }),
    field('capacity', 'Usable capacity', { hint: 'How much it can store and use.', unit: 'kWh', big: true }),
    field('power', 'Power limit', { hint: 'Look for “continuous power”.', unit: 'kW', big: true }));
  const { value: most } = checkAmount(quote.energy, 'energy', '');
  const limit = disclosure(`quote-${quote.id}-more`, most === undefined ? 'Does the warranty also limit energy? (optional)' : `Energy limit of the warranty: ${limitText({ warrantyEnergy: most * 1000 })}`,
    field('energy', 'Energy limit', {
      hint: 'Some warranties end early once the battery has given out a set amount of energy. Look for “throughput” in the warranty, and check how it is measured. This counts the energy the battery gives out. Leave it blank if there is no limit.',
      unit: 'MWh'
    }));
  const id = `quote-${quote.id}`;
  if (!several) return el('div', { id, class: 'stack' }, four, limit);
  return el('fieldset', { class: 'card stack', id }, el('legend', { class: 'heading' }, name),
    field('name', 'Name', { wide: true, most: NAME_LENGTH, numeric: false }), four, limit,
    button(remove, () => app.remove('quotes-undo', nameInText(name), () => removeQuote(quotes, quote.id)), { kind: 'link' }));
}

function assumptionFields(app) {
  const { quotes } = app.state;
  const now = assumptions(quotes);
  const field = (key, label, hint, unit = '%') => textField({
    id: `quotes-${key}`, label, hint, value: quotes[key], unit, error: app.problem(`quotes-${key}`),
    input: (text) => app.edit(() => { quotes[key] = text; }), change: () => app.touch(`quotes-${key}`)
  });
  return disclosure('quotes-assumptions', `Assumptions: ${now.efficiency} efficiency, ${now.wear} wear a year, ${now.ownUse} to run itself${now.reserveChanged ? `, ${now.reserve} kept for blackouts` : ''}`,
    field('efficiency', 'Round-trip efficiency', 'The share of stored power you get back. 88% is an assumption. Use the figure on the quote if it has one.'),
    field('wear', 'Wear each year', 'How much less the battery holds each year as it ages. 2.5% is an assumption.'),
    field('ownUse', 'Power it uses itself', `What the battery and its electronics use to stay on, day and night. ${ASSUMED.ownUse} W is an assumption.`, 'W'),
    field('reserve', 'Kept for blackouts', 'The share of the battery that is never used from day to day. Check your quote or the app, as some batteries come set to 20%.'),
    (now.efficiencyChanged || now.wearChanged || now.ownUseChanged || now.reserveChanged) && button('Reset to assumptions', () => {
      app.edit(() => Object.assign(quotes, ASSUMED));
      app.focus('quotes-efficiency');
    }, { kind: 'link' }));
}

function addQuoteButton(app) {
  const { quotes } = app.state;
  return quotes.list.length < MOST_QUOTES && button('Add another quote', () => {
    let quote;
    app.edit(() => { quote = addQuote(quotes); });
    app.focus(`quote-${quote.id}-price`);
  }, { id: 'quotes-add' });
}

export function quotesStep(app) {
  const { quotes } = app.state;
  const { removed } = quotes;
  const texts = removed && quoteTexts(quoteName(removed.quote, removed.index));
  return stepPage(app, 'quotes', {
    title: 'What have you been quoted?', intro: 'These four things should be on the quote. If any are missing, ask the installer.', beside: addQuoteButton(app), aside: sizeCard(app)
  },
  el('div', { class: 'quote-list' }, quotes.list.map((quote, index) => quoteFields(app, quote, index))),
  removed && el('p', null, unbroken(texts.removed), ' ', button('Undo', () => {
    app.edit(() => undoRemove(quotes));
    app.focus(`quote-${removed.quote.id}-price`);
  }, { kind: 'link', id: 'quotes-undo', 'aria-label': texts.undo })),
  el('p', { class: 'small' }, 'Quoted several batteries as one system? Enter the whole system: total usable capacity, and the continuous power of all of it together. Power does not always rise with each battery, because some share one inverter.'),
  quotes.list.length >= MOST_QUOTES && el('p', null, `You can compare up to ${MOST_QUOTES} quotes.`),
  el('div', { class: 'assumed' }, assumptionFields(app)));
}
