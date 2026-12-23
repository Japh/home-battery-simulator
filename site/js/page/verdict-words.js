// The answer in words. docs/METHOD.md, section 9.

import { judge } from '../verdict.js';
import { capitalise, currencyOf, list, money, numberWord, payback, shownDollars, warranty, warrantyAdjective } from './format.js';
import { isNamed, nameInText } from './quote-entry.js';
import { ratesInUse } from './report-data.js';
import { careText } from './words.js';

export const WAYS = {
  any: {
    name: 'Use any time', how: 'set to use stored power any time',
    about: 'Stores spare solar and uses it whenever you need power.'
  },
  highest: {
    name: 'Save for the highest rate', how: 'set to save stored power for the highest rate',
    about: 'Stores spare solar and uses it only when power costs the most.'
  },
  'above-lowest': {
    name: 'Avoid the cheapest rate', how: 'set to avoid using stored power at the cheapest rate',
    about: 'Stores spare solar and uses it at any time except when power is cheapest.'
  },
  grid: {
    name: 'Highest rate, plus grid charging', how: 'set to use stored power at the highest rate and fill up from the grid before it',
    about: 'Stores spare solar, fills up from the grid before each highest-rate period, and is used only when power costs the most.'
  }
};

// Only grid charging can fill a battery in a home that sends nothing to the grid.
export function describeWay(way, { energy }) {
  if (energy.export > 0) return WAYS[way].about;
  return way === 'grid' ? 'Fills up from the grid before each highest-rate period, and is used only when power costs the most.'
    : 'Charges only from solar power that would go to the grid. Your home sends none, so the battery would stay empty.';
}

// What is alike about a plan with no better time to use stored power.
const sameRates = (plan) => (ratesInUse(plan).length === 1 ? 'Your plan has one rate' : 'Your rates change with the season but not within a day');

export const oneWayText = (plan) => `${sameRates(plan)}, so there is only one sensible way to run the battery: use stored power whenever you need it.`;

export const askInstaller = (battery = 'this battery') => `Ask the installer whether ${battery} and your plan allow charging from the grid.`;
export const NOT_ADVICE = 'This is an estimate from past usage, not financial advice.';

export const KIND_NAMES = {
  'pays-back': 'Pays for itself', 'too-close': 'Too close to call', 'does-not-pay-back': 'Does not pay for itself', 'does-not-save': 'Does not save'
};

// Quotes with their verdicts, in ranked order. `named` is false for a single quote nobody has named.
export function rankQuotes({ quotes, ranking, dataQuality }) {
  return ranking.map((id) => {
    const quote = quotes.find((one) => one.id === id);
    return { ...quote, verdict: judge(quote, dataQuality), named: quotes.length > 1 || isNamed(quote.name) };
  });
}

// What is left when the warranty ends, from the whole dollars shown for the price and the break-even price.
export function balance({ price }, { warrantySavings }) {
  return Math.floor(warrantySavings + 1e-6) - Math.round(price);
}

export function balanceText(quote, figures, symbol) {
  const amount = balance(quote, figures);
  return `${money(Math.abs(amount), symbol)} ${amount < 0 ? 'short' : 'ahead'}`;
}

export const paybackShort = ({ payback: years }) => (years === null ? 'Never' : capitalise(payback(years)));

function whyNothingSaved({ strategies, baseline }, plan) {
  const rates = [plan.baseRate, ...plan.periods.map(({ rate }) => rate)];
  if (strategies.length === 1 && baseline.energy.export === 0) {
    return `${sameRates(plan)}, and your home sends no spare solar to the grid. That leaves nothing for a battery to save.`;
  }
  if (baseline.energy.export > 0 && plan.exportRate >= Math.max(...rates)) {
    return 'You are paid as much for spare solar as you pay for power, so storing it does not help.';
  }
  // True of any battery that saves nothing: savings are what it gives back less what goes into it.
  return 'What the battery gives back is worth no more than what goes into it.';
}

function howLong({ payback: years }) {
  if (years === null) return 'Its savings shrink as it wears and would never add up to its price.';
  return years > 25 ? `It would take ${payback(years)}.` : `It would take about ${payback(years)}.`;
}

// "in less than a year", "in about 8.5 years" or "in more than 25 years"
const inAbout = ({ payback: years }) => `in ${years < 0.95 || years > 25 ? '' : 'about '}${payback(years)}`;

// `tried` is for a price other than the quoted one.
function describeOne(quote, result, plan, symbol, tried) {
  const { kind, doubtful } = quote.verdict;
  const figures = quote.strategies[quote.best];
  const would = doubtful ? 'would probably' : 'would';
  const term = `its ${warrantyAdjective(quote.warrantyYears)} warranty`;
  const left = money(Math.abs(balance(quote, figures)), symbol);
  const words = {
    'pays-back': `This battery ${would} pay for itself ${inAbout(figures)}.`,
    'too-close': tried ? 'It is too close to call.' : 'Too close to call.',
    'does-not-pay-back': `This battery ${would} not pay for itself before its warranty ends.`,
    'does-not-save': `This battery ${would} not lower your bills.`
  }[kind];
  const headline = tried ? `At ${money(quote.price, symbol)}, ${words.charAt(0).toLowerCase()}${words.slice(1)}` : words;
  const lead = {
    'pays-back': () => [`That is before ${term} ends, leaving you about ${left} ahead.`],
    'too-close': () => [`It ${would} roughly break even over ${term}.`],
    'does-not-pay-back': () => [howLong(figures), `When ${term} ends, you ${would} be about ${left} short.`],
    'does-not-save': () => [whyNothingSaved(result, plan)]
  }[kind]();
  return { headline, lead, featured: quote };
}

// The quotes are ranked by dollars, but the verdicts come first: a dear battery that is too close to call can rank
// above a cheap one that pays back, and a cheap one that loses a little above one that is too close to call.
function describeSeveral(quotes, result, plan, symbol) {
  const [best] = quotes;
  const count = quotes.length;
  const { doubtful } = best.verdict; // about the data, so the same for all
  const first = (kind) => quotes.find((quote) => quote.verdict.kind === kind);
  const would = doubtful ? 'would probably' : 'would';
  const none = count === 2 ? 'Neither of your two quotes' : `None of your ${numberWord(count)} quotes`;
  const term = (quote) => `its ${warrantyAdjective(quote.warrantyYears)} warranty`;
  const pays = first('pays-back');
  if (pays) {
    const paysBack = `${would} pay for itself ${inAbout(pays.strategies[pays.best])}, before ${term(pays)} ends.`;
    if (pays === best) return { headline: `Of your ${numberWord(count)} quotes, ${nameInText(pays.name)} comes out furthest ahead.`, lead: [`It ${paysBack}`], featured: pays };
    const above = quotes.slice(0, quotes.indexOf(pays)).map(({ name }) => nameInText(name));
    return {
      headline: `${nameInText(pays.name)} ${paysBack}`,
      lead: [`${list(above)} ${above.length === 1 ? 'comes' : 'come'} out further ahead in dollars, but ${above.length === 1 ? 'it is' : 'they are'} too close to call.`],
      featured: pays
    };
  }
  const close = first('too-close');
  if (close) {
    return {
      headline: `${none} clearly pays for itself. ${nameInText(close.name)} comes closest.`,
      lead: [`It ${would} roughly break even over ${term(close)}.`], featured: close
    };
  }
  const saver = quotes.find((quote) => quote.verdict.kind !== 'does-not-save');
  if (!saver) return { headline: `${none} ${would} lower your bills.`, lead: [whyNothingSaved(result, plan)], featured: best };
  const short = money(Math.abs(balance(saver, saver.strategies[saver.best])), symbol);
  const after = `after ${warranty(saver.warrantyYears)}`;
  return {
    headline: `${none} ${would} pay for itself before its warranty ends.`,
    lead: [saver === best ? `${nameInText(saver.name)} comes closest. It ${would} be ${short} short ${after}.`
      : `${nameInText(saver.name)} is the closest that lowers your bills. It ${would} be ${short} short ${after}.`],
    featured: saver
  };
}

function describeBreakEven(quote, several, symbol) {
  const { kind } = quote.verdict;
  const figures = quote.strategies[quote.best];
  const label = several ? `Break-even price for ${nameInText(quote.name)}` : 'Break-even price';
  if (kind === 'does-not-save') return { label, price: null, text: 'This battery would not pay for itself at any price.' };
  const difference = money(Math.abs(balance(quote, figures)), symbol);
  const yours = several ? 'This quote' : 'Your quote';
  const text = {
    'pays-back': `Pay less than this and the battery pays for itself within its warranty. ${yours} is ${difference} less.`,
    'too-close': `${yours} is within 5% of this. Small changes in your use or rates could tip it either way.`,
    'does-not-pay-back': `The battery would need to cost less than this to pay for itself within its warranty. ${yours} is ${difference} more.`
  }[kind];
  return { label, price: money(Math.floor(figures.breakEvenPrice + 1e-6), symbol), text };
}

function listFigures(quote, { baseline }, symbol) {
  const figures = quote.strategies[quote.best];
  const price = ['Price of this quote', money(quote.price, symbol)];
  if (quote.verdict.kind === 'does-not-save') {
    return [price, ['Yearly bill without the battery', money(baseline.annualBill, symbol)], ['Yearly bill with it', money(figures.annualBill, symbol)]];
  }
  const amount = balance(quote, figures);
  return [
    price,
    ['Saved in the first year', money(figures.annualSavings, symbol)],
    [`Saved over the ${warrantyAdjective(quote.warrantyYears)} warranty`, money(Math.floor(figures.warrantySavings + 1e-6), symbol)],
    [amount < 0 ? 'Short when the warranty ends' : 'Ahead when the warranty ends', money(Math.abs(amount), symbol)]
  ];
}

// Everything the top of the page says about an answer: { headline, lead, care, breakEven, figures, featured }.
// `quotes` come from rankQuotes(), and `result` and `plan` from and for calculate().
export function describeAnswer(quotes, result, plan, currencyId, { tried = false } = {}) {
  const { symbol } = currencyOf(currencyId);
  const several = quotes.length > 1;
  const { headline, lead, featured } = several ? describeSeveral(quotes, result, plan, symbol) : describeOne(quotes[0], result, plan, symbol, tried);
  if (result.strategies.length > 1) {
    lead.push(featured.verdict.kind === 'does-not-save' ? `That is the same whichever way ${several ? 'they are' : 'it is'} run.`
      : `This is with ${several ? nameInText(featured.name) : 'the battery'} ${WAYS[featured.best].how}.`);
  }
  if (featured.best === 'grid' && featured.verdict.kind !== 'does-not-save') lead.push(askInstaller(several ? nameInText(featured.name) : undefined));
  return {
    headline, lead: lead.join(' '), featured, care: featured.verdict.reasons.map(careText),
    breakEven: describeBreakEven(featured, several, symbol), figures: listFigures(featured, result, symbol)
  };
}

// What going from one quote to another does, by whether its price and its savings are up (1), the same (0) or down (-1).
const CHANGES = {
  '1 1': (x, y) => `adds ${x} to the price and about ${y} a year to the savings.`,
  '1 0': (x) => `adds ${x} to the price and nothing to the savings.`,
  '1 -1': (x, y) => `adds ${x} to the price and takes about ${y} a year off the savings.`,
  '-1 1': (x, y) => `takes ${x} off the price and adds about ${y} a year to the savings.`,
  '-1 0': (x) => `takes ${x} off the price and leaves the savings the same.`,
  '-1 -1': (x, y) => `takes ${x} off the price and about ${y} a year off the savings.`,
  '0 1': (x, y) => `leaves the price the same and adds about ${y} a year to the savings.`,
  '0 0': () => 'changes neither the price nor the savings.',
  '0 -1': (x, y) => `leaves the price the same and takes about ${y} a year off the savings.`
};

function describeStep(from, to, symbol) {
  const change = (amountOf) => shownDollars(amountOf(to)) - shownDollars(amountOf(from));
  const price = change((quote) => quote.price);
  const savings = change((quote) => quote.strategies[quote.best].annualSavings);
  const words = CHANGES[`${Math.sign(price)} ${Math.sign(savings)}`](money(Math.abs(price), symbol), money(Math.abs(savings), symbol));
  return `Going from ${nameInText(from.name)} to ${nameInText(to.name)} ${words}`;
}

// What each bigger battery adds, one sentence for each step up in capacity, or null if there is only one capacity.
// `leftOut` has a sentence for each capacity that several quotes share, as only the first ranked is compared.
export function describeBigger(quotes, symbol) {
  const sizes = new Map(); // from capacity to its quotes, in ranked order
  for (const quote of quotes) sizes.set(quote.capacity, [...(sizes.get(quote.capacity) ?? []), quote]);
  if (sizes.size < 2) return null;
  const groups = [...sizes].sort(([a], [b]) => a - b).map(([, same]) => same);
  const nameOf = ({ name }) => nameInText(name);
  return {
    steps: groups.slice(1).map(([quote], i) => describeStep(groups[i][0], quote, symbol)),
    leftOut: groups.filter(({ length }) => length > 1).map(([first, ...others]) => {
      const [have, are] = others.length === 1 ? ['has', 'it is'] : ['have', 'they are'];
      return `${list(others.map(nameOf))} ${have} the same usable capacity as ${nameOf(first)}, which ranks higher in the table, so ${are} left out here.`;
    })
  };
}

// The payback ruler: years on one shared scale. `until` is where the savings reach the price, or null if that
// is never, or more than 25 years away and after the warranty. Such a row is open: its bar has no end.
// `key` lists what the bars use, as [class, name].
export function describeRuler(quotes) {
  if (quotes.length === 1 && quotes[0].verdict.kind === 'does-not-save') return null;
  const rows = quotes.map((quote) => {
    const { payback: years } = quote.strategies[quote.best];
    const { warrantyYears } = quote;
    const inTime = years !== null && years <= warrantyYears;
    const [paid, said] = years === null ? ['Never paid back', 'never paid back']
      : inTime ? [`Paid back, ${payback(years)}`, `paid back in ${payback(years)}`]
        : [`Would take ${payback(years)}`, `would take ${payback(years)} to pay back`];
    return {
      name: quote.name, warranty: warrantyYears, until: inTime || years <= 25 ? years : null, paid, ends: `Warranty ends, ${warranty(warrantyYears)}`,
      label: `${quote.named ? quote.name : 'This battery'}: ${said}. Warranty ends at ${warranty(warrantyYears)}.`
    };
  });
  const last = Math.max(...rows.map((row) => Math.max(row.warranty, row.until ?? 25)));
  const isOpen = rows.some(({ until }) => until === null);
  const key = [
    ['paid', 'Paying off the price'],
    rows.some((row) => row.until !== null && row.until < row.warranty) && ['ahead', 'Ahead'],
    (isOpen || rows.some((row) => row.until > row.warranty)) && ['still-paying', 'Still paying after the warranty'],
    ['post', 'Warranty ends']
  ].filter(Boolean);
  return { rows, years: Math.ceil(last) + (isOpen ? 2 : 1), isOpen, key };
}
