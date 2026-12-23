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

const leftOf = (quote) => balance(quote, quote.strategies[quote.best]);

// The quotes that are left with as much as the first of them, to the dollar shown.
const levelWith = (quote, quotes) => quotes.filter((one) => Math.abs(leftOf(one) - leftOf(quote)) <= 1);

// The quotes are ranked by dollars, but the verdicts come first: a dear battery that is too close to call can rank
// above a cheap one that pays back, and a cheap one that loses a little above one that is too close to call.
// `marked` are the quotes that the headline puts first, and `mark` says in a few words why.
function describeSeveral(quotes, result, plan, symbol) {
  const [best] = quotes;
  const count = quotes.length;
  const { doubtful } = best.verdict; // about the data, so the same for all
  const first = (kind) => quotes.find((quote) => quote.verdict.kind === kind);
  const would = doubtful ? 'would probably' : 'would';
  const none = count === 2 ? 'Neither of your two quotes' : `None of your ${numberWord(count)} quotes`;
  const term = (quote) => `its ${warrantyAdjective(quote.warrantyYears)} warranty`;
  const amount = (quote) => money(Math.abs(leftOf(quote)), symbol);
  const names = (list_) => list(list_.map(({ name }) => nameInText(name)));
  const comeClosest = (list_) => `${names(list_)} ${list_.length === 1 ? 'comes' : 'come'} closest.`;
  const pays = first('pays-back');
  if (pays) {
    const paysBack = `${would} pay for itself ${inAbout(pays.strategies[pays.best])}, before ${term(pays)} ends`;
    if (pays === best) {
      const level = levelWith(pays, quotes);
      const [headline, it, mark] = level.length === 1 ? [`Of your ${numberWord(count)} quotes, ${nameInText(pays.name)} comes out furthest ahead.`, 'It', 'Furthest ahead']
        : [`${names(level)} come out furthest ahead, with almost nothing between them.`, nameInText(pays.name), 'Joint furthest ahead'];
      return { headline, lead: [`${it} ${paysBack}, leaving you about ${amount(pays)} ahead.`], featured: pays, mark, marked: level };
    }
    const above = quotes.slice(0, quotes.indexOf(pays));
    const [come, they] = above.length === 1 ? ['comes', 'it is'] : ['come', 'they are'];
    const isFurther = above.every((quote) => leftOf(quote) > leftOf(pays));
    return {
      headline: `${nameInText(pays.name)} ${paysBack}.`,
      lead: [`${names(above)} ${come} out ${isFurther ? 'further' : 'at least as far'} ahead in dollars, but ${they} too close to call.`],
      featured: pays, mark: 'Clearly pays for itself', marked: [pays]
    };
  }
  const close = first('too-close');
  if (close) {
    const level = levelWith(close, quotes.filter((quote) => quote.verdict.kind === 'too-close'));
    return {
      headline: `${none} clearly pays for itself. ${comeClosest(level)}`,
      lead: [`${level.length === 1 ? 'It' : nameInText(close.name)} ${would} roughly break even over ${term(close)}.`], featured: close, mark: 'Comes closest', marked: level
    };
  }
  const savers = quotes.filter((quote) => quote.verdict.kind !== 'does-not-save');
  const [saver] = savers;
  if (!saver) return { headline: `${none} ${would} lower your bills.`, lead: [whyNothingSaved(result, plan)], featured: best, mark: null, marked: [] };
  const after = `after ${warranty(saver.warrantyYears)}`;
  const level = levelWith(saver, savers);
  const isClosest = saver === best && levelWith(saver, quotes).length === level.length;
  const [closest, it] = isClosest && level.length > 1 ? [comeClosest(level), nameInText(saver.name)]
    : [isClosest ? comeClosest([saver]) : `${nameInText(saver.name)} is the closest that lowers your bills.`, 'It'];
  return {
    headline: `${none} ${would} pay for itself before its warranty ends.`,
    lead: [`${closest} ${it} ${would} be ${amount(saver)} short ${after}.`],
    featured: saver, mark: isClosest ? 'Comes closest' : 'Closest that lowers your bills', marked: isClosest ? level : [saver]
  };
}

// Everything the top of the page says about an answer: { headline, lead, care, featured, mark, marked }.
// `quotes` come from rankQuotes(), and `result` and `plan` from and for calculate().
export function describeAnswer(quotes, result, plan, currencyId, { tried = false } = {}) {
  const { symbol } = currencyOf(currencyId);
  const several = quotes.length > 1;
  const { headline, lead, featured, mark = null, marked = [] } = several ? describeSeveral(quotes, result, plan, symbol) : describeOne(quotes[0], result, plan, symbol, tried);
  if (result.strategies.length > 1) {
    lead.push(featured.verdict.kind === 'does-not-save' ? `That is the same whichever way ${several ? 'they are' : 'it is'} run.`
      : `This is with ${several ? nameInText(featured.name) : 'the battery'} ${WAYS[featured.best].how}.`);
  }
  if (featured.best === 'grid' && featured.verdict.kind !== 'does-not-save') lead.push(askInstaller(several ? nameInText(featured.name) : undefined));
  return { headline, lead: lead.join(' '), featured, mark, marked, care: featured.verdict.reasons.map(careText) };
}

const kwhOf = ({ capacity }) => `${capacity}\u00A0kWh`;
const kwOf = ({ power }) => `${power}\u00A0kW`;

// The card of one of several quotes: how long it takes to pay back, what is left after its own warranty, what it is and
// what it saves.
export function describeCard(quote, symbol) {
  const { annualSavings, payback: years } = quote.strategies[quote.best];
  const saved = shownDollars(annualSavings);
  const saving = saved === 0 ? `changing your bills by less than ${symbol}1` : saved > 0 ? `saving ${money(saved, symbol)}` : `adding ${money(-saved, symbol)} to your bills`;
  return {
    time: paybackShort({ payback: years }), toDo: years === null ? 'pays for itself' : 'to pay for itself',
    left: balanceText(quote, quote.strategies[quote.best], symbol), after: `after ${warranty(quote.warrantyYears)}`,
    about: `${kwhOf(quote)}, ${kwOf(quote)}. ${money(quote.price, symbol)}, ${saving} in the first year.`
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

// What is left with the second quote against the first, after each one's own warranty. `isSame` is whether that is one time.
function describeLeft(from, to, isSame, symbol) {
  const more = leftOf(to) - leftOf(from);
  const when = isSame ? `When the ${warrantyAdjective(to.warrantyYears)} warranty ends` : 'When each warranty ends';
  const than = `${more === 0 ? 'as' : 'than'} with ${nameInText(from.name)}`;
  return more === 0 ? `${when}, that leaves you as well off ${than}.` : `${when}, that leaves you ${money(Math.abs(more), symbol)} ${more > 0 ? 'better' : 'worse'} off ${than}.`;
}

// Going from one size to the next: { title, text, costs, saves, savesLabel, notes }. `costs` and `saves` are changes in
// whole dollars of the price and of what is saved over the warranty of each.
function describeStep(from, to, symbol) {
  const change = (amountOf) => shownDollars(amountOf(to)) - shownDollars(amountOf(from));
  const best = (quote) => quote.strategies[quote.best];
  const price = change((quote) => quote.price);
  const savings = change((quote) => best(quote).annualSavings);
  const words = CHANGES[`${Math.sign(price)} ${Math.sign(savings)}`](money(Math.abs(price), symbol), money(Math.abs(savings), symbol));
  const isSame = from.warrantyYears === to.warrantyYears;
  const higher = (a, b) => (a > b ? 'higher' : 'lower');
  return {
    title: `From ${from.capacity} to ${kwhOf(to)}`, text: `Going from ${nameInText(from.name)} to ${nameInText(to.name)} ${words}`,
    costs: price, saves: leftOf(to) - leftOf(from) + price, savesLabel: isSame ? `Saves over ${warranty(to.warrantyYears)}` : 'Saves over its own warranty',
    notes: [
      describeLeft(from, to, isSame, symbol),
      from.power !== to.power && `Its power limit is also ${higher(to.power, from.power)}: ${kwOf(to)}, not ${kwOf(from)}.`,
      !isSame && `Its warranty is also ${to.warrantyYears > from.warrantyYears ? 'longer' : 'shorter'}: ${warranty(to.warrantyYears)}, not ${warranty(from.warrantyYears)}.`
    ].filter(Boolean)
  };
}

// The bars of a step say how much more or less, as "$500 less" or "The same".
export const changeText = (amount, symbol) => (amount === 0 ? 'The same' : `${money(Math.abs(amount), symbol)} ${amount > 0 ? 'more' : 'less'}`);

// What each bigger battery adds, one step for each step up in capacity, or null if there is only one capacity.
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
