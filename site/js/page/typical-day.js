// A typical day with the battery, hour by hour. `context` is described in report.js.

import { averageDay } from '../results.js';
import { DAY, labelParts } from '../time.js';
import { dayStory, hourStory, hourText, standardTime } from './answer-words.js';
import { el, fill, svg } from './dom.js';
import { frame, hourNames, line, px, rect, text, textScale, textWidth } from './draw.js';
import { MONTHS } from './format.js';
import { choice, disclosure, sectionHead, selectField, table } from './forms.js';
import { centsText } from './plan-entry.js';
import { highestHours, hourly, ratesThroughDay, startingDays } from './report-data.js';

const DAY_NAMES = { all: 'day', weekdays: 'weekday', weekends: 'weekend day' };
const byId = (id) => document.getElementById(id);

// kWh in each hour of an average day, null where there is no data: `home` is what is still bought to use at once, `charged`
// what is bought to fill the battery, and `supplied` what the battery gives; `stored` and `sent` are spare solar. `own` is what the
// battery uses itself, of which `ownBought` is bought and `ownSolar` is spare solar.
export function dayHours(typical, choices) {
  const day = hourly(averageDay(typical, choices));
  const less = (all, part) => all.map((value, hour) => (value === null ? null : Math.max(value - part[hour], 0)));
  return {
    home: less(day.import, day.delivered), supplied: day.delivered, charged: day.gridCharge, stored: day.solarCharge, sent: less(less(day.export, day.solarCharge), day.ownSolar),
    ownBought: day.ownBought, ownSolar: day.ownSolar, own: day.ownSolar.map((value, hour) => (value === null ? null : value + day.ownBought[hour] + day.ownStored[hour]))
  };
}

// The hour in which the battery does the most, giving or taking.
export function busiestHour({ supplied, stored, charged }) {
  const most = (list) => list.reduce((best, value, hour) => (value > list[best] ? hour : best), 0);
  const [gives, takes, fills] = [supplied, stored, charged].map(most);
  if (supplied[gives] > 0.005) return gives;
  return stored[takes] >= charged[fills] ? takes : fills;
}

const TOP = 10;
const TALL = 360;

// A box with round corners at its far end.
function bar(x, base, from, to, width, name, isLast) {
  const [near, far] = [base + from, base + to];
  const radius = isLast ? Math.min(4, Math.abs(far - near), width / 2) : 0;
  const inner = far + Math.sign(near - far) * radius;
  return svg('path', {
    d: `M${px(x)} ${px(near)}V${px(inner)}Q${px(x)} ${px(far)} ${px(x + radius)} ${px(far)}H${px(x + width - radius)}Q${px(x + width)} ${px(far)} ${px(x + width)} ${px(inner)}V${px(near)}Z`, class: name
  });
}

// The names of the highest rate's hours. One that would cover another, or the words in the corner, goes a line lower or away.
export function placeNames(bands, name, corner, width) {
  const size = textWidth(name) * 1.2;
  const placed = [];
  for (const [from, to] of bands) {
    const middle = Math.min(Math.max((from + to) / 2, size / 2), width - size / 2);
    const isFree = (row) => (row > 0 || middle - size / 2 > corner + 8) && placed.every((one) => one.row !== row || Math.abs(one.middle - middle) > size + 8);
    const row = [0, 1].find(isFree);
    if (row !== undefined) placed.push({ middle, row });
  }
  return placed;
}

// `hours` is as from dayHours(). `hour` is the one to mark, if any, and `bands` those of the highest rate, in minutes, called `name`.
export function drawTypical(node, width, { hours, hour = null, bands, name }) {
  const pitch = width / 24;
  const gap = Math.min(3, pitch * 0.2);
  const value = (list, at) => list[at] ?? 0;
  const up = (at) => value(hours.home, at) + value(hours.supplied, at) + value(hours.charged, at) + value(hours.ownBought, at);
  const down = (at) => value(hours.sent, at) + value(hours.stored, at) + value(hours.ownSolar, at);
  const every = Array.from({ length: 24 }, (_, at) => at);
  const [highest, lowest] = [Math.max(...every.map(up)), Math.max(...every.map(down))];
  const plot = TALL - 96; // the words at the top and the bottom stay clear
  const room = plot / (highest + lowest || 1);
  const base = TOP + 52 + highest * room;
  const shapes = [
    bands.map(([from, to]) => rect((from / 1440) * width, TOP, ((to - from) / 1440) * width, TALL, 'peak')), hour !== null && rect(hour * pitch, TOP, pitch, TALL, 'chosen-hour'),
    every.flatMap((at) => [[['home', 'is-bought'], ['supplied', 'is-supplied'], ['charged', 'is-charged'], ['ownBought', 'is-own']], [['sent', 'is-sent'], ['stored', 'is-stored'], ['ownSolar', 'is-own']]].flatMap((stack, below) => {
      let from = 0;
      const boxes = stack.map(([field, look]) => [look, value(hours[field], at) * room]).filter(([, size]) => size >= 0.3);
      return boxes.map(([look, size], i) => {
        const [start, end] = [from, from + size];
        from = end;
        return bar(at * pitch + gap / 2, base, below ? start : -start, below ? end : -end, pitch - gap, look, i === boxes.length - 1);
      });
    })),
    line(0, base, width, base, 'base'), text(0, TOP + 14, 'start', 'Coming from the grid', 'strong over'), text(0, TOP + TALL - 4, 'start', 'Going to the grid', 'strong over'),
    placeNames(bands.map(([from, to]) => [(from / 1440) * width, (to / 1440) * width]), name, textWidth('Coming from the grid') * 1.2, width)
      .map(({ middle, row }) => text(middle, TOP + 14 + row * 18, 'middle', name, 'strong')),
    hourNames((at) => at * pitch, TOP + TALL + 22)
  ];
  frame(node, width, TOP + TALL + 28, shapes);
}

const amount = (value) => (value === null ? 'No data' : `${value.toFixed(2)} kWh`);

export function daySection(context) {
  const { app, details: { typical, days: period }, inputs: { plan, exam: { zone } }, currency, seasons, once, forName } = context;
  const { view } = app.state;
  const days = view.days ?? startingDays(plan);
  const season = view.month === null ? seasons.find(({ id }) => id === view.season) ?? null : null;
  const months = view.month === null ? season?.months ?? null : [view.month];
  const hours = once(`day ${months} ${days}`, () => dayHours(typical, { months, days }));
  const none = hours.home.every((value) => value === null);
  const rates = ratesThroughDay(plan, months, days);
  const prices = rates && [...new Set(rates.map(({ rate }) => rate))];
  const { bands, rate: highest, name } = highestHours(plan, months, days);
  const { year } = labelParts((period.first + period.count - 1) * DAY);
  const { note, about, label, hourHead, nameOf, onWall } = standardTime(plan, zone, year);
  const charges = period.gridCharge.some((value) => value > 0);
  const sends = period.without.export.some((value) => value > 0);
  const uses = period.own.some((value) => value > 0);
  const hourNow = () => view.hour ?? busiestHour(hours);
  const rows = [
    ['supplied', 'Supplied by battery'], ['home', 'Still bought'], charges && ['charged', 'Bought to fill the battery'], sends && ['stored', 'Stored from solar'], sends && ['sent', 'Still sent'], uses && ['own', 'Used to run the battery']
  ].filter(Boolean);
  const looks = { home: 'bought' };
  const rateAt = (hour) => rates?.find(({ from, to }) => from <= hour * 60 && to >= (hour + 1) * 60)?.rate ?? null;
  const said = (hour) => `${nameOf(hour)}: ${rows.map(([field, name]) => `${name.toLowerCase()} ${amount(hours[field][hour])}`).join(', ')}`;

  const panel = () => {
    const hour = hourNow();
    const rate = rateAt(hour);
    const known = hours.home[hour] !== null;
    return [
      el('h3', null, nameOf(hour)), onWall(hour) && el('p', { class: 'on-wall' }, onWall(hour)),
      el('dl', { class: 'flows' }, rows.map(([field, name]) => el('div', null, el('dt', null, el('i', { class: `swatch ${looks[field] ?? field}`, 'aria-hidden': 'true' }), name), el('dd', null, amount(hours[field][hour]))))),
      el('p', { class: 'after' }, known && hourStory({ supplied: hours.supplied[hour], stored: hours.stored[hour], charged: hours.charged[hour], own: hours.own[hour], rate, feedIn: plan.exportRate, currency }),
        rate !== null && ` Power costs ${centsText(rate, currency.id)} a kWh then.`)
    ];
  };

  // Moving through the hours changes only the chart and the panel beside it, not the rest of the page.
  function show(hour) {
    if (hour === hourNow()) return;
    view.hour = hour;
    const slider = byId('day-hour');
    slider.value = String(hour);
    slider.setAttribute('aria-valuetext', said(hour));
    fill(byId('day-panel'), panel());
    const chart = byId('day-chart');
    chart.handlers.draw(chart, chart.clientWidth / textScale());
  }
  const point = ({ currentTarget, clientX }) => {
    const box = currentTarget.getBoundingClientRect();
    show(Math.min(23, Math.max(0, Math.floor(((clientX - box.left) / box.width) * 24))));
  };
  const which = view.month !== null ? ` in ${MONTHS[view.month - 1]}` : season ? ` ${season.when}` : '';
  const isEven = bands.length > 0 || (rates && prices.length === 1);

  return el('section', { id: 'day', class: 'part', 'aria-labelledby': 'day-title' },
    sectionHead({
      id: 'day', title: `A typical ${DAY_NAMES[days]}${which} with the battery`, about: [forName(), el('p', null, none ? 'There is no data for this choice.' : `${dayStory(hours)}${about}`)]
    }, choice('Time of year', [['year', 'All year'], ...seasons.map(({ id, name }) => [id, name])], view.month === null ? season?.id ?? 'year' : null, (id) => app.look({ season: id, month: null }))),
    !none && el('div', { class: 'beside-panel' },
      el('div', { class: 'card wide' }, note && el('p', { class: 'care' }, el('strong', null, note[0]), ` ${note[1]}`),
        el('div', {
          id: 'day-chart', class: 'chart day-chart', role: 'img', 'aria-label': `Average power coming from and going to the grid in each hour, and what the battery supplies and stores. ${label}The figures are in the table below.`,
          pointermove: point, pointerdown: point,
          draw: (node, width) => drawTypical(node, width, { hours, hour: hourNow(), bands, name: `${name}, ${centsText(highest, currency.id)}` })
        }),
        el('input', {
          id: 'day-hour', type: 'range', 'aria-label': 'Hour of the day', 'aria-valuetext': said(hourNow()), min: '0', max: '23', step: '1', value: String(hourNow()), input: (event) => show(Number(event.target.value))
        }),
        !isEven && el('p', { class: 'small muted' }, 'Your rates are not the same on all of these days, so the hours of the highest rate are not marked.'),
        disclosure('day-table', 'Show as a table', table({
          label: 'Average kWh in each hour', stacked: false, head: [hourHead, ...rows.map(([, name]) => name)],
          rows: hours.home.map((_, hour) => [hourText(hour), ...rows.map(([field]) => amount(hours[field][hour]))])
        }))),
      el('div', { class: 'panel', id: 'day-panel' }, panel())),
    disclosure('day-choices', 'More choices', el('div', { class: 'filters' },
      selectField({
        id: 'day-month', label: 'Month', value: view.month ?? 0, options: [[0, 'As chosen above'], ...MONTHS.map((name, m) => [m + 1, name])], change: (value) => app.look({ month: Number(value) || null })
      }),
      selectField({
        id: 'day-days', label: 'Days', value: days, options: [['all', 'Every day'], ['weekdays', 'Monday to Friday'], ['weekends', 'Saturday and Sunday']], change: (value) => app.look({ days: value })
      }))));
}
