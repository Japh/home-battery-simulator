// What grid charging could save with a perfect forecast, in words. docs/METHOD.md, section 9.

import { kindOf } from '../verdict.js';
import { capitalise, money, payback, shownDollars } from './format.js';

// How much more a forecast has to save in a year to be worth showing: this many dollars, and this share of what is saved without.
const LEAST = 10;
const SHARE = 0.02;

// What a quote saves when it is run in one `way`, against grid charging with a perfect forecast: { cautious, better, kind },
// or null if that is about the same. `kind` is the verdict with the forecast if it is another one, or null.
export function forecastRange(quote, way = quote.best) {
  const cautious = quote.strategies[way];
  const better = quote.strategies.grid?.forecast;
  if (!better) return null;
  const more = better.annualSavings - cautious.annualSavings;
  const kind = kindOf(quote, better);
  const isOther = kind !== kindOf(quote, cautious) && shownDollars(better.annualSavings) > shownDollars(cautious.annualSavings);
  if (!isOther && more < Math.max(LEAST, Math.abs(cautious.annualSavings) * SHARE)) return null;
  return { cautious, better, kind: isOther ? kind : null };
}

// "$640 to $710", with a minus sign for what is added to the bills.
export const savingsText = ({ cautious, better }, symbol) => `${money(cautious.annualSavings, symbol)} to ${money(better.annualSavings, symbol)}`;

const unitless = (text) => text.replace(/\u00A0years?$/, '');
const isPlain = (years) => years >= 0.95 && years <= 25;

// "7.9 to 8.6 years", the better one first, or null where both are never or look the same.
export function paybackText({ cautious: { payback: late }, better: { payback: soon } }) {
  if (soon === null || (late !== null && payback(soon) === payback(late))) return null;
  if (late === null) return `never, or ${payback(soon)}`;
  return `${isPlain(soon) ? unitless(payback(soon)) : payback(soon)} to ${payback(late)}`;
}

function savesText({ cautious, better }, symbol) {
  const [low, high] = [cautious, better].map(({ annualSavings }) => shownDollars(annualSavings));
  const text = (value) => money(Math.abs(value), symbol);
  if (low >= 0) return `save ${text(low)} to ${text(high)} in the first year`;
  if (high > 0) return `do anything from adding ${text(low)} to your bills to saving ${text(high)} in the first year`;
  return `add ${text(high)} to ${text(low)} to your bills in the first year`;
}

// What another verdict comes to, for one battery or, with `many`, for more. `would` is for all but a verdict that is too close to call.
const KINDS = {
  'pays-back': (would, many) => `${would}${would.includes('probably') ? '' : ' clearly'} pay for ${many ? 'themselves before their warranties end' : 'itself before its warranty ends'}.`,
  'too-close': (would) => `${would.replace(' probably', '')} be too close to call.`,
  'does-not-pay-back': (would, many) => `${would} lower your bills, but not by enough to pay for ${many ? 'themselves before their warranties end' : 'itself before its warranty ends'}.`
};
export const kindText = (kind, who, would, many = false) => `${who} ${KINDS[kind](would, many)}`;

// The range in sentences: first the other verdict, if there is one. `it` is what to call the battery, and `brief` is for a
// place where the better figures have been explained.
export function describeRange(range, { it, would, symbol, brief = false }) {
  const { cautious, better, kind } = range;
  const time = paybackText(range);
  const pays = time === null ? '' : cautious.payback === null ? `, and pay for itself in ${payback(better.payback)} at best` : `, and pay for itself in ${time}`;
  const [figures, need, are] = time === null ? ['figure', 'needs', 'is'] : ['figures', 'need', 'are'];
  return [
    kind && `With a perfect forecast, ${kindText(kind, it, would)}`,
    `${capitalise(it)} ${would} ${savesText(range, symbol)}${pays}.`,
    brief ? `The better ${figures} ${need} grid charging and a perfect forecast.`
      : `The better ${figures} ${are} about the most that grid charging could save with a perfect forecast of your use and solar, if stored power is kept for the highest rate.`
  ].filter(Boolean);
}

// Said once on the page, and `several` is for more than one quote.
export const cautiousNote = (several) => `The ${several ? 'order of the quotes, the charts and the tables' : 'charts and tables'} use the more cautious figures. A real battery could do worse than those too, and one run in another way could save more than the better figures.`;
