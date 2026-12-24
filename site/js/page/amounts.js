// Reading the numbers people type. A decimal point is moved in the text itself, so that 31.4 cents
// is exactly 0.314 dollars.

const UNITS = {
  cents: /^(c|¢|cents?|p|pence)?( ?(\/|per|a) ?(kwh|day))?$/i,
  money: /^$/,
  kwh: /^(kwh)?$/i,
  mwh: /^(mwh)?$/i,
  kw: /^(kw)?$/i,
  years: /^(years?|yrs?|y)?$/i,
  watts: /^(w|watts?)?$/i,
  percent: /^(%|percent|per cent)?$/i
};

// { state: 'empty' }, { state: 'bad' } or { state: 'ok', digits, value, symbol }. `digits` is plain, such
// as "-1234.5"; `symbol` says whether it had a currency symbol in front.
export function readAmount(text, unit) {
  const plain = text.replace(/[\s\u00A0]+/g, ' ').trim();
  if (plain === '') return { state: 'empty' };
  const [found, minus, symbol, moreMinus, number, rest] = /^([-−]?) ?([$£€]?) ?([-−]?) ?([\d., ]*\d\.?|\d*\.\d+) ?(.*)$/.exec(plain) ?? [];
  if (found === undefined || (minus && moreMinus) || !UNITS[unit].test(rest)) return { state: 'bad' };
  const isGrouped = /^[1-9]\d{0,2}([, ]\d{3})+(\.\d*)?$/.test(number);
  if (!isGrouped && !/^(\d+\.?\d*|\.\d+)$/.test(number)) return { state: 'bad' };
  if (symbol && !['cents', 'money'].includes(unit)) return { state: 'bad' };
  const digits = (minus || moreMinus ? '-' : '') + number.replace(/[, ]/g, '');
  return { state: 'ok', digits, value: Number(digits) + 0, symbol: symbol !== '' };
}

// Moves the decimal point of a number's text: "31.4" by -2 is "0.314".
export function shiftPoint(digits, places) {
  const sign = digits.startsWith('-') ? '-' : '';
  const [whole, fraction = ''] = digits.replace('-', '').split('.');
  const zeros = '0'.repeat(Math.abs(places));
  const all = `${zeros}${whole}${fraction}${zeros}`;
  const point = zeros.length + whole.length + places;
  const left = all.slice(0, point).replace(/^0+(?=\d)/, '') || '0';
  const right = all.slice(point).replace(/0+$/, '');
  return sign + left + (right ? `.${right}` : '');
}

// 31.4 cents to 0.314 dollars, and 88% to 0.88.
export const hundredth = (digits) => Number(shiftPoint(digits, -2));

const LIMITS = {
  rate: { unit: 'cents', most: 200, tooMuch: ({ cents }) => `Enter 200 ${cents} or less. If your bill says 31.5c, enter 31.5.` },
  feedIn: { unit: 'cents', most: 200, tooMuch: ({ cents }) => `Enter 200 ${cents} or less.` },
  supply: { unit: 'cents', most: 1000, tooMuch: ({ cents }) => `Enter 1,000 ${cents} or less.` },
  price: { unit: 'money', positive: true, most: 200000, example: '9,500', tooMuch: ({ symbol }) => `Enter ${symbol}200,000 or less.` },
  capacity: { unit: 'kwh', positive: true, most: 200, example: '9.6', tooMuch: () => 'Enter 200 kWh or less. If the quote says Wh, divide by 1,000.' },
  power: { unit: 'kw', positive: true, most: 100, example: '5', tooMuch: () => 'Enter 100 kW or less. If the quote says watts, divide by 1,000.' },
  warranty: { unit: 'years', least: 1, most: 30, example: '10', outside: 'Enter 1 to 30 years.' },
  energy: { unit: 'mwh', least: 0.1, most: 2000, example: '30', outside: 'Enter 0.1 to 2,000 MWh. If the warranty says kWh, divide by 1,000.' },
  efficiency: { unit: 'percent', least: 50, most: 100, example: '88', outside: 'Enter 50 to 100.' },
  wear: { unit: 'percent', least: 0, most: 20, example: '2.5', outside: 'Enter 0 to 20.' },
  ownUse: { unit: 'watts', least: 0, most: 1000, example: '20', outside: 'Enter 0 to 1,000 W.' },
  reserve: { unit: 'percent', least: 0, most: 100, example: '20', outside: 'Enter 0 to 100.' }
};

// Checks one number. `label` is the field's name in lower case. The result has `value` in dollars, kWh,
// MWh, kW, years, watts or a share from 0 to 1; or `problem`, the text to show, and `link`, a short form of it that
// makes sense away from the field. `note` is advice that does not stop anything.
export function checkAmount(text, kind, label, currency) {
  const { unit, positive, least, most, example = '31.5', outside, tooMuch } = LIMITS[kind];
  const amount = readAmount(text, unit);
  const wrong = (problem, link = `Check the ${label}`) => ({ problem, link });
  if (amount.state === 'empty') return wrong(`Enter the ${label}.`, `Enter the ${label}`);
  if (amount.state === 'bad') return wrong(`Enter a number, such as ${example}.`);
  const { digits, value } = amount;
  if (outside) {
    if (value < least || value > most) return wrong(outside);
    return { value: unit === 'percent' ? hundredth(digits) : value };
  }
  if (value < 0 || (positive && value === 0)) return wrong(positive ? 'Enter more than 0.' : 'Enter 0 or more.');
  if (unit !== 'cents') return value > most ? wrong(tooMuch(currency)) : { value };

  const { symbol, cents } = currency;
  const inCents = shiftPoint(digits, 2);
  if (amount.symbol && value > 0) {
    return wrong(Number(inCents) <= most ? `Enter this in ${cents}. If your bill says ${symbol}${digits}, enter ${inCents}.`
      : `Enter this in ${cents}, without the ${symbol} sign.`, `Enter the ${label} in ${cents}`);
  }
  if (kind === 'rate' && value > 0 && value < 1) {
    return wrong(`Enter this in ${cents}. If your bill says ${symbol}${digits}, enter ${inCents}.`, `Enter the ${label} in ${cents}`);
  }
  if (value > most) return wrong(tooMuch(currency));
  const result = { value: hundredth(digits) };
  if (kind === 'feedIn' && value > 0 && value < 1) {
    result.note = `That is less than one ${cents === 'pence' ? 'penny' : 'cent'}. If your bill says ${symbol}${digits}, enter ${inCents}.`;
  }
  if (kind === 'supply' && value > 0 && value < 10) {
    result.note = `That is less than 10 ${cents} a day. If your bill says ${symbol}${digits}, enter ${inCents}.`;
  }
  return result;
}
