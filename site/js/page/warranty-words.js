// When a warranty ends, in words: after its years, or sooner if it has a limit on the energy that is reached first.
// `figures` are those of one way of running the battery, as each way has its own end. Left out, they are of the best way.

import { endOf } from '../results.js';
import { groupDigits, warranty, warrantyAdjective } from './format.js';

const bestOf = ({ strategies, best }) => strategies[best];
const oneDecimal = (value) => Number(value.toFixed(1));

export const endsEarly = (quote, figures = bestOf(quote)) => endOf(quote, figures) < quote.warrantyYears;

// "10 years", or "about 7.4 years" if it ends early.
export function lengthText(quote, figures = bestOf(quote)) {
  if (!endsEarly(quote, figures)) return warranty(quote.warrantyYears);
  const years = oneDecimal(endOf(quote, figures));
  if (years < 1) return 'less than a year';
  return years >= quote.warrantyYears ? `just under ${warranty(quote.warrantyYears)}` : `about ${warranty(years)}`;
}

// "its 10-year warranty", or "its warranty" if it ends early, as it does not get to its years then.
export const termText = (quote) => (endsEarly(quote) ? 'its warranty' : `its ${warrantyAdjective(quote.warrantyYears)} warranty`);

// An amount of energy in kWh, as "30 MWh", or in kWh below 1 MWh.
export function energyText(kwh) {
  const mwh = kwh / 1000;
  if (mwh < 0.9995) return `${groupDigits(kwh)}\u00A0kWh`;
  return `${mwh < 1000 ? Number(mwh.toFixed(mwh < 10 ? 2 : 1)) : groupDigits(mwh)}\u00A0MWh`;
}

// The limit as it was typed, whatever its size.
export const limitText = ({ warrantyEnergy }) => `${Number((warrantyEnergy / 1000).toFixed(6))}\u00A0MWh`;

const reached = (quote) => `when the battery has given out the ${limitText(quote)} that the warranty covers.`;

// Said wherever the end is used, or null if the warranty lasts for its years. `whose` is "Its warranty" or "The warranty of “A”".
export const earlyText = (quote, whose = 'Its warranty') => (endsEarly(quote) ? `${whose} would end after ${lengthText(quote)}, ${reached(quote)}` : null);

// The same for a perfect forecast, if its warranty ends at another time than without one.
export function earlyWithForecast(quote, cautious, better) {
  if (lengthText(quote, better) === lengthText(quote, cautious)) return null;
  return endsEarly(quote, better) ? `With the better figures, the warranty would end after ${lengthText(quote, better)}, ${reached(quote)}`
    : `With the better figures, the warranty would last its ${lengthText(quote, better)}.`;
}

// Whether any of the ways of a quote ends its warranty early. With a forecast none ends sooner than without one.
export const anyEarly = (quote) => Object.values(quote.strategies).some((figures) => endsEarly(quote, figures));
