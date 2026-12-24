// The battery quotes as they are typed, and the assumptions used for all of them.
// Every problem is { id, text, link }, where id is the field's.

import { checkAmount, readAmount } from './amounts.js';
import { currencyOf, money, warranty } from './format.js';
import { limitText } from './warranty-words.js';

export const MOST_QUOTES = 6;
export const NAME_LENGTH = 40;
export const ASSUMED = { efficiency: '88', wear: '2.5', ownUse: '20', reserve: '0' }; // as typed: %, %, W and %

const newQuote = (id) => ({ id, name: `Quote ${id}`, price: '', capacity: '', power: '', warranty: '', energy: '' });

// `removed` is { quote, index } while the last removal can be undone.
export function newQuotes() {
  return { list: [newQuote(1)], ...ASSUMED, next: 2, removed: null };
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// `isNew` is true for an added quote until it is finished, or until the person tries to go on without finishing
// it. What it lacks before then is not a mistake.
export function addQuote(entry) {
  const quote = { ...newQuote(entry.next), isNew: true };
  while (entry.list.some(({ name }) => sameName(name, quote.name))) quote.name = `Quote ${++entry.next}`;
  entry.next++;
  entry.list.push(quote);
  return quote;
}

export function startJudging(entry) {
  for (const quote of entry.list) quote.isNew = false;
}

// Call after a change, with what is still wrong in the quotes.
export function noticeFinished(entry, problems) {
  for (const quote of entry.list) if (!problems.some(({ id }) => id.startsWith(`quote-${quote.id}-`))) quote.isNew = false;
}

// The quote that a field belongs to, if that quote is new.
export const newQuoteOf = ({ list }, id) => list.find((quote) => quote.isNew && id.startsWith(`quote-${quote.id}-`)) ?? null;

export function removeQuote(entry, id) {
  const index = entry.list.findIndex((quote) => quote.id === id);
  const [quote] = entry.list.splice(index, 1);
  entry.removed = { quote, index };
}

export function undoRemove(entry) {
  const { quote, index } = entry.removed;
  entry.list.splice(index, 0, quote);
  entry.removed = null;
}

export const quoteName = (quote, index) => quote.name.trim() || `Quote ${index + 1}`;
export const isNamed = (name) => !/^quote \d+$/i.test(name);

// A name as part of a sentence or a button. Marks show where a name such as "the big one" starts and ends.
export const nameInText = (name) => (isNamed(name) ? `“${name}”` : name);

export function quoteTexts(name) {
  const it = nameInText(name);
  return { remove: `Remove ${it}`, removed: `${it} removed.`, undo: `Undo removing ${it}`, figures: `These figures are for ${it}.` };
}

const FIELDS = [
  ['price', 'price', 'installed price'], ['capacity', 'capacity', 'usable capacity'],
  ['power', 'power', 'power limit'], ['warranty', 'warranty', 'warranty in years']
];
const OPTIONAL = ['energy', 'energy', 'energy limit of the warranty']; // blank if there is none

// { problems, quotes, efficiency, wear, ownUse, reserve }: quotes are what calculate() takes, or null if there are problems.
export function checkQuoteEntry(entry, currencyId) {
  const currency = currencyOf(currencyId);
  const problems = [];
  const several = entry.list.length > 1;
  const check = (id, text, kind, label) => {
    const { value, problem, link } = checkAmount(text, kind, label, currency);
    if (problem) problems.push({ id, text: problem, link });
    return value;
  };
  const quotes = entry.list.map((quote, index) => {
    const name = quoteName(quote, index);
    const inText = nameInText(name);
    if (several && !quote.name.trim()) {
      problems.push({ id: `quote-${quote.id}-name`, text: 'Name this quote.', link: `Name quote ${index + 1}` });
    } else if (several && entry.list.slice(0, index).some((other) => sameName(other.name, quote.name))) {
      problems.push({ id: `quote-${quote.id}-name`, text: `Two quotes are called ${inText}. Change one.`, link: `Two quotes are called ${inText}` });
    }
    const fields = quote.energy.trim() === '' ? FIELDS : [...FIELDS, OPTIONAL];
    const [price, capacity, power, warrantyYears, energy] = fields.map(([field, kind, label]) => {
      const { problem, value, link } = checkAmount(quote[field], kind, label, currency);
      if (problem) problems.push({ id: `quote-${quote.id}-${field}`, text: problem, link: several ? `${link} for ${inText}` : link });
      return value;
    });
    return { id: String(quote.id), name, price, capacity, power, warrantyYears, warrantyEnergy: energy === undefined ? null : Math.round(energy * 1e6) / 1e3 };
  });
  const efficiency = check('quotes-efficiency', entry.efficiency, 'efficiency', 'round-trip efficiency');
  const wear = check('quotes-wear', entry.wear, 'wear', 'wear each year');
  const ownUse = check('quotes-ownUse', entry.ownUse, 'ownUse', 'power it uses itself');
  const reserve = check('quotes-reserve', entry.reserve, 'reserve', 'share kept for blackouts');
  return { problems, quotes: problems.length > 0 ? null : quotes, efficiency, wear, ownUse, reserve };
}

// The number as typed, without its unit, or null if it is not one.
const digitsOf = (text, unit = 'percent') => readAmount(text, unit).digits ?? null;

export function assumptions(entry) {
  const changed = (field, unit) => digitsOf(entry[field], unit) !== ASSUMED[field];
  return {
    efficiency: `${digitsOf(entry.efficiency) ?? '?'}%`, wear: `${digitsOf(entry.wear) ?? '?'}%`,
    ownUse: `${digitsOf(entry.ownUse, 'watts') ?? '?'}\u00A0W`, reserve: `${digitsOf(entry.reserve) ?? '?'}%`,
    efficiencyChanged: changed('efficiency'), wearChanged: changed('wear'), ownUseChanged: changed('ownUse', 'watts'), reserveChanged: changed('reserve')
  };
}

// Label and value rows for the collapsed step.
export function summariseQuotes(entry, currencyId, { named }) {
  const { symbol } = currencyOf(currencyId);
  const quotes = checkQuoteEntry(entry, currencyId).quotes ?? [];
  if (quotes.length > 1) return quotes.map(({ name, price }) => [name, money(price, symbol)]);
  const { efficiency, wear, ownUse, reserve, efficiencyChanged, wearChanged, ownUseChanged, reserveChanged } = assumptions(entry);
  return quotes.flatMap(({ name, price, capacity, power, warrantyYears, warrantyEnergy }) => [
    [named ? name : 'Price', money(price, symbol)],
    ['Size', `${capacity} kWh, ${power} kW`],
    ['Warranty', `${warranty(warrantyYears)}${warrantyEnergy === null ? '' : ` or ${limitText({ warrantyEnergy })}, whichever is first`}`],
    [efficiencyChanged ? 'Efficiency' : 'Efficiency (assumed)', efficiency],
    [wearChanged ? 'Wear' : 'Wear (assumed)', `${wear} a year`],
    [ownUseChanged ? 'Uses itself' : 'Uses itself (assumed)', ownUse],
    ...(reserveChanged ? [['Kept for blackouts', reserve]] : [])
  ]);
}

// For the button at the top of the answer.
export function quotesInShort(entry, currencyId) {
  const quotes = checkQuoteEntry(entry, currencyId).quotes ?? [];
  return quotes.length === 1 ? `${quotes[0].capacity} kWh, ${quotes[0].power} kW` : `${entry.list.length} quotes`;
}
