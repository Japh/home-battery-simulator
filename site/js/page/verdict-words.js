// The answer in words. docs/METHOD.md, section 9.

import { chargesFromGrid } from '../battery.js';
import { comparedSavings, endOf, savedAfter } from '../results.js';
import { judge, kindOf } from '../verdict.js';
import { bestForecast, cautiousNote, describeRange, forecastRange, kindText } from './forecast-words.js';
import { capitalise, currencyOf, list, money, numberWord, payback, shownDollars, warranty, warrantyAdjective } from './format.js';
import { isNamed, nameInText } from './quote-entry.js';
import { ratesInUse } from './report-data.js';
import { earlyText, endsEarly, lengthText, termText } from './warranty-words.js';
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
  },
  'grid-above-lowest': {
    name: 'Avoid the cheapest rate, plus grid charging', how: 'set to fill up from the grid at the cheapest rate and use stored power at every other rate',
    about: 'Stores spare solar, fills up from the grid when power is cheapest, and is used at any time except then.'
  }
};

// What the ways with grid charging do in a home that sends nothing to the grid.
const WITHOUT_SOLAR = {
  grid: 'Fills up from the grid before each highest-rate period, and is used only when power costs the most.',
  'grid-above-lowest': 'Fills up from the grid when power is cheapest, and is used at any time except then.'
};

// Only grid charging can fill a battery in a home that sends nothing to the grid.
export function describeWay(way, { energy }) {
  if (energy.export > 0) return WAYS[way].about;
  return WITHOUT_SOLAR[way] ?? 'Charges only from solar power that would go to the grid. Your home sends none, so there would be nothing to store.';
}

// What is alike about a plan with no better time to use stored power.
const sameRates = (plan) => (ratesInUse(plan).length === 1 ? 'Your plan has one rate' : 'Your rates change with the season but not within a day');

export const oneWayText = (plan) => `${sameRates(plan)}, so there is only one sensible way to run the battery: use stored power whenever you need it.`;

export const askInstaller = (battery = 'this battery') => `Ask the installer whether ${battery} and your plan allow charging from the grid.`;
export const NOT_ADVICE = 'This is an estimate from past usage, not financial advice.';

// What every figure past the data stands on. `wear` is a share of the capacity each year.
export const repeatsText = (wear) => `Payback and savings over the warranty are what would happen if this use and these rates repeated every year, with the battery ${wear === 0 ? 'never wearing' : `losing ${Number((wear * 100).toFixed(2))}% of its capacity each year`}.`;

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

function whyNothingSaved({ strategies, baseline }, { plan, ownUse }) {
  const rates = [plan.baseRate, ...plan.periods.map(({ rate }) => rate)];
  if (strategies.length === 1 && baseline.energy.export === 0) {
    return `${sameRates(plan)}, and your home sends no spare solar to the grid. That leaves nothing for a battery to save.`;
  }
  if (baseline.energy.export > 0 && plan.exportRate >= Math.max(...rates)) {
    return 'You are paid as much for spare solar as you pay for power, so storing it does not help.';
  }
  // True of any battery that saves nothing: savings are what it gives back less what goes into it.
  return `What the battery gives back is worth no more than what goes into it${ownUse > 0 ? ' and the power it uses to run itself' : ''}.`;
}

const endOfBest = (quote) => endOf(quote, quote.strategies[quote.best]);

// Whether savings reach the price within the warranty and are then lost again, as a worn battery can cost more to run than it saves.
const fallsBack = (quote) => { const { gain, payback: years } = quote.strategies[quote.best]; return gain < 0 && years !== null && years <= endOfBest(quote); };

// Whether a battery that saves nothing in the first year does so in a later one of its warranty.
const savesLater = (quote) => { const { annualSavings, savingsByYear } = quote.strategies[quote.best]; return annualSavings <= 0 && savingsByYear.slice(0, Math.ceil(endOfBest(quote))).some((one) => one > 0); };
const lowersBills = (quotes) => `lower your bills${quotes.some(savesLater) ? ' in the first year' : ''}`;

// "less than a year", "about 8.5 years" or "more than 25 years"
const paybackAbout = (years) => `${years < 0.95 || years > 25 ? '' : 'about '}${payback(years)}`;

function howLong(quote) {
  const { payback: years } = quote.strategies[quote.best];
  if (years === null) return 'As it wears it saves less, and its savings would never add up to its price.';
  if (fallsBack(quote)) return `Its savings would reach its price in ${paybackAbout(years)}, but it would add to your bills later on as it wears.`;
  return `It would take ${paybackAbout(years)}.`;
}

const inAbout = ({ payback: years }) => `in ${paybackAbout(years)}`;

// `tried` is for a price other than the quoted one.
function describeOne(quote, result, inputs, symbol, tried) {
  const { kind, doubtful } = quote.verdict;
  const figures = quote.strategies[quote.best];
  const would = doubtful ? 'would probably' : 'would';
  const term = termText(quote);
  const left = money(Math.abs(balance(quote, figures)), symbol);
  const words = {
    'pays-back': `This battery ${would} pay for itself ${inAbout(figures)}.`,
    'too-close': tried ? 'It is too close to call.' : 'Too close to call.',
    'does-not-pay-back': fallsBack(quote) ? `This battery ${would} not leave you ahead when its warranty ends.` : `This battery ${would} not pay for itself before its warranty ends.`,
    'does-not-save': `This battery ${would} not ${lowersBills([quote])}.`
  }[kind];
  const headline = tried ? `At ${money(quote.price, symbol)}, ${words.charAt(0).toLowerCase()}${words.slice(1)}` : words;
  const lead = {
    'pays-back': () => [`That is before ${term} ends, leaving you about ${left} ahead.`],
    'too-close': () => [`It ${would} roughly break even over ${term}.`],
    'does-not-pay-back': () => [howLong(quote), `When ${term} ends, you ${would} be about ${left} short.`],
    'does-not-save': () => [whyNothingSaved(result, inputs)]
  }[kind]();
  if (kind !== 'does-not-save') lead.push(earlyText(quote));
  return { headline, lead, featured: quote };
}

const gainOf = ({ strategies, best }) => strategies[best].gain;
const leftOf = (quote) => balance(quote, quote.strategies[quote.best]);

// The quotes that are left with as much as the first of them, to the dollar shown.
const levelWith = (quote, quotes) => quotes.filter((one) => Math.abs(leftOf(one) - leftOf(quote)) <= 1);

// What is said if quotes that rank below another one would be ahead of it when their own, shorter warranties end, or null.
// It does not say that the warranty is the only reason: a large battery starts further behind and can overtake later.
function whyAhead(quote, quotes) {
  const leftAfter = (years, { price, strategies, best }) => savedAfter(years, strategies[best]) - price;
  const rivals = quotes.slice(quotes.indexOf(quote) + 1).filter((one) => one.strategies[one.best].annualSavings > 0
    && endOfBest(one) < endOfBest(quote) && leftAfter(endOfBest(one), one) - leftAfter(endOfBest(one), quote) > 1);
  if (rivals.length === 0) return null;
  const names = list(rivals.map(({ name }) => nameInText(name)));
  const [when, who] = rivals.length === 1 ? [`the ${endsEarly(rivals[0]) ? '' : `${warrantyAdjective(rivals[0].warrantyYears)} `}warranty of ${names} ends`, names] : [`the warranties of ${names} end`, 'each'];
  return `More years of savings are counted for ${nameInText(quote.name)}, because its warranty ${[quote, ...rivals].some((one) => endsEarly(one)) ? 'would last longer' : 'is longer'}. When ${when}, ${who} would leave you better off than ${nameInText(quote.name)}.`;
}

// The quotes are ranked by dollars, but one that clearly pays for itself comes first: a dear battery that is too close to
// call can rank above it. `marked` are the quotes that are put first, and `mark` says in a few words why.
function describeSeveral(quotes, result, inputs, symbol) {
  const count = quotes.length;
  const { doubtful } = quotes[0].verdict; // about the data, so the same for all
  const ofKind = (kind) => quotes.filter((quote) => quote.verdict.kind === kind);
  const would = doubtful ? 'would probably' : 'would';
  const none = count === 2 ? 'Neither of your two quotes' : `None of your ${numberWord(count)} quotes`;
  const early = (quote) => earlyText(quote, `The warranty of ${nameInText(quote.name)}`);
  const amount = (quote) => money(Math.abs(leftOf(quote)), symbol);
  const names = (list_) => list(list_.map(({ name }) => nameInText(name)));
  const areClose = (list_) => (list_.length === 1 ? 'it is too close to call' : 'they are too close to call');
  const close = ofKind('too-close');
  const payers = ofKind('pays-back');
  if (payers.length > 0) {
    const [pays] = payers;
    const paysBack = `${would} pay for itself ${inAbout(pays.strategies[pays.best])}, before ${termText(pays)} ends`;
    const level = levelWith(pays, payers);
    const rivals = close.filter((quote) => quotes.indexOf(quote) < quotes.indexOf(pays) || leftOf(quote) >= leftOf(pays) - 1);
    if (rivals.length === 0) {
      const [headline, it, mark] = level.length === 1 ? [`Of your ${numberWord(count)} quotes, ${nameInText(pays.name)} comes out furthest ahead.`, 'It', 'Furthest ahead']
        : [`${names(level)} come out furthest ahead, with almost nothing between them.`, nameInText(pays.name), 'Joint furthest ahead'];
      return { headline, lead: [`${it} ${paysBack}, leaving you about ${amount(pays)} ahead.`, early(pays), whyAhead(pays, quotes)], featured: pays, mark, marked: level };
    }
    const isFurther = rivals.every((quote) => leftOf(quote) > leftOf(pays) + 1);
    return {
      headline: `${nameInText(pays.name)} ${paysBack}.`,
      lead: [`${names(rivals)} ${rivals.length === 1 ? 'comes' : 'come'} out ${isFurther ? 'further' : 'at least about as far'} ahead in dollars, but ${areClose(rivals)}.`, early(pays), whyAhead(pays, quotes)],
      featured: pays, mark: 'Clearly pays for itself', marked: level
    };
  }
  const savers = quotes.filter((quote) => quote.verdict.kind !== 'does-not-save');
  const [saver] = savers;
  if (!saver) return { headline: `${none} ${would} ${lowersBills(quotes)}.`, lead: [whyNothingSaved(result, inputs)], featured: quotes[0], mark: null, marked: [] };
  const level = levelWith(saver, savers);
  const isClosest = saver === quotes[0] && levelWith(saver, quotes).length === level.length;
  const marked = isClosest ? level : [saver];
  const closest = isClosest ? `${names(marked)} ${marked.length === 1 ? 'comes' : 'come'} closest.` : `${nameInText(saver.name)} is the closest that lowers your bills${quotes.some(savesLater) ? ' in the first year' : ''}.`;
  const it = marked.length === 1 ? 'It' : nameInText(saver.name);
  const others = close.filter((quote) => !level.includes(quote));
  const [headline, lead] = close.length > 0 ? [`${none} clearly pays for itself. ${closest}`, []] : [`${none} ${would} ${quotes.some(fallsBack) ? 'leave you ahead when' : 'pay for itself before'} its warranty ends.`, [closest]];
  lead.push(close.includes(saver) ? `${it} ${would} roughly break even over ${termText(saver)}.` : `${it} ${would} be ${amount(saver)} short after ${lengthText(saver)}.`);
  if (others.length > 0 && !close.includes(saver)) lead.push(`${names(others)} ${would} be further short in dollars, but ${areClose(others)}.`);
  return { headline, lead: [...lead, early(saver), whyAhead(saver, quotes)], featured: saver, mark: isClosest ? 'Comes closest' : 'Closest that lowers your bills', marked };
}

const savesWithForecast = (quote) => bestForecast(quote)?.figures.annualSavings > 0;

// How sure the verdicts are.
const wouldOf = ({ verdict: { doubtful } }) => (doubtful ? 'would probably' : 'would');

// The same quote with a perfect forecast, if that saves more than any way without one.
function withForecast(quote) {
  const { way, figures: better } = bestForecast(quote) ?? {};
  if (!better || comparedSavings(quote, better) <= comparedSavings(quote, quote.strategies[quote.best])) return quote;
  return { ...quote, best: way, strategies: { ...quote.strategies, [way]: better }, verdict: { ...quote.verdict, kind: kindOf(quote, better) } };
}

// Why quotes are put first, by the mark that describeSeveral() gives them.
const FIRSTS = {
  'Furthest ahead': () => 'come out furthest ahead',
  'Joint furthest ahead': () => 'come out furthest ahead, with almost nothing between them',
  'Clearly pays for itself': (many) => `be the furthest ahead that clearly ${many ? 'pay for themselves' : 'pays for itself'}`,
  'Comes closest': (many) => `come closest to clearly paying for ${many ? 'themselves' : 'itself'}`,
  'Closest that lowers your bills': () => 'be the closest that lowers your bills'
};

// Which quotes would be put first with a perfect forecast, by the same rules, or null if they are the ones that are now.
function describeOtherFirst(quotes, now, result, inputs, symbol) {
  const { marked, mark } = describeSeveral(quotes.map(withForecast).sort((a, b) => gainOf(b) - gainOf(a)), result, inputs, symbol);
  const ids = now.map(({ id }) => id);
  if (marked.length === 0 || (marked.length === ids.length && marked.every(({ id }) => ids.includes(id)))) return null;
  return `With a perfect forecast for each quote, ${list(marked.map(({ name }) => nameInText(name)))} would ${FIRSTS[mark](marked.length > 1)}.`;
}

// What a perfect forecast would change, as { texts, note }, or null. `note` is for beside the figures of all the page.
// `marked` are the quotes that are put first without one.
function describeForecast(quotes, { featured, marked }, result, inputs, symbol) {
  const several = quotes.length > 1;
  const range = forecastRange(featured);
  const others = quotes.filter((quote) => quote !== featured).map((quote) => ({ name: nameInText(quote.name), range: forecastRange(quote) })).filter((other) => other.range !== null);
  const otherFirst = range || others.length > 0 ? describeOtherFirst(quotes, marked.length > 0 ? marked : [featured], result, inputs, symbol) : null;
  if (!range && others.length === 0) return null;
  const kinds = [...new Set(others.map((other) => other.range.kind))].filter(Boolean);
  return {
    texts: [
      ...(range ? describeRange(range, { it: several ? nameInText(featured.name) : 'this battery', would: wouldOf(featured), symbol }) : []),
      others.length > 0 && `${list(others.map(({ name }) => name))} ${range ? 'could also' : 'could'} save more, with grid charging and a perfect forecast. ${others.length === 1 ? 'Its card says' : 'Their cards say'} how much.`,
      ...kinds.map((kind) => {
        const names = others.filter((other) => other.range.kind === kind).map(({ name }) => name);
        return kindText(kind, list(names), wouldOf(featured).replace('would', 'would then'), names.length > 1);
      }),
      otherFirst
    ].filter(Boolean),
    note: cautiousNote(several)
  };
}

// The same on the card of one of several quotes, or null.
export function cardForecast(quote, symbol) {
  const range = forecastRange(quote);
  return range && describeRange(range, { it: 'it', would: wouldOf(quote), symbol, brief: true }).join(' ');
}

// Everything the top of the page says about an answer: { headline, lead, forecast, care, featured, mark, marked }.
// `quotes` come from rankQuotes(), and `result` and `inputs` (its plan and ownUse) from and for calculate().
export function describeAnswer(quotes, result, inputs, currencyId, { tried = false } = {}) {
  const { symbol } = currencyOf(currencyId);
  const several = quotes.length > 1;
  const { headline, lead, featured, mark = null, marked = [] } = several ? describeSeveral(quotes, result, inputs, symbol) : describeOne(quotes[0], result, inputs, symbol, tried);
  if (result.strategies.length > 1) {
    const isSame = quotes.every(({ strategies }) => Object.values(strategies).every(({ savingsByYear }) => savingsByYear[0] <= 0));
    if (featured.verdict.kind !== 'does-not-save' || isSame) lead.push(featured.verdict.kind === 'does-not-save' ? `That is the same whichever way ${several ? 'they are' : 'it is'} run${quotes.some(savesWithForecast) ? ', unless it is run by a forecast of your use and solar' : ''}.`
      : `This is with ${several ? nameInText(featured.name) : 'the battery'} ${WAYS[featured.best].how}.`);
  }
  if (chargesFromGrid(featured.best) && featured.verdict.kind !== 'does-not-save') lead.push(askInstaller(several ? nameInText(featured.name) : undefined));
  return { headline, lead: lead.filter(Boolean).join(' '), forecast: describeForecast(quotes, { featured, marked }, result, inputs, symbol), featured, mark, marked, care: featured.verdict.reasons.map(careText) };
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
    left: balanceText(quote, quote.strategies[quote.best], symbol), after: `after ${lengthText(quote)}`,
    about: `${kwhOf(quote)}, ${kwOf(quote)}. ${money(quote.price, symbol)}, ${saving} in the first year.`
  };
}

// What going from one quote to another does, by whether its price and its savings are up (1), the same (0) or down (-1).
const SAVINGS_CHANGES = {
  '1 1': (x, y) => `adds ${x} to the price and about ${y} to the first year’s savings.`,
  '1 0': (x) => `adds ${x} to the price and nothing to the first year’s savings.`,
  '1 -1': (x, y) => `adds ${x} to the price and takes about ${y} off the first year’s savings.`,
  '-1 1': (x, y) => `takes ${x} off the price and adds about ${y} to the first year’s savings.`,
  '-1 0': (x) => `takes ${x} off the price and leaves the first year’s savings the same.`,
  '-1 -1': (x, y) => `takes ${x} off the price and about ${y} off the first year’s savings.`,
  '0 1': (x, y) => `leaves the price the same and adds about ${y} to the first year’s savings.`,
  '0 0': () => 'changes neither the price nor the first year’s savings.',
  '0 -1': (x, y) => `leaves the price the same and takes about ${y} off the first year’s savings.`
};

// The same where one of the two adds to the bills, so that there are no savings to speak of.
const BILLS_CHANGES = {
  '1 1': (x, y) => `adds ${x} to the price and takes about ${y} off the first year’s bills.`,
  '1 0': (x) => `adds ${x} to the price and leaves the first year’s bills the same.`,
  '1 -1': (x, y) => `adds ${x} to the price and about ${y} to the first year’s bills.`,
  '-1 1': (x, y) => `takes ${x} off the price and about ${y} off the first year’s bills.`,
  '-1 0': (x) => `takes ${x} off the price and leaves the first year’s bills the same.`,
  '-1 -1': (x, y) => `takes ${x} off the price and adds about ${y} to the first year’s bills.`,
  '0 1': (x, y) => `leaves the price the same and takes about ${y} off the first year’s bills.`,
  '0 0': () => 'changes neither the price nor the first year’s bills.',
  '0 -1': (x, y) => `leaves the price the same and adds about ${y} to the first year’s bills.`
};

// What is left with the second quote against the first, after each one's own warranty. `isSame` is whether that is one time.
function describeLeft(from, to, isSame, symbol) {
  const more = leftOf(to) - leftOf(from);
  const when = isSame ? `When the ${warrantyAdjective(to.warrantyYears)} warranty ends` : 'When each warranty ends';
  const than = `${more === 0 ? 'as' : 'than'} with ${nameInText(from.name)}`;
  return more === 0 ? `${when}, that leaves you as well off ${than}.` : `${when}, that leaves you ${money(Math.abs(more), symbol)} ${more > 0 ? 'better' : 'worse'} off ${than}.`;
}

// Going from one size to the next: { title, text, costs, adds, addsLabel, isBills, notes }. `costs` and `adds` are changes in
// whole dollars of the price and of what is saved over the warranty of each, or of the bills if either battery adds to them.
function describeStep(from, to, symbol) {
  const change = (amountOf) => shownDollars(amountOf(to)) - shownDollars(amountOf(from));
  const best = (quote) => quote.strategies[quote.best];
  const price = change((quote) => quote.price);
  const savings = change((quote) => best(quote).annualSavings);
  const isBills = [from, to].some((quote) => Math.min(best(quote).annualSavings, best(quote).warrantySavings) < 0);
  const words = (isBills ? BILLS_CHANGES : SAVINGS_CHANGES)[`${Math.sign(price)} ${Math.sign(savings)}`](money(Math.abs(price), symbol), money(Math.abs(savings), symbol));
  const isEarly = endsEarly(from) || endsEarly(to);
  const isSame = !isEarly && from.warrantyYears === to.warrantyYears;
  const [was, now] = [lengthText(from), lengthText(to)];
  const more = leftOf(to) - leftOf(from) + price; // saved
  const higher = (a, b) => (a > b ? 'higher' : 'lower');
  return {
    title: `From ${from.capacity} to ${kwhOf(to)}`, text: `Going from ${nameInText(from.name)} to ${nameInText(to.name)} ${words}`,
    costs: price, adds: isBills ? 0 - more : more, isBills, addsLabel: `${isBills ? 'Bills' : 'Saves'} over ${isSame ? warranty(to.warrantyYears) : 'its own warranty'}`,
    notes: [
      describeLeft(from, to, isSame, symbol),
      from.power !== to.power && `Its power limit is also ${higher(to.power, from.power)}: ${kwOf(to)}, not ${kwOf(from)}.`,
      !isSame && now !== was && (isEarly ? `Its warranty would also last ${endOfBest(to) > endOfBest(from) ? 'longer' : 'less time'}: ${now}, not ${was}.`
        : `Its warranty is also ${to.warrantyYears > from.warrantyYears ? 'longer' : 'shorter'}: ${now}, not ${was}.`)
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
