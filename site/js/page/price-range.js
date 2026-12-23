// The prices to try on the answer, and the answer at one of them.

import { atPrice } from '../results.js';
import { describeAnswer, rankQuotes } from './verdict-words.js';

const STEPS = 100; // about how many prices there are to choose from

const shown = (price) => Math.round(price);

// The prices of the slider, lowest first: round amounts from half of the lower of the quoted and the break-even price to
// half as much again as the higher, with both of these among them. `breakEven` is null if there is none.
export function pricePoints(price, breakEven) {
  const exact = [price];
  const whole = breakEven === null ? 0 : Math.floor(breakEven + 1e-6);
  if (whole > 0 && whole !== shown(price)) exact.push(whole);
  const [low, high] = [Math.min(...exact) / 2, Math.max(...exact) * 1.5];
  const rough = Math.max((high - low) / STEPS, 1);
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((factor) => factor * size).find((one) => one >= rough * 0.999);
  const points = [];
  for (let i = Math.max(Math.floor(low / step), 1); i <= Math.ceil(high / step); i++) points.push(i * step);
  return [...points.filter((one) => !exact.some((known) => shown(known) === one)), ...exact].sort((a, b) => a - b);
}

// The price being tried in place of the quoted one, or null. It belongs to one answer, so any change of an entry ends it.
export function triedPrice({ state: { view }, derived: { answer } }) {
  return answer && view.price?.key === answer.key ? view.price.value : null;
}

// What app.answer() would give for one quote alone, at another price or, for null, at its own.
export function answerAt({ result, currency }, inputs, price, { id } = result.quotes[0]) {
  const quote = result.quotes.find((one) => one.id === id);
  const moved = { ...result, quotes: [price === null ? quote : atPrice(quote, price, inputs.wear)], ranking: [id] };
  const quotes = rankQuotes(moved);
  return { result: moved, quotes, currency, words: describeAnswer(quotes, moved, inputs, currency, { tried: price !== null }) };
}
