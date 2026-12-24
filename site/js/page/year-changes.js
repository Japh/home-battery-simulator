// What the battery changes in the pictures of a year: which hours of which months, how much, and in words. Everything comes from the
// readings, the rates and what the battery did in the months on show. Nothing is said that is not seen in the pictures.
// `hours` is from examineBattery() in detail.js, as `months`.

import { runs } from './chart-parts.js';
import { clockTime, groupDigits, list as inWords, percent, shortMonth } from './format.js';
import { busiestHours, busiestStretches, stretchesText } from './meter-entry.js';

const HOURS = 24;
const SOME = 1; // kWh, or it is not worth a sentence
const MOST = 0.8; // of the kWh are in the hours that are outlined
const VISIBLE = 0.1; // of the strongest colour
const FAINTER = 0.9; // a colour that fades has no more left than this
const SEEN = 0.03; // of the strongest colour, and loses at least this much
const STRONG = 0.98; // of the blocks are no stronger than the strongest colour

const kWh = (value) => `${groupDigits(value)} kWh`;
const every = Array.from({ length: HOURS }, (_, hour) => hour);
const total = (values) => values.reduce((sum, value) => sum + value, 0);

// The average power in each block of a month and an hour, in kW: { without, with, strong }. It is above zero if more is bought
// than sent, and below if more is sent. `strong` has the power bought and the power sent that get the strongest colour, the same
// for every view and both sides. All but a few blocks are at or below it.
export function gatherBlocks({ list, known, import: bought, export: sent, delivered, gridCharge, solarCharge, ownSolar, ownBought }) {
  const average = (net) => Float64Array.from({ length: list.length * HOURS }, (_, at) => (known[at] > 0 ? (net(at) * 60) / known[at] : 0));
  const [without, withIt] = [average((at) => bought[at] - sent[at]), average((at) => bought[at] + gridCharge[at] + ownBought[at] - delivered[at] - sent[at] + solarCharge[at] + ownSolar[at])];
  const strongest = (sign) => {
    const powers = [...without, ...withIt].map((value) => value * sign).filter((value) => value > 0.001).sort((a, b) => a - b);
    return powers[Math.floor(powers.length * STRONG)] ?? 1;
  };
  return { without, with: withIt, strong: [strongest(1), strongest(-1)] };
}

// "May to Sep", "Jan and Nov to Dec", or null for every month of the view.
export function namesOf(months, chosen) {
  if (chosen.length === months.length) return null;
  const isTwice = ({ month }) => months.filter((one) => one.month === month).length > 1;
  const name = (i) => `${shortMonth(months[i].month)}${isTwice(months[i]) ? ` ${months[i].year}` : ''}`;
  return inWords(runs(months.map((_, i) => chosen.includes(i))).map(([from, length]) => (length === 1 ? name(from) : `${name(from)} to ${name(from + length - 1)}`)));
}

const inWindows = (windows) => (hour) => windows.some(({ from, length }) => (hour - from + HOURS) % HOURS < length);
const between = (windows) => (windows[0].length === HOURS ? 'at any time of day' : stretchesText(windows));

// The hours outlined in words, from the rows of the first month if all of them have the same.
function hoursIn(rows) {
  if (rows.some((row) => row.some((value, hour) => value !== rows[0][hour]))) return 'the hours of the highest rate in each month';
  const parts = runs(rows[0]);
  if (parts.length === 1 && parts[0][1] === HOURS) return 'the whole day';
  if (parts.length > 1 && rows[0][0] && rows[0][HOURS - 1]) { // past midnight is one stretch
    const [, early] = parts.shift();
    parts.at(-1)[1] += early;
  }
  return inWords(parts.map(([from, length]) => `${clockTime(from * 60)} to ${clockTime(((from + length) % HOURS) * 60)}`));
}

// Up to four things to point out in the months of a view, as { id, title, text, where, has }. `has(column, hour)` tells whether that
// block is outlined, with columns counted from the start of the view, and `where` says which ones they are.
export function describeChanges(hours, blocks, view) {
  const months = hours.list.slice(view.from, view.from + view.length);
  const all = months.map((_, i) => i);
  const at = (column, hour) => (view.from + column) * HOURS + hour;
  const byHour = (name, columns = all) => every.map((hour) => total(columns.map((column) => hours[name][at(column, hour)])));
  const byMonth = (name) => all.map((column) => total(every.map((hour) => hours[name][at(column, hour)])));
  const sumOf = (name) => total(byMonth(name));
  const [bought, supplied] = [sumOf('import'), sumOf('delivered')];
  const [boughtDear, suppliedDear] = [sumOf('dear'), sumOf('dearSupplied')];

  // How strong the colour of power bought (1) or sent (-1) is in some blocks: the average and the strongest, from 0 to 1.
  const look = (side, sign, has) => {
    const values = all.flatMap((column) => every.filter((hour) => has(column, hour)).map((hour) => Math.max(sign * blocks[side][at(column, hour)], 0) / blocks.strong[sign > 0 ? 0 : 1]));
    return { mean: total(values) / values.length, most: Math.max(...values) };
  };
  const fades = (sign, has) => {
    const [before, after] = ['without', 'with'].map((side) => look(side, sign, has));
    return before.most >= VISIBLE && after.mean <= before.mean * FAINTER && before.mean - after.mean >= SEEN;
  };
  const found = [];
  const add = (id, title, columns, isIn, say) => {
    const has = (column, hour) => columns.includes(column) && isIn(column, hour);
    const names = namesOf(months, columns);
    const rows = columns.map((column) => every.map((hour) => has(column, hour)));
    found.push({ id, title, text: say(has).filter(Boolean).join(' '), where: `${hoursIn(rows)}, ${names ?? 'in every month shown'}`, has });
  };
  // The months with much of something, compared with the one that has the most of it.
  const busyMonths = (name, share) => {
    const amounts = byMonth(name);
    return all.filter((column) => amounts[column] > 0 && amounts[column] >= Math.max(...amounts) * share);
  };

  const stored = sumOf('solarCharge');
  if (stored >= SOME) {
    const columns = busyMonths('solarCharge', 0.05);
    const windows = busiestStretches(byHour('solarCharge', columns), MOST);
    add('solar', 'Spare solar', columns, (_, hour) => inWindows(windows)(hour),
      (has) => [fades(-1, has) && 'The yellow fades.', `${kWh(stored)} of spare solar is stored, not sent.`]);
  }

  const charged = sumOf('gridCharge');
  if (charged >= SOME) {
    const columns = busyMonths('gridCharge', 0.05);
    const windows = busiestStretches(byHour('gridCharge', columns), MOST);
    add('fill', 'Cheaper power', columns, (_, hour) => inWindows(windows)(hour), (has) => {
      const [before, after] = ['without', 'with'].map((side) => look(side, 1, has));
      const isMore = after.most >= VISIBLE && after.mean >= before.mean + VISIBLE / 2;
      return [isMore && (before.most < VISIBLE ? 'New purple appears.' : 'The purple gets stronger.'), `The battery takes ${kWh(charged)} from the grid at the lowest rate, for when power costs more.`];
    });
  }

  const isDear = boughtDear >= SOME && suppliedDear >= SOME;
  if (isDear) {
    const isIn = (column, hour) => hours.dearMinutes[at(column, hour)] >= hours.known[at(column, hour)] * 0.1 && hours.dearMinutes[at(column, hour)] > 0;
    const columns = all.filter((column) => every.some((hour) => isIn(column, hour)));
    add('supply', 'When power costs most', columns, isIn,
      (has) => [fades(1, has) && 'The purple fades.', `The battery supplies ${percent(suppliedDear / boughtDear)} of what you bought at the highest rate.`]);
  } else if (supplied >= SOME) {
    const windows = [busiestHours(byHour('delivered'), MOST)];
    const isIn = inWindows(windows);
    const inside = (name) => total(byHour(name).filter((_, hour) => isIn(hour)));
    add('supply', 'Power from the battery', all, (_, hour) => isIn(hour),
      (has) => [fades(1, has) && 'The purple fades.', `The battery supplies ${percent(inside('delivered') / inside('import'))} of what you bought ${between(windows)}.`]);
  }

  // Where there is a highest rate, only that is worth counting: at other times the battery may be empty because it was used well.
  const name = boughtDear >= SOME ? 'dearEmpty' : 'empty';
  const short = sumOf(name);
  if (supplied >= SOME && short >= SOME && short >= (boughtDear >= SOME ? boughtDear : bought) * 0.03) {
    const third = busyMonths(name, 1 / 3);
    const columns = total(third.map((column) => byMonth(name)[column])) * MOST > short / 2 ? third : all;
    const windows = busiestStretches(byHour(name, columns), MOST);
    const names = namesOf(months, columns);
    add('empty', 'When it runs out', columns, (_, hour) => inWindows(windows)(hour), (has) => [
      look('with', 1, has).most >= VISIBLE && 'Some purple stays.',
      `The battery is ${hours.hasReserve ? 'down to what is kept for blackouts' : 'empty'} while ${kWh(short)} is still bought${name === 'empty' ? '' : ' at the highest rate'}, mostly ${between(windows)}${names ? `, ${names}` : ''}.`
    ]);
  }
  return found;
}
