// "Does the size suit this home?" beside the quotes. `app` is described in main.js.

import { everydayCapacity } from '../battery.js';
import { typicalNeeds } from '../size.js';
import { checkAmount } from './amounts.js';
import { el, svg, unbroken } from './dom.js';
import { frame, line, rect, text, textWidth } from './draw.js';
import { capitalise, currencyOf, dateRange, kwh, list, percent } from './format.js';
import { bullets, disclosure, section, table } from './forms.js';
import { periodLabels, sourceName } from './meter-entry.js';
import { summerAndWinter } from './places.js';
import { quoteName } from './quote-entry.js';
import { describeSize, hoursText, seasonNames } from './size-words.js';

const HEIGHT = 340;
const ABOVE = 30; // room for the figure over the highest bar
const DAY_LINE = 21; // and of a line of a season's name
const LABEL = 28; // the height of the name on a line

const dayWidth = (words) => textWidth(words) * 1.25; // it is larger than other text

const known = new WeakMap(); // readings -> { zone, needs }

function needsOf({ readings, zone }) {
  if (known.get(readings)?.zone !== zone) known.set(readings, { zone, needs: typicalNeeds(readings, zone, summerAndWinter(zone)) });
  return known.get(readings).needs;
}

// Where each battery's name goes: as near its line as it can be, clear of the figures on the bars and of the other names.
function placeNames(lines, taken, width) {
  const boxes = [...taken];
  const steps = Array.from({ length: 30 }, (_, i) => i * 8);
  return lines.map(({ y, name }) => {
    const wide = Math.min(textWidth(name) * 1.08 + 20, width);
    const isFree = ({ x, top }) => top >= 0 && top + LABEL <= ABOVE + HEIGHT
      && boxes.every((box) => x >= box.x + box.width || x + wide <= box.x || top >= box.y + box.height || top + LABEL <= box.y);
    const places = steps.flatMap((step) => [y - LABEL - 6 - step, y + 6 + step].flatMap((top) => [(width - wide) / 2, 0, width - wide].map((x) => ({ x, top }))));
    const { x, top } = places.find(isFree) ?? places[0];
    boxes.push({ x, y: top, width: wide, height: LABEL });
    return { x, top, width: wide, name };
  });
}

// A name in as many lines as it needs, of words.
function wrap(words, width) {
  const lines = [];
  for (const word of words.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`;
    if (lines.length > 0 && dayWidth(longer) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

const tidy = (capacity) => String(Number(capacity.toFixed(2))); // without the rounding errors of a share of it

// The base of the figure over a bar: close to the bar, or above the lines that would run through it.
export function figureBase(top, lines) {
  let at = top - 7;
  for (const line of [...lines].sort((a, b) => b - a)) if (line > at - 18 && line < at + 7) at = line - 8;
  return at;
}

// `seasons` are { day, short, needs } with the two seasons that have figures, and `batteries` { capacity, name }.
export function drawSize(node, width, { seasons, batteries }) {
  const most = Math.max(...seasons.flatMap(({ needs }) => [needs.solar.typical, needs.bought.typical]), ...batteries.map(({ capacity }) => capacity)) || 1;
  const base = ABOVE + HEIGHT;
  const y = (value) => base - (value / most) * HEIGHT;
  const gap = width < 180 ? 10 : width < 420 ? 28 : 48;
  const inset = width < 420 ? 4 : 12;
  const each = (width - 2 * inset - gap * (seasons.length - 1)) / seasons.length;
  const bars = [];
  const figures = [];
  const taken = [];
  const bar = (each - 10) / 2;
  const wideOf = (words) => textWidth(words) * 1.1;
  // With very large text there is no room for the unit, so it goes below.
  const isTight = textWidth('00.0 kWh') > bar + 10;
  const days = seasons.map(({ day, short }) => [...(seasons.every((one) => dayWidth(one.day) <= each + gap / 2) ? [day] : wrap(short, each)), ...(isTight ? ['in kWh'] : [])]);
  seasons.forEach(({ needs }, i) => {
    const left = inset + i * (each + gap);
    [[needs.solar.typical, 'sent'], [needs.bought.typical, 'bought-outside']].forEach(([value, name], k) => {
      const x = left + k * (bar + 10);
      // The box ends at the base line, which hides the round corners there.
      if (value > 0) bars.push(svg('svg', { x, y: 0, width: bar, height: base }, rect(0, y(value), bar, base - y(value) + 8, name, { rx: 6 })));
      const words = isTight ? kwh(value).replace(/\s.*/, '') : kwh(value);
      const wide = wideOf(words);
      const middle = Math.min(Math.max(x + bar / 2, wide / 2), width - wide / 2);
      const at = figureBase(y(value), batteries.map(({ capacity }) => y(capacity)));
      figures.push(text(middle, at, 'middle', words, 'strong figure'));
      taken.push({ x: middle - wide / 2, y: at - 15, width: wide, height: 20 });
    });
    days[i].forEach((words, k) => figures.push(text(left + each / 2, base + 26 + k * DAY_LINE, 'middle', words, 'strong day')));
  });
  const lines = batteries.map(({ capacity, name }) => ({ y: y(capacity), name: textWidth(name) + 20 > width ? `${tidy(capacity)} kWh` : name }));
  const labels = placeNames(lines, taken, width);
  frame(node, width, base + 36 + (Math.max(...days.map((lines) => lines.length)) - 1) * DAY_LINE, bars, line(0, base, width, base, 'base'), lines.map((one) => rect(0, one.y - 2, width, 4, 'holds')), figures,
    labels.map(({ x, top, width: wide, name }) => [rect(x, top, wide, LABEL, 'holds-name', { rx: 8 }), text(x + wide / 2, top + 18.5, 'middle', name, 'holds-text')]));
}

// Batteries of the same size share a line.
function batteriesOf(quotes, hasReserve) {
  const bySize = Map.groupBy(quotes.filter(({ capacity }) => capacity !== undefined), ({ capacity }) => capacity);
  return [...bySize].map(([capacity, some]) => ({
    capacity, name: quotes.length === 1 ? `${hasReserve ? 'To use each day:' : 'Battery holds'} ${tidy(capacity)} kWh` : `${some.length > 2 ? `${some.length} quotes` : some.map(({ short }) => short).join(', ')}: ${tidy(capacity)} kWh`
  }));
}

const shorten = (name) => (name.length > 16 ? `${name.slice(0, 15)}…` : name);

function figuresTable(seasons) {
  return disclosure('size-table', 'See these figures as a table', table({
    label: 'A typical day in each season', head: ['', 'Spare solar', 'Power bought', 'Counted', 'Whole days'], textual: [3],
    rows: seasons.map(({ day, needs }) => [day, kwh(needs.solar.typical), kwh(needs.bought.typical), hoursText(needs.hours) || 'No hours', String(needs.days)])
  }));
}

export function sizeCard(app) {
  const { state: { quotes, plan }, derived: { meter: { used: exam, period } } } = app;
  const card = (...contents) => section('quotes-size', 'Does the size suit this home?', { kind: 'card' }, contents);
  if (!exam?.readings) return card(el('p', null, 'This compares the battery with a typical day in summer and in winter. It needs your meter data.'));

  const source = sourceName(exam);
  const needs = needsOf(exam);
  const names = seasonNames(summerAndWinter(exam.zone));
  const read = ({ capacity }) => checkAmount(capacity, 'capacity', '', currencyOf(plan.currency)).value;
  const entered = quotes.list.map((quote, index) => ({ name: quoteName(quote, index), short: shorten(quoteName(quote, index)), typed: read(quote) }));
  const reserve = checkAmount(quotes.reserve, 'reserve', '', currencyOf(plan.currency)).value ?? 0;
  for (const one of entered) one.capacity = one.typed === undefined ? undefined : everydayCapacity(one.typed, reserve);
  const seasons = ['summer', 'winter'].filter((season) => needs[season]).map((season) => ({ day: names[season].day, short: names[season].short, inIt: names[season].inIt, needs: needs[season] }));
  const typed = entered.filter(({ capacity }) => capacity !== undefined);
  const words = entered.length > 1 && typed.length > 0 && seasons.length > 0
    ? bullets(entered.map(({ name, typed: whole, capacity }) => `${name}${whole === undefined ? '' : `, ${whole} kWh`}: ${describeSize(needs, names, capacity, source)}`))
    : el('p', { id: 'size-text' }, unbroken(describeSize(needs, names, typed[0]?.capacity, source)));
  const kept = reserve > 0 && reserve < 1 && typed.length > 0 && el('p', null, `${capitalise(percent(reserve))} is kept for blackouts, so this counts only the ${entered.length > 1 ? 'rest of each battery' : `other ${tidy(typed[0].capacity)} kWh`}.`);
  const which = exam.isCut && el('p', { class: 'small muted' }, `This is from the last ${period} months of readings, the period chosen on the answer: ${dateRange(...periodLabels(exam))}.`);
  if (seasons.length === 0) return card(which, words);

  const batteries = batteriesOf(entered, reserve > 0);
  const [first, ...others] = seasons;
  const isSame = others.every((one) => hoursText(one.needs.hours) === hoursText(first.needs.hours));
  const bought = isSame ? `Power bought ${hoursText(first.needs.hours)}` : `Power bought ${list(seasons.map((one) => `${hoursText(one.needs.hours)} ${one.inIt}`))}`;
  const label = `${seasons.map((one) => `${one.day}: ${kwh(one.needs.solar.typical)} of spare solar, and ${kwh(one.needs.bought.typical)} bought ${hoursText(one.needs.hours)}`).join('. ')}. ${batteries.map(({ name }) => `${name}. `).join('')}`.trim();
  return card(which, words, kept,
    el('div', { class: 'chart size', role: 'img', 'aria-label': label, draw: (node, width) => drawSize(node, width, { seasons, batteries }) }),
    el('p', { class: 'key', 'aria-hidden': 'true' }, el('span', null, el('i', { class: 'swatch sent' }), 'Spare solar'), el('span', null, el('i', { class: 'swatch bought-outside' }), capitalise(bought.trim()))),
    el('p', { class: 'small muted' }, 'Each figure is the middle value of the season’s days, so the two can come from different days. Spare solar is what this home sends to the grid.',
      seasons.some(({ needs: { hours } }) => hoursText(hours) !== 'all day') && ' Its solar hours are the shortest stretch with every hour in which, over the season, it sends more than it buys.'),
    figuresTable(seasons));
}
