// "Does the size suit this home?" beside the quotes. `app` is described in main.js.

import { typicalNeeds } from '../size.js';
import { checkAmount } from './amounts.js';
import { el, svg, unbroken } from './dom.js';
import { frame, line, rect, text, textWidth } from './draw.js';
import { capitalise, currencyOf, kwh, list } from './format.js';
import { bullets, disclosure, section, table } from './forms.js';
import { seasonsOf } from './places.js';
import { quoteName } from './quote-entry.js';
import { describeSize, hoursText, seasonNames } from './size-words.js';

const HEIGHT = 340;
const ABOVE = 30; // room for the figure over the highest bar
const LABEL = 28; // the height of the name on a line

const known = new WeakMap(); // readings -> { zone, needs }

function needsOf({ readings, zone }) {
  if (known.get(readings)?.zone !== zone) known.set(readings, { zone, needs: typicalNeeds(readings, zone, seasonsOf(zone)) });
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

// `seasons` are { day, needs } with the two seasons that have figures, and `batteries` { capacity, name }.
export function drawSize(node, width, { seasons, batteries }) {
  const most = Math.max(...seasons.flatMap(({ needs }) => [needs.solar.typical, needs.bought.typical]), ...batteries.map(({ capacity }) => capacity)) || 1;
  const base = ABOVE + HEIGHT;
  const y = (value) => base - (value / most) * HEIGHT;
  const gap = width < 420 ? 28 : 48;
  const inset = width < 420 ? 4 : 12;
  const each = (width - 2 * inset - gap * (seasons.length - 1)) / seasons.length;
  const bars = [];
  const figures = [];
  const taken = [];
  seasons.forEach(({ day, needs }, i) => {
    const left = inset + i * (each + gap);
    const bar = (each - 10) / 2;
    [[needs.solar.typical, 'sent'], [needs.bought.typical, 'bought-overnight']].forEach(([value, name], k) => {
      const x = left + k * (bar + 10);
      // The box ends at the base line, which hides the round corners there.
      if (value > 0) bars.push(svg('svg', { x, y: 0, width: bar, height: base }, rect(0, y(value), bar, base - y(value) + 8, name, { rx: 6 })));
      const words = kwh(value);
      figures.push(text(x + bar / 2, y(value) - 7, 'middle', words, 'strong figure'));
      const wide = textWidth(words) * 1.1;
      taken.push({ x: x + bar / 2 - wide / 2, y: y(value) - 22, width: wide, height: 20 });
    });
    figures.push(text(left + each / 2, base + 26, 'middle', day, 'strong day'));
  });
  const lines = batteries.map(({ capacity, name }) => ({ y: y(capacity), name }));
  const labels = placeNames(lines, taken, width);
  frame(node, width, base + 36, bars, line(0, base, width, base, 'base'), lines.map((one) => rect(0, one.y - 2, width, 4, 'holds')), figures,
    labels.map(({ x, top, width: wide, name }) => [rect(x, top, wide, LABEL, 'holds-name', { rx: 8 }), text(x + wide / 2, top + 18.5, 'middle', name, 'holds-text')]));
}

// Batteries of the same size share a line.
function batteriesOf(quotes) {
  const bySize = Map.groupBy(quotes.filter(({ capacity }) => capacity !== undefined), ({ capacity }) => capacity);
  return [...bySize].map(([capacity, some]) => ({
    capacity, name: quotes.length === 1 ? `Battery holds ${capacity} kWh` : `${some.length > 2 ? `${some.length} quotes` : some.map(({ short }) => short).join(', ')}: ${capacity} kWh`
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
  const { state: { quotes, plan }, derived: { meter: { exam } } } = app;
  const card = (...contents) => section('quotes-size', 'Does the size suit this home?', { kind: 'card' }, contents);
  if (!exam?.readings) return card(el('p', null, 'This compares the battery with a typical day in summer and in winter. It needs your meter data.'));

  const needs = needsOf(exam);
  const names = seasonNames(seasonsOf(exam.zone));
  const read = ({ capacity }) => checkAmount(capacity, 'capacity', '', currencyOf(plan.currency)).value;
  const entered = quotes.list.map((quote, index) => ({ name: quoteName(quote, index), short: shorten(quoteName(quote, index)), capacity: read(quote) }));
  const seasons = ['summer', 'winter'].filter((season) => needs[season]).map((season) => ({ day: names[season].day, inIt: names[season].inIt, needs: needs[season] }));
  const typed = entered.filter(({ capacity }) => capacity !== undefined);
  const words = entered.length > 1 && typed.length > 0 && seasons.length > 0
    ? bullets(entered.map(({ name, capacity }) => `${name}${capacity === undefined ? '' : `, ${capacity} kWh`}: ${describeSize(needs, names, capacity)}`))
    : el('p', { id: 'size-text' }, unbroken(describeSize(needs, names, typed[0]?.capacity)));
  if (seasons.length === 0) return card(words);

  const batteries = batteriesOf(entered);
  const [first, ...others] = seasons;
  const isSame = others.every((one) => hoursText(one.needs.hours) === hoursText(first.needs.hours));
  const bought = isSame ? `Power bought ${hoursText(first.needs.hours)}` : `Power bought ${list(seasons.map((one) => `${hoursText(one.needs.hours)} ${one.inIt}`))}`;
  const label = `${seasons.map((one) => `${one.day}: ${kwh(one.needs.solar.typical)} of spare solar, and ${kwh(one.needs.bought.typical)} bought ${hoursText(one.needs.hours)}`).join('. ')}. ${batteries.map(({ name }) => `${name}. `).join('')}`.trim();
  return card(words,
    el('div', { class: 'chart size', role: 'img', 'aria-label': label, draw: (node, width) => drawSize(node, width, { seasons, batteries }) }),
    el('p', { class: 'key', 'aria-hidden': 'true' }, el('span', null, el('i', { class: 'swatch sent' }), 'Spare solar'), el('span', null, el('i', { class: 'swatch bought-overnight' }), capitalise(bought.trim()))),
    el('p', { class: 'small muted' }, 'The middle day of the season. Spare solar is what this home sends to the grid. Power bought leaves out the hours when it usually sends more than it buys.'),
    figuresTable(seasons));
}
