// The year hour by hour: what is bought and sent without the battery and with it, side by side, and any month of it closely.
// `context` is described in report.js.
//
// What is on show is kept in view.year, as { key, isEvery, back, change, month }: every day or typical days, how many views back from
// the latest, the id of what is pointed out (null for nothing, undefined to start with the first) and the month to look at closely.

import { createSchedule } from '../plan.js';
import { capitalise, groupDigits, list, MONTHS, plural, shortMonth } from './format.js';
import { hourText } from './answer-words.js';
import { el, fill } from './dom.js';
import { drawCharts } from './draw.js';
import { choice, disclosure, pager, sectionHead, table } from './forms.js';
import { sourceName } from './meter-entry.js';
import { peakQuarters } from './one-week.js';
import { costWords, lastLook, monthsName, monthsOf, viewsOf } from './periods.js';
import { drawTypical } from './typical-day.js';
import { describeChanges, gatherBlocks } from './year-changes.js';
import { daysOfPicture, drawTypicalYear, hasGaps, yearPicture } from './year-picture.js';

const TALL = 288; // px, for every day
const QUARTERS = 96; // of an hour in a day
const kWh = (value) => `${groupDigits(value)} kWh`;
const byId = (id) => document.getElementById(id);
const nameOf = ({ year, month }) => `${MONTHS[month - 1]} ${year}`;

// [name, bought without the battery, with it, sent without it, with it] for each month with readings. The name says if some of
// the month is missing or not in the file.
export const monthRows = (months) => months.filter(({ isKnown }) => isKnown).map((month) => {
  const { without, with: withIt, mark } = month;
  return [`${nameOf(month)}${mark ? ` (${mark})` : ''}`, ...[without.import, withIt.import, without.export, withIt.export].map(kWh)];
});

// kWh in each hour of an average day of one month, as dayHours() in typical-day.js gives them. null where there are no readings.
export function monthDay({ known, import: bought, export: sent, delivered, gridCharge, solarCharge, ownSolar, ownBought, ownStored }, index) {
  const hours = (value) => Array.from({ length: 24 }, (_, hour) => {
    const at = index * 24 + hour;
    return known[at] > 0 ? (Math.max(value(at), 0) * 60) / known[at] : null;
  });
  return {
    home: hours((at) => bought[at] - delivered[at]), supplied: hours((at) => delivered[at]), charged: hours((at) => gridCharge[at]),
    stored: hours((at) => solarCharge[at]), sent: hours((at) => sent[at] - solarCharge[at] - ownSolar[at]),
    ownBought: hours((at) => ownBought[at]), ownSolar: hours((at) => ownSolar[at]), own: hours((at) => ownSolar[at] + ownBought[at] + ownStored[at])
  };
}

// The hours of the highest rate on any day of some days in a row, and what to call them: { bands, name }, with [from, to] minutes.
export function highestIn(schedule, zone, first, length) {
  const { bands, name } = peakQuarters(schedule, zone, first, length);
  const days = new Array(QUARTERS).fill(0); // how many have the highest rate in each quarter hour
  for (const [from, size] of bands) for (let i = from; i < from + size; i++) days[i % QUARTERS]++;
  const found = [];
  days.forEach((count, i) => {
    if (count === 0) return;
    if (found.at(-1)?.[1] === i * 15) found.at(-1)[1] += 15;
    else found.push([i * 15, (i + 1) * 15]);
  });
  return { bands: found, name: days.every((count) => count === 0 || count === length) ? name : `${name} on some days` };
}

const swatch = (name, words) => el('span', null, el('i', { class: `swatch ${name}` }), words);
const shade = (name, words) => el('span', { class: 'shades' }, words, el('span', { class: 'muted' }, 'less'), el('i', { class: `ramp ${name}` }), el('span', { class: 'muted' }, 'more'));

// What to say of a month that is not all in the file, or null.
function partText({ mark, length, year, month }, exam) {
  if (mark === 'part missing') return 'Some readings of this month are missing. This is what the others come to.';
  if (mark !== 'part') return null;
  const source = capitalise(sourceName(exam));
  return length < new Date(Date.UTC(year, month, 0)).getUTCDate() ? `${source} has ${plural(length, 'day')} of this month.` : `${source} does not have all of this month.`;
}

function monthCard({ details, inputs: { plan, exam }, currency: { symbol }, once }, month, index, isLatest) {
  const hours = monthDay(details.months, index);
  const { bands, name } = once(`highest ${index}`, () => highestIn(once('schedule', () => createSchedule(plan, exam.zone)), exam.zone, details.picture.first + month.from, month.length));
  const { saved, isMore } = costWords(month, symbol);
  const sends = month.without.export > 0;
  const rows = [['supplied', 'Supplied by battery'], ['home', 'Still bought'], month.gridCharge > 0.01 && ['charged', 'Bought to fill the battery'], sends && ['stored', 'Stored from solar'], sends && ['sent', 'Still sent'], month.own > 0 && ['own', 'Used to run the battery']].filter(Boolean);
  const amount = (value) => (value === null ? 'No data' : `${value.toFixed(2)} kWh`);
  const sum = (values) => values.reduce((total, value) => total + value, 0).toFixed(1);
  const title = `A typical day in ${nameOf(month)}`;
  const part = partText(month, exam);
  return el('div', { class: `card${isLatest ? '' : ' screen-only'}`, id: 'year-month' },
    el('div', { class: 'both' }, el('h3', null, title), el('p', { class: `month-saved${isMore ? '' : ' good'}` }, `${saved} ${isMore ? 'more with the battery' : 'saved'} in ${part ? 'these days' : 'the month'}`)),
    part && el('p', null, part),
    el('p', { class: 'key', 'aria-hidden': 'true' }, rows.map(([field, words]) => swatch(field === 'home' ? 'bought' : field, words)), bands.length > 0 && swatch('peak', name)),
    el('div', {
      class: 'chart', role: 'img', 'aria-label': `${title}: the battery supplies ${sum(hours.supplied)} kWh, and ${sum(hours.home)} kWh is still bought to use. The figures are in the table below.`,
      draw: (node, width) => drawTypical(node, width, { hours, bands, name })
    }),
    disclosure('year-month-table', 'Show as a table', table({
      label: `Average kWh in each hour, ${nameOf(month)}`, stacked: false, head: ['Hour', ...rows.map(([, words]) => words)],
      rows: hours.home.map((_, hour) => [hourText(hour), ...rows.map(([field]) => amount(hours[field][hour]))])
    })));
}

// The two pictures of a view. `around` is what to outline in both.
function pictures({ details: { picture, months: hours }, once }, { view, isEvery, months, blocks, around }) {
  const [first, last] = [months[0], months.at(-1)];
  const days = isEvery && once(`days ${view.from}`, () => daysOfPicture(picture, first.from, last.from + last.length - first.from));
  const starts = months.map(({ from }) => from - first.from);
  const card = (side, title) => {
    const total = (field) => kWh(months.reduce((sum, month) => sum + month[side][field], 0));
    const label = `${title}: ${total('import')} bought and ${total('export')} sent, ${monthsName(months)}, ${isEvery ? 'at every time of every day' : 'in each hour of a typical day of each month'}. The figures by month are in the table below.`;
    return el('div', { class: 'card whole' }, el('h3', null, title), isEvery
      ? yearPicture({ picture: days, side, label, tall: TALL, around: around && { ...around, starts } })
      : el('div', { class: 'chart', role: 'img', 'aria-label': label, draw: (node, width) => drawTypicalYear(node, width, { hours, blocks, view, side, around }) }));
  };
  return el('div', { class: `pictures${isEvery ? ' long' : ''}` }, card('without', 'Without battery'), card('with', 'With battery'));
}


export function yearSection(context) {
  const { app: { state: { view: { year: saved } } }, app, details, once, forName, key } = context;
  const { picture, months: hours } = details;
  const all = once('months', () => monthsOf(details));
  const blocks = once('blocks', () => gatherBlocks(hours));
  const views = viewsOf(all.length);
  const now = lastLook(saved, key, { isEvery: false, back: 0, change: undefined, month: null });
  const look = (changes) => {
    app.state.view.year = { ...now, ...changes };
    const section = byId('year');
    fill(section, [...yearSection(context).childNodes]);
    drawCharts(section);
  };
  const showing = (back) => {
    const view = views[back];
    const changes = once(`changes ${back}`, () => describeChanges(hours, blocks, view));
    const at = now.change === null ? -1 : Math.max(changes.findIndex(({ id }) => id === now.change), 0);
    const chosen = changes[at] ?? null;
    return { view, changes, chosen, isEvery: now.isEvery, months: all.slice(view.from, view.from + view.length), blocks, around: chosen && { has: chosen.has, number: at + 1 } };
  };
  const shown = showing(now.back);
  const { view, changes, chosen, months } = shown;
  const isLatest = now.back === 0;
  const sends = all.some(({ without }) => without.export > 0);
  const isStriped = now.isEvery ? once(`gaps ${now.back}`, () => hasGaps(daysOfPicture(picture, months[0].from, months.at(-1).from + months.at(-1).length - months[0].from))) : hours.known.some((minutes, at) => minutes === 0 && hours.isMissing[at] && at >= view.from * 24 && at < (view.from + view.length) * 24);
  const thin = now.isEvery ? [] : months.filter(({ isKnown, mark }) => isKnown && mark === 'part missing');
  const open = now.month !== null && all[now.month]?.isKnown ? now.month : null;
  const isTwice = (month) => months.filter((one) => one.month === month).length > 1;
  const about = now.isEvery ? 'Read down a column to follow one day, from midnight to midnight. Read across to see the year.'
    : 'Read down a column to follow a typical day in that month, from midnight to midnight. Read across to see the seasons.';

  return el('section', { id: 'year', class: 'part', 'aria-labelledby': 'year-title' },
    sectionHead({ id: 'year', title: 'Your year, hour by hour', about: [forName(), el('p', null, about), el('p', { class: 'print-only' }, `${monthsName(all.slice(views[0].from))}.`)] },
      el('div', { class: 'controls' }, choice('Days to show', [[false, 'Typical days'], [true, 'Every day']], now.isEvery, (isEvery) => look({ isEvery })),
        pager({ label: 'Months to show', name: monthsName(months), at: now.back, count: views.length, change: (back) => look({ back, month: null }) }))),
    el('p', { class: 'key', 'aria-hidden': 'true' }, shade('buying', 'Buying from the grid'), sends && shade('sending', 'Sending spare solar'), swatch('plain', 'Little or nothing'), isStriped && swatch('striped', 'No readings')),
    thin.length > 0 && el('p', { class: 'small muted' }, `Some readings are missing in ${list(thin.map(nameOf))}, so ${thin.length === 1 ? 'that month shows' : 'those months show'} the average of the others.`),
    changes.length > 0 && el('div', { class: `changes${isLatest ? '' : ' screen-only'}` }, el('h3', null, 'What the battery changes'),
      el('div', { class: 'change-list' }, changes.map((change, i) => el('button', {
        type: 'button', id: `change-${change.id}`, 'aria-pressed': String(change === chosen), click: () => look({ change: change === chosen ? null : change.id })
      }, el('strong', null, el('span', { class: 'number' }, String(i + 1)), change.title), el('span', null, change.text)))),
      el('p', { class: 'small muted', role: 'status' }, chosen && `Outlined in both pictures: ${chosen.where}.`)),
    el('div', { class: isLatest ? null : 'screen-only' }, pictures(context, shown)),
    !isLatest && el('div', { class: 'print-only' }, pictures(context, { ...showing(0), around: null })),
    disclosure('year-table', 'Show as a table', table({
      label: `Power bought and sent in each month, ${monthsName(months)}`, stacked: false, head: ['Month', 'Bought without battery', 'Bought with battery', 'Sent without battery', 'Sent with battery'], rows: monthRows(months)
    })),
    el('div', { class: 'closer screen-only' }, el('h3', { id: 'closer-title' }, 'Look closer at a month'),
      el('div', { class: 'month-buttons', role: 'group', 'aria-labelledby': 'closer-title' }, months.map((month, i) => month.isKnown && el('button', {
        type: 'button', 'aria-expanded': String(open === view.from + i), click: () => look({ month: open === view.from + i ? null : view.from + i })
      }, `${shortMonth(month.month)}${isTwice(month.month) ? ` ${month.year}` : ''}`)))),
    open !== null && monthCard(context, all[open], open, isLatest));
}
