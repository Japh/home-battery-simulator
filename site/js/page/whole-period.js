// The whole period of an answer: the picture of every day at the meter, and the two charts of every day with a week to look at
// closely. `context` is described in report.js.

import { daysTogether, compareWeeks, EDGE, KNOWN, NO_READINGS, OUTSIDE, shareOf } from '../detail.js';
import { createSchedule } from '../plan.js';
import { DAY, labelParts, timeZone } from '../time.js';
import { boughtByHour, boughtNote, byMonth, describeWeek, exactMoney, periodTitle, sentNote, weekName } from './answer-words.js';
import { gaps, runs, steps } from './chart-parts.js';
import { el, fill, svg } from './dom.js';
import { drawCharts, frame, line, px, rect, text } from './draw.js';
import { dateRange, groupDigits, MONTHS, shortDay } from './format.js';
import { button, disclosure, table } from './forms.js';
import { centsText } from './plan-entry.js';
import { nameHours } from './report-data.js';
import { dateMarks, hasGaps, yearPicture } from './year-picture.js';

const WEEK = 7;
const MANY_WEEKS = 106; // more than this are too long a table

const total = (list) => list.reduce((sum, value) => sum + value, 0);
const byId = (id) => document.getElementById(id);
const kWh = (value) => `${groupDigits(value)} kWh`;

// A choice between a few buttons, as [value, name]. Only one is pressed, or none.
export const choice = (label, options, value, change) => el('div', { class: 'choice', role: 'group', 'aria-label': label },
  options.map(([one, name]) => el('button', { type: 'button', 'aria-pressed': String(one === value), click: () => change(one) }, name)));

export const sectionHead = ({ title, id, about }, ...beside) => el('div', { class: 'head' },
  el('div', null, el('h2', { id: `${id}-title`, tabindex: '-1' }, title), about), beside);

const part = (id, ...contents) => el('section', { id, class: 'part', 'aria-labelledby': `${id}-title` }, contents);

// ---- The picture

// [name, bought without the battery, with it, sent without it, with it] for each calendar month with at least a day of
// readings. The name says if some of the month is not in the file.
export function monthRows({ days }) {
  const months = new Map();
  for (let day = 0; day < days.count; day++) {
    const { year, month } = labelParts((days.first + day) * DAY);
    const key = `${MONTHS[month - 1]} ${year}`;
    const found = months.get(key) ?? { start: day, length: 0, known: 0, whole: 0, missing: 0, all: new Date(Date.UTC(year, month, 0)).getUTCDate() };
    found.length++;
    if (days.outside[day] <= EDGE) found.whole++;
    found.missing += days.missing[day];
    if (days.missing[day] + days.outside[day] < DAY - EDGE) found.known++;
    months.set(key, found);
  }
  return [...months].filter(([, { known }]) => known > 0).map(([name, { start, length, whole, missing, all }]) => {
    const { without, with: withIt } = daysTogether(days, start, length);
    const mark = missing > 0 ? ' (part missing)' : whole < all ? ' (part)' : '';
    return [name + mark, ...[without.import, withIt.import, without.export, withIt.export].map(kWh)];
  });
}

// What to say about all the power bought and sent, 'without' or 'with' the battery: { amounts, bought, sent }.
export function describePeriod({ picture, days }, side, { seasons, feedIn, once = (_, work) => work() }) {
  const all = daysTogether(days, 0, days.count);
  const known = once('bought', () => ({ hours: boughtByHour(picture), left: byMonth(days.first, days.with.import) }));
  return {
    amounts: all[side], sendsSolar: all.without.export > 0,
    bought: boughtNote({ side, without: all.without.import, withIt: all.with.import, ...known, seasons }),
    sent: sentNote({ side, without: all.without.export, withIt: all.with.export, feedIn })
  };
}

export function yearSection(context) {
  const { app, details: { picture, days }, inputs: { plan }, seasons, currency, forName } = context;
  const { picture: side } = app.state.view;
  const { amounts, bought, sent, sendsSolar } = describePeriod(context.details, side, { seasons, feedIn: centsText(plan.exportRate, currency.id), once: context.once });
  const period = dateRange(picture.first * DAY, (picture.first + picture.count) * DAY);
  const isMissing = hasGaps(picture);
  const how = side === 'with' ? 'with the battery' : 'without the battery';
  const item = (name, title, note) => el('div', null, el('span', { class: `swatch large ${name}`, 'aria-hidden': 'true' }), el('p', null, el('strong', null, title), note));
  return part('year',
    sectionHead({
      id: 'year', title: periodTitle(picture.first, picture.count),
      about: [forName(), el('p', null, 'Each day runs from midnight at the top to midnight at the bottom. The stronger the colour, the more power.')]
    }, choice('Show the period', [['without', 'Without battery'], ['with', 'With battery']], side, (value) => app.look({ picture: value }))),
    el('div', { class: 'card whole' }, yearPicture({
      picture, side, label: `Power bought and sent at every time of every day from ${period}, ${how}. ${kWh(amounts.import)} bought. ${bought} ${kWh(amounts.export)} sent. ${sent} The figures by month are in the table below.`
    })),
    el('div', { class: 'legend' },
      item('bought', `${kWh(amounts.import)} bought`, bought), item('sent', `${kWh(amounts.export)} sent`, sent),
      item('plain', 'Plain means neither', sendsSolar ? `The home is running on its own solar${side === 'with' ? ' or battery' : ''}.` : 'Nothing is bought or sent.'),
      isMissing && item('striped', 'Stripes mean no readings', 'The file has nothing for these times.')),
    disclosure('year-table', 'Show as a table', table({
      label: 'Power bought and sent in each month', stacked: false, head: ['Month', 'Bought without battery', 'Bought with battery', 'Sent without battery', 'Sent with battery'], rows: monthRows({ days })
    })));
}

// ---- Every day

// The highest day in either direction, with or without the battery, so that both charts have one scale.
function dayScale({ without, with: withIt }) {
  const most = (field) => Math.max(...[without, withIt].map((side) => side[field].reduce((high, value) => Math.max(high, value), 0)));
  return { up: most('import'), down: most('export') };
}

const TALL = 190;

// The average day in each of so many columns, as { bought, sent, isKnown } lists.
export function gatherDays(days, side, { from, count, columns }) {
  const found = { bought: new Array(columns).fill(0), sent: new Array(columns).fill(0), isKnown: new Array(columns).fill(false) };
  const known = new Array(columns).fill(0);
  for (let i = 0; i < count; i++) {
    const day = from + i;
    const column = Math.floor((i * columns) / count);
    if (days.missing[day] + days.outside[day] >= DAY - 60) continue; // clocks can make a day an hour shorter
    known[column]++;
    found.bought[column] += days[side].import[day];
    found.sent[column] += days[side].export[day];
  }
  for (let column = 0; column < columns; column++) {
    if (known[column] === 0) continue;
    found.isKnown[column] = true;
    found.bought[column] /= known[column];
    found.sent[column] /= known[column];
  }
  return found;
}

// Where the marker of a week is, in px. It is wide enough to be seen.
export function markAt({ from, count }, week, width) {
  const size = Math.max((week.length / count) * width, 10);
  const middle = ((week.start - from + week.length / 2) / count) * width;
  return { x: Math.min(Math.max(middle - size / 2, 0), width - size), width: size };
}

function drawDays(node, width, { days, side, span, scale, week }) {
  const columns = Math.min(span.count, Math.max(Math.floor(width), 1));
  const step = width / columns;
  const room = TALL / (scale.up + scale.down || 1);
  const base = 5 + scale.up * room;
  const shapes = [];
  const layer = (of, names) => {
    const { bought, sent, isKnown } = gatherDays(days, of, { ...span, columns });
    shapes.push(svg('path', { d: steps(bought.map((value) => value * room), base, { step }), class: names[0] }));
    shapes.push(svg('path', { d: steps(sent.map((value) => value * room), base, { step, down: true }), class: names[1] }));
    return isKnown;
  };
  if (side === 'with') layer('without', ['was-bought', 'was-sent']);
  const isKnown = layer(side, ['is-bought', 'is-sent']);
  shapes.push(gaps(runs(isKnown.map((one) => !one)).map(([at, length]) => [at * step, length * step]), 5, TALL));
  const mark = markAt(span, week(), width);
  frame(node, width, TALL + 10, shapes, line(0, base, width, base, 'base'),
    svg('rect', { x: px(mark.x + 1.5), y: 1.5, width: px(mark.width - 3), height: TALL + 7, rx: 5, class: 'week-mark' }));
}

function drawDates(node, width, { first, count }) {
  frame(node, width, 22, dateMarks(first, count, width).map(({ at, name, strong }) => text(at, 16, 'start', name, strong ? 'strong' : null)));
}

// ---- One week, hour by hour

const HOURS = ['home', 'supplied', 'charged', 'sent', 'stored'];

// kWh in each hour of some days: lists of what the home still buys, what the battery supplies and takes from the grid, and
// what is still sent and stored; and whether there are no readings. The hour or two that another clock leaves out of a day
// do not count as that. An hour that comes twice, as clocks go back, has the average of the two.
export function weekHours(picture, start, length) {
  const { slots, why } = picture;
  const each = slots / 24;
  const found = { ...Object.fromEntries(HOURS.map((name) => [name, new Array(length * 24).fill(0)])), isMissing: new Array(length * 24).fill(false) };
  const outside = Array.from({ length }, (_, i) => why.subarray((start + i) * slots, (start + i + 1) * slots).filter((reason) => reason === OUTSIDE).length * picture.slotMinutes);
  for (let hour = 0; hour < length * 24; hour++) {
    const isAbsent = (reason) => reason === NO_READINGS || (reason === OUTSIDE && outside[Math.floor(hour / 24)] > EDGE);
    let known = false;
    for (let cell = (start * 24 + hour) * each; cell < (start * 24 + hour + 1) * each; cell++) {
      if (why[cell] === KNOWN) known = true;
      else if (isAbsent(why[cell])) found.isMissing[hour] = true;
      const share = shareOf(picture, cell);
      found.home[hour] += Math.max(picture.import[cell] - picture.delivered[cell], 0) * share;
      found.supplied[hour] += picture.delivered[cell] * share;
      found.charged[hour] += picture.gridCharge[cell] * share;
      found.sent[hour] += Math.max(picture.export[cell] - picture.solarCharge[cell], 0) * share;
      found.stored[hour] += picture.solarCharge[cell] * share;
    }
    if (known) found.isMissing[hour] = false;
  }
  return found;
}

// The quarter hours of some days, on local clocks, in which the rate is the highest of its month: { bands, name }, with
// [first, length] runs in `bands` and what to call them in `name`.
export function peakQuarters(schedule, zoneName, first, length) {
  const zone = timeZone(zoneName);
  const names = new Set();
  const bands = runs(Array.from({ length: length * 96 }, (_, i) => {
    const [instant] = zone.fromLocal(first * DAY + i * 15);
    const isHighest = instant !== undefined && schedule.statusAt(instant) === 'highest';
    if (isHighest) names.add(schedule.nameAt(instant));
    return isHighest;
  }));
  return { bands, name: nameHours(names).hours };
}

function drawWeek(node, width, { hours, scale, peaks, first, length }) {
  const [top, tall] = [4, 250];
  const step = width / (length * 24);
  const room = tall / (scale.up + scale.down || 1);
  const base = top + scale.up * room;
  const path = (names, down, name) => svg('path', {
    d: steps(hours.home.map((_, hour) => names.reduce((sum, one) => sum + hours[one][hour], 0) * room), base, { step, down }), class: name
  });
  const day = width / length;
  const nameDay = ({ weekday, day: date }) => (day < 36 ? String(date) : shortDay(weekday));
  frame(node, width, top + tall + 26,
    peaks.bands.map(([at, size]) => rect((at / 4) * step, top, (size / 4) * step, tall, 'peak')),
    path(['home', 'supplied', 'charged'], false, 'is-charged'), path(['home', 'supplied'], false, 'is-supplied'), path(['home'], false, 'is-bought'),
    path(['sent', 'stored'], true, 'is-stored'), path(['sent'], true, 'is-sent'),
    gaps(runs(hours.isMissing).map(([at, size]) => [at * step, size * step]), top, tall), line(0, base, width, base, 'base'),
    Array.from({ length }, (_, i) => text(day * (i + 0.5), top + tall + 20, 'middle', nameDay(labelParts((first + i) * DAY)))));
}

function weekTable({ days }, start, length, symbol) {
  return table({
    label: 'Each day of this week', head: ['Day', 'Bought without battery', 'Bought with battery', 'Sent without battery', 'Sent with battery', 'Saved'],
    rows: Array.from({ length }, (_, i) => {
      const { without, with: withIt, saved, missing } = daysTogether(days, start + i, 1);
      const label = (days.first + start + i) * DAY;
      const known = missing < DAY - 60;
      return [`${shortDay(labelParts(label).weekday)} ${labelParts(label).day}${missing > 0 ? ' (part missing)' : ''}`,
        ...[without.import, withIt.import, without.export, withIt.export].map((value) => (known ? `${value.toFixed(1)} kWh` : 'No readings')), known ? exactMoney(saved, symbol) : 'No readings'];
    })
  });
}

const swatch = (name, words) => el('span', null, el('i', { class: `swatch ${name}` }), words);

// What a chosen week belongs to. The choices about a file alone can be the same for two files.
export const weekKey = (file, exam) => `${file.id} ${exam.key}`;

export function daysSection(context) {
  const { app, details: { picture, days }, inputs: { plan, exam: { zone } }, currency: { symbol }, once, forName } = context;
  const { view } = app.state;
  const offset = picture.first - days.first;
  const span = { from: offset, count: picture.count, first: picture.first };
  const length = Math.min(WEEK, picture.count);
  const last = offset + picture.count - length;
  const { most, least } = once('weeks', () => compareWeeks(days));
  const scale = once('day scale', () => dayScale(days));
  const schedule = once('schedule', () => createSchedule(plan, zone));
  const fileKey = weekKey(app.state.file, app.derived.meter.exam);
  const start = () => Math.min(Math.max((view.week?.key === fileKey ? view.week.start : most?.start) ?? offset, offset), last);
  const name = (from) => weekName(days.first + from, length);
  const all = daysTogether(days, 0, days.count);
  const charges = once('charges', () => total([...days.gridCharge]) > 0.01);
  const said = (from) => {
    const { amount, about } = describeWeek(daysTogether(days, from, length), symbol);
    return `${name(from)}. ${amount} ${about}.`;
  };

  const contents = () => {
    const from = start();
    const week = daysTogether(days, from, length);
    const words = describeWeek(week, symbol);
    const hours = weekHours(picture, from - offset, length);
    const peaks = peakQuarters(schedule, zone, days.first + from, length);
    const row = (label, side) => [label, groupDigits(week.without[side]), groupDigits(week.with[side])];
    return [
      el('div', { class: 'card wide' }, el('h3', { id: 'week-title' }, `${name(from)}, hour by hour`),
        el('div', {
          class: 'chart', role: 'img', 'aria-label': `${name(from)}, hour by hour. ${row('Bought', 'import')[1]} kWh bought without the battery and ${row('', 'import')[2]} with it. The figures by day are in the table below.`,
          draw: (node, width) => drawWeek(node, width, { hours, scale: picture.hour, peaks, first: days.first + from, length })
        }),
        el('p', { class: 'key', 'aria-hidden': 'true' }, swatch('supplied', 'Supplied by battery'), swatch('bought', 'Still bought'), charges && swatch('charged', 'Bought to fill the battery'),
          all.without.export > 0 && [swatch('stored', 'Stored from solar'), swatch('sent', 'Still sent')], peaks.bands.length > 0 && swatch('peak', peaks.name), hours.isMissing.includes(true) && swatch('striped', 'No readings')),
        disclosure('week-table', 'Show as a table', weekTable({ days }, from, length, symbol))),
      el('div', { class: 'panel' }, el('p', null, el('span', { class: 'amount' }, words.amount), words.about),
        el('table', null,
          el('thead', null, el('tr', null, el('td', null), el('th', { scope: 'col' }, 'As it was'), el('th', { scope: 'col' }, 'Battery'))),
          el('tbody', null, [row('Bought, kWh', 'import'), row('Sent, kWh', 'export')].map(([label, was, now]) =>
            el('tr', null, el('th', { scope: 'row' }, label), el('td', null, was), el('td', null, el('strong', null, now)))))),
        el('p', { class: 'after' }, words.story))
    ];
  };

  // Moving the marker changes only the marker and the week below, not the rest of the page.
  function show(next) {
    const from = Math.min(Math.max(next, offset), last);
    if (from === start()) return;
    view.week = { key: fileKey, start: from };
    for (const node of document.querySelectorAll('#days .day-chart')) {
      const box = node.querySelector('.week-mark');
      const { x, width } = markAt(span, { start: from, length }, node.querySelector('svg').viewBox.baseVal.width);
      box.setAttribute('x', px(x + 1.5));
      box.setAttribute('width', px(width - 3));
    }
    const slider = byId('week-start');
    slider.value = String(from);
    slider.setAttribute('aria-valuetext', said(from));
    fill(byId('week'), contents());
    drawCharts(byId('week'));
  }
  const point = (event) => {
    if (event.type === 'pointermove' && event.buttons === 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    show(offset + Math.round(((event.clientX - box.left) / box.width) * picture.count - length / 2));
  };
  const go = (found) => () => {
    show(found.start);
    byId('week-start').focus();
  };
  const chart = (side, title) => [
    el('p', { class: 'both' }, el('strong', null, title), el('span', null, `${kWh(all[side].import)} bought, ${kWh(all[side].export)} sent`)),
    el('div', {
      class: 'chart day-chart', role: 'img', 'aria-label': `${title}: ${kWh(all[side].import)} bought, above the line, and ${kWh(all[side].export)} sent, below it. The figures are in the table below.`,
      pointerdown: point, pointermove: point, draw: (node, width) => drawDays(node, width, { days, side, span, scale, week: () => ({ start: start(), length }) })
    })
  ];
  const canCompare = most && least && Math.round(most.saved * 100) !== Math.round(least.saved * 100);
  const isMissing = days.missing.some((minutes) => minutes > 0);
  const weeks = Math.ceil(picture.count / WEEK);
  const daysText = picture.count > WEEK && el('span', { class: 'screen-only' }, 'Move the marker to look closely at any week.');
  return part('days',
    sectionHead({
      id: 'days', title: 'Every day in your file, as it was and with the battery', about: [forName(), el('p', null, 'Both charts cover the whole period and use the same scale. ', daysText)]
    }, canCompare && el('div', { class: 'buttons' }, button('Week it saves most', go(most), { id: 'week-most' }), button('Week it saves least', go(least), { id: 'week-least' }))),
    el('div', { class: 'card spans' }, chart('without', 'As it was'), chart('with', 'With the battery'),
      picture.count > length && el('input', {
        id: 'week-start', type: 'range', 'aria-label': 'Week to look at closely', 'aria-valuetext': said(start()), min: String(offset), max: String(last), step: '1', value: String(start()),
        input: (event) => show(Number(event.target.value))
      }),
      el('div', { class: 'chart', 'aria-hidden': 'true', draw: (node, width) => drawDates(node, width, span) }),
      el('p', { class: 'key', 'aria-hidden': 'true' }, swatch('bought', 'Bought, above the line'), swatch('sent', 'Sent, below the line'), swatch('was', 'How it was'), isMissing && swatch('striped', 'No readings')),
      isMissing && el('p', { class: 'small muted' }, `A day with part of its readings shows only those. ${most ? 'The weeks it saves most and least are picked from those with every reading.' : 'No seven days in a row have every reading, so no week is picked as the best or the worst.'}`),
      disclosure('days-table', 'Show as a table', weeks <= MANY_WEEKS ? table({
        label: 'Every week in your file', stacked: false, head: ['Week', 'Bought without battery', 'Bought with battery', 'Sent without battery', 'Sent with battery', 'Saved'],
        rows: Array.from({ length: weeks }, (_, i) => {
          const week = daysTogether(days, offset + i * WEEK, Math.min(WEEK, picture.count - i * WEEK));
          return [`${weekName(days.first + week.start, week.length)}${week.missing > 0 ? ' (part missing)' : ''}`,
            ...[week.without.import, week.with.import, week.without.export, week.with.export].map(kWh), exactMoney(week.saved, symbol)];
        })
      }) : el('p', null, 'There are too many weeks for a table. The table above has every month, and the one below has each day of the week you choose.'))),
    el('div', { class: 'beside-panel', id: 'week' }, contents()),
    el('p', { class: 'small muted' }, 'The money saved in a week comes from the readings and rates of those days, before any wear.'));
}
