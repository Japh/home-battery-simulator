// What grid charging could save with a perfect forecast, in words. docs/METHOD.md, section 9.

import { chargesFromGrid } from '../battery.js';
import { comparedSavings } from '../results.js';
import { kindOf } from '../verdict.js';
import { capitalise, money, payback, shownDollars } from './format.js';
import { earlyWithForecast } from './warranty-words.js';

// How much more a forecast has to save in a year to be worth showing: this many dollars, and this share of what is saved without.
const LEAST = 10;
const SHARE = 0.02;

// The way with grid charging that saves the most over the warranty with a perfect forecast, as { way, figures }, or null if no forecast helps.
export function bestForecast(quote) {
  const { strategies } = quote;
  let most = null;
  for (const way of Object.keys(strategies).filter(chargesFromGrid)) {
    const figures = strategies[way].forecast;
    if (figures && (most === null || comparedSavings(quote, figures) > comparedSavings(quote, most.figures))) most = { way, figures };
  }
  return most;
}

// What a quote saves against what it could with a perfect forecast: { quote, cautious, better, way, kind }, or null if that is about the
// same. For the quote as a whole that is the best way without against the best `way` with a forecast, and for one `of` its ways
// with grid charging it is that way without and with. `kind` is the verdict with the forecast if it is another one, or null.
export function forecastRange(quote, of = null) {
  const cautious = quote.strategies[of ?? quote.best];
  const { way, figures: better } = (of === null ? bestForecast(quote) : { way: of, figures: quote.strategies[of].forecast }) ?? {};
  if (!better || comparedSavings(quote, better) < comparedSavings(quote, cautious) || (better.payback ?? Infinity) > (cautious.payback ?? Infinity)) return null;
  const more = better.annualSavings - cautious.annualSavings;
  const kind = kindOf(quote, better);
  const isOther = kind !== kindOf(quote, cautious) && shownDollars(better.annualSavings) > shownDollars(cautious.annualSavings);
  if (!isOther && more < Math.max(LEAST, Math.abs(cautious.annualSavings) * SHARE)) return null;
  return { quote, cautious, better, way, kind: isOther ? kind : null };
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

// When stored power is used in the ways with grid charging.
const USED = { grid: 'kept for the highest rate', 'grid-above-lowest': 'used at every rate above the lowest' };

// The range in sentences: first the other verdict, if there is one. `it` is what to call the battery, and `brief` is for a
// place where the better figures have been explained.
export function describeRange(range, { it, would, symbol, brief = false }) {
  const { quote, cautious, better, way, kind } = range;
  const time = paybackText(range);
  const pays = time === null ? '' : cautious.payback === null ? `, and pay for itself in ${payback(better.payback)} at best` : `, and pay for itself in ${time}`;
  const [figures, need, are] = time === null ? ['figure', 'needs', 'is'] : ['figures', 'need', 'are'];
  return [
    kind && `With a perfect forecast, ${kindText(kind, it, would)}`,
    `${capitalise(it)} ${would} ${savesText(range, symbol)}${pays}.`,
    brief ? `The better ${figures} ${need} grid charging and a perfect forecast.`
      : `The better ${figures} ${are} about the most that grid charging could save with a perfect forecast of your use and solar, if stored power is ${USED[way]}.`,
    earlyWithForecast(quote, cautious, better)
  ].filter(Boolean);
}

// Said once on the page, and `several` is for more than one quote.
export const cautiousNote = (several) => `The ${several ? 'order of the quotes, the charts and the tables' : 'charts and tables'} use the more cautious figures. A real battery could do worse than those too, and one run in another way could save more than the better figures.`;
