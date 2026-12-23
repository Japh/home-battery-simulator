// "Paint your peak hours": the plan's times as two rows of hours that can be painted with the mouse, a finger or the
// keyboard. paint.js has the rules, and `app` is described in main.js.
//
// A stroke is what one press, drag or run of Shift and arrows paints: everything between the hour it began on and the
// one it has got to. Each move paints again from the plan as it was before the stroke, so going back takes hours off again.

import { el, svg } from './dom.js';
import { clockTime, list, MONTHS } from './format.js';
import { button, disclosure, selectField, table } from './forms.js';
import { addGroup, groupName, hasHours, MOST_RATES, typeOf } from './plan-entry.js';
import { appliesIn, describeCell, describePlan, hasOverlap, isExact, isSeasonal, marksOf, OTHER, OTHER_NAME, paint, ROWS, rowsOf } from './paint.js';
import { labelsText, markTyped, MATCH, sourceText } from './plan-times.js';
import { hourly } from './report-data.js';
import { typicalDay } from '../results.js';
import { timesNote } from './times-note.js';

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const TICKS = [0, 4, 6, 8, 12, 16, 18, 20];
const FIRST = { row: 0, hour: 0 };
const SLIP = 8; // px a finger can move and still only tap

const hourText = (hour) => `${clockTime(hour * 60)} to ${clockTime((hour + 1) * 60)}`;
const cellId = ({ row, hour }) => `hour-${row}-${hour}`;

export const monthShown = ({ view }) => view.stripMonth ?? new Date().getMonth() + 1;

// The class with the colour of a rate, by its place in the plan.
export const paintClass = ({ groups }, id) => `paint-${id === OTHER ? OTHER : groups.findIndex((group) => group.id === id) + 1}`;

const nameOf = ({ groups }) => (id) => {
  const index = groups.findIndex((group) => group.id === id);
  return index < 0 ? OTHER_NAME : groupName(groups[index], index);
};

// The rate that is painted with: the one chosen if it applies in the month shown, or else the first that does.
function brushOf({ plan, view }) {
  const month = monthShown({ view });
  const usable = plan.groups.filter((group) => appliesIn(group, month));
  if (view.brush === OTHER && plan.groups.length > 1) return OTHER;
  return (usable.find(({ id }) => id === view.brush) ?? usable[0])?.id ?? null;
}

// Why some hours were left as they are. See the rules of paint().
function stuckText(plan, blocked, nights) {
  const names = (groups) => list(groups.map(({ id }) => nameOf(plan)(id)));
  if (nights.length > 0) return `Nothing was changed. ${names(nights)} runs past midnight, and only in some months. Clear its hours after midnight first, or type exact times.`;
  return `${names(blocked)} ${blocked.length === 1 ? 'covers' : 'cover'} some of these hours in other months too, so those were left as they are. To change them in all of those months, clear them first with “${OTHER_NAME}”.`;
}

// ---- Painting

let stroke = null; // { from, to, id, month, before, isDone, shift }, or { waiting } for a finger that may be about to scroll
let isHandled = false; // was the click that follows already dealt with?

function begin(app, from, isExtending = false) {
  const { plan, view } = app.state;
  const id = brushOf(app.state);
  if (id === null) return null;
  const month = monthShown(app.state);
  const { type, groups, next, timesFrom, undo } = plan;
  // Pressing an hour that has the colour already clears it.
  const isPainted = !isExtending && rowsOf(plan, month)[from.row][from.hour].id === id;
  view.cell = from;
  return { from, to: null, id: isPainted ? OTHER : id, month, before: { type, groups, next, timesFrom, undo }, isDone: false, shift: 0 };
}

// Paints with the pointer. A note that comes or goes above the hours moves them. The page scrolls to make up for it
// where it can, as the focus is on an hour. The rest is `shift`, so that the pointer stays on the row it was on.
function extendAt(app, grid, to) {
  const { top } = grid.getBoundingClientRect();
  extend(app, to);
  if (stroke) stroke.shift += grid.getBoundingClientRect().top - top;
}

function extend(app, to) {
  if (!stroke || (stroke.to?.row === to.row && stroke.to.hour === to.hour)) return;
  const { from, id, month, before } = stroke;
  const { plan, view } = app.state;
  stroke.to = to;
  const inOrder = (a, b) => (a < b ? [a, b] : [b, a]);
  const [top, bottom] = inOrder(from.row, to.row);
  const { blocked, nights, ...changed } = paint({ ...plan, ...before }, { rows: top === bottom ? [top] : [top, bottom], hours: inOrder(from.hour, to.hour), id, month });
  const looks = { cell: to, stuck: blocked.length + nights.length > 0 ? { groups: changed.groups, text: stuckText(plan, blocked, nights) } : null };
  const isChanged = changed.groups.some((group, i) => group !== before.groups[i]) || changed.type !== before.type;
  if (!isChanged && !stroke.isDone) {
    app.look(looks); // nothing to paint
    return;
  }
  stroke.isDone = true;
  app.edit(() => {
    Object.assign(view, looks);
    Object.assign(plan, changed);
    markTyped(plan);
  });
}

// Takes back what a stroke did, as when the browser turns it into scrolling.
function giveUp(app) {
  if (stroke?.isDone) app.edit(() => Object.assign(app.state.plan, stroke.before));
  stroke = null;
}

function nearestCell(grid, { clientX, clientY }) {
  let nearest = null;
  for (const cell of grid.querySelectorAll('.hour')) {
    const { left, right, top, bottom } = cell.getBoundingClientRect();
    const distance = Math.max(left - clientX, clientX - right, 0) ** 2 + Math.max(top - clientY, clientY - bottom, 0) ** 2;
    if (!nearest || distance < nearest.distance) nearest = { cell, distance };
  }
  return cellAt(nearest.cell);
}

function cellAt(node) {
  const [, row, hour] = /^hour-(\d)-(\d+)$/.exec(node?.closest('.hour')?.id) ?? [];
  return row === undefined ? null : { row: Number(row), hour: Number(hour) };
}

const pointing = (app) => ({
  pointerdown(event) {
    const cell = cellAt(event.target);
    if (!cell || event.button !== 0 || !event.isPrimary) return;
    isHandled = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    // A finger may be about to scroll the page. That is known once it moves or lets go.
    if (event.pointerType !== 'mouse') {
      stroke = { waiting: cell, x: event.clientX };
      return;
    }
    app.focus(cellId(cell));
    stroke = begin(app, cell);
    extendAt(app, event.currentTarget, cell);
  },
  mousedown: (event) => event.preventDefault(), // the focus is on the hour already
  pointermove(event) {
    if (!stroke) return;
    if (event.pointerType === 'mouse' && event.buttons === 0) { // it was let go somewhere else
      stroke = null;
      return;
    }
    if (stroke.waiting) {
      if (Math.abs(event.clientX - stroke.x) < SLIP) return;
      const { waiting } = stroke;
      app.focus(cellId(waiting));
      stroke = begin(app, waiting);
      extendAt(app, event.currentTarget, waiting);
    }
    if (stroke && event.currentTarget.hasPointerCapture(event.pointerId)) {
      extendAt(app, event.currentTarget, nearestCell(event.currentTarget, { clientX: event.clientX, clientY: event.clientY + stroke.shift }));
    }
  },
  pointerup() {
    if (stroke?.waiting) {
      const { waiting } = stroke;
      app.focus(cellId(waiting));
      stroke = begin(app, waiting);
      extend(app, waiting);
    }
    stroke = null;
  },
  pointercancel() {
    isHandled = false;
    if (stroke?.waiting) stroke = null;
    giveUp(app);
  },
  // A screen reader can press an hour without any pointer.
  click(event) {
    const cell = cellAt(event.target);
    if (cell && !isHandled) {
      stroke = begin(app, cell);
      extend(app, cell);
      stroke = null;
    }
    isHandled = false;
  },
  // Anything may have changed by the time someone comes back.
  focusout(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) stroke = null;
  }
});

const MOVES = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0], Home: [0, -23], End: [0, 23] };

function pressKey(app, event) {
  const at = cellAt(event.target);
  if (!at || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    if (event.repeat) return;
    stroke = begin(app, at);
    extend(app, at);
    return;
  }
  const move = MOVES[event.key];
  if (!move) return;
  event.preventDefault();
  const limit = (value, most) => Math.min(Math.max(value, 0), most);
  const to = { row: limit(at.row + move[0], ROWS.length - 1), hour: limit(at.hour + move[1], 23) };
  if (event.shiftKey) {
    // Goes on with what Space began, or starts painting here.
    if (!stroke || stroke.waiting) stroke = begin(app, at, true);
    extend(app, to);
  } else {
    stroke = null;
    app.look({ cell: to });
  }
  app.focus(cellId(to));
}

// ---- The bars: power bought in each hour of the day

const known = new WeakMap(); // readings -> Map of the bars for each zone and clock

export function boughtByHour({ readings, zone }, clock) {
  if (!known.has(readings)) known.set(readings, new Map());
  const made = known.get(readings);
  const key = `${zone} ${clock}`;
  if (!made.has(key)) made.set(key, hourly(typicalDay(readings, null, zone, { clock })).import);
  return made.get(key);
}

const barsNow = ({ state: { plan }, derived: { meter: { exam }, times } }) =>
  (exam?.readings ? boughtByHour(exam, times.clocksMove && plan.clock === 'standard' ? 'standard' : 'local') : null);

function bar(kwh, most, hour, name) {
  const share = kwh === null || most === 0 ? 0 : Math.max((kwh / most) * 100, 1);
  // It goes on below its box, which cuts off the round corners there.
  return svg('svg', { class: `power at-${hour} ${name}` }, kwh !== null && svg('rect', { x: '0', y: `${(100 - share).toFixed(1)}%`, width: '100%', height: '110%', rx: '4' }));
}

export function describeBars(bars) {
  const most = Math.max(...bars.map((kwh) => kwh ?? 0));
  if (most === 0) return 'This home bought no power.';
  return `Power this home buys in each hour, on average. The most is ${hourText(bars.indexOf(most))}, with ${most.toFixed(2)} kWh.`;
}

// ---- The rows

// An hour that is not one rate throughout: across are its minutes, and down are the days of the row.
const partDrawing = (plan, days) => svg('svg', { class: 'parts', 'aria-hidden': 'true' }, days.flatMap((parts, i) => parts.map(({ from, to, id }) => svg('rect', {
  x: `${(((from % 60) / 60) * 100).toFixed(2)}%`, y: `${((i / days.length) * 100).toFixed(2)}%`,
  width: `${(((to - from) / 60) * 100).toFixed(2)}%`, height: `${(100 / days.length).toFixed(2)}%`, class: paintClass(plan, id)
}))));

function cellOf(app, marks, row, cell, hour) {
  const { plan, view } = app.state;
  const at = view.cell ?? FIRST;
  const index = plan.groups.findIndex((group) => group.id === cell.id);
  return el('div', {
    role: 'gridcell', id: cellId({ row, hour }), class: `hour at-${hour} ${cell.id === null ? 'mixed' : paintClass(plan, cell.id)}`,
    tabindex: at.row === row && at.hour === hour ? '0' : '-1',
    'aria-label': `${ROWS[row].name}, ${hourText(hour)}: ${describeCell(cell, nameOf(plan))}`
  }, cell.id === null ? partDrawing(plan, cell.days) : plan.groups.length > 1 && index >= 0 && el('span', { 'aria-hidden': 'true' }, marks[index]));
}

function hoursGrid(app, rows, error) {
  const { plan } = app.state;
  const bars = barsNow(app);
  const most = bars && Math.max(...bars.map((kwh) => kwh ?? 0));
  const marks = marksOf(plan);
  // Where the rows are cut into two or three parts, each part has the names again.
  const names = (line, text, props) => [el('span', { class: `line-name ${line}`, ...props }, text),
    ...[2, 3].map((part) => el('span', { class: `line-name ${line} again-${part}`, 'aria-hidden': 'true' }, text))];
  // The list of what to fix leads here, and on to the hour that the keys start from.
  const goIn = (event) => { if (event.target === event.currentTarget) app.focus(cellId(app.state.view.cell ?? FIRST)); };
  return el('div', { class: 'hours', id: 'plan-type', tabindex: '-1', focus: goIn },
    bars && el('div', { class: 'line bars', 'aria-hidden': 'true' }, names('of-bars', 'Power bought'),
      bars.map((kwh, hour) => bar(kwh, most, hour, rows[0][hour].id === null ? 'paint-other' : paintClass(plan, rows[0][hour].id)))),
    el('div', {
      class: 'line grid-of-hours', role: 'grid', 'aria-label': 'Hours of the day and their rates', 'aria-describedby': error ? 'plan-type-error plan-keys' : 'plan-keys',
      keydown: (event) => pressKey(app, event), ...pointing(app)
    }, rows.map((row, i) => el('div', { class: `line row-${i}`, role: 'row' }, names(`of-row-${i}`, ROWS[i].short, { role: 'rowheader', 'aria-label': ROWS[i].name }),
      row.map((cell, hour) => cellOf(app, marks, i, cell, hour))))),
    el('div', { class: 'line ticks', 'aria-hidden': 'true' }, TICKS.map((hour) => el('span', { class: `tick at-${hour}` }, clockTime(hour * 60))), el('span', { class: 'tick last' }, clockTime(1440))));
}

// ---- Around them

function chooser(app) {
  const { plan, view } = app.state;
  const add = button('Add another rate', () => {
    let group;
    app.edit(() => {
      group = addGroup(plan);
      markTyped(plan);
      view.brush = group.id;
    });
    app.focus(`rate-${group.id}-hours`);
  }, { kind: 'link', id: 'plan-add-rate' });
  if (plan.type === 'flat') return null;
  if (plan.groups.length === 1) return el('p', { class: 'more-rates' }, 'Does your plan have a shoulder rate as well? ', add);
  const marks = marksOf(plan);
  const brush = brushOf(app.state);
  const month = monthShown(app.state);
  const choose = (id) => {
    const group = plan.groups.find((one) => one.id === id);
    // A rate that does not apply in the month shown brings a month in which it does.
    const isAway = group && !appliesIn(group, month) && group.chosenMonths.length > 0;
    app.look({ brush: id, stuck: null, ...(isAway ? { stripMonth: Math.min(...group.chosenMonths) } : {}) });
  };
  const option = (id, inputId, name, mark) => el('div', { class: 'option brush' },
    el('input', {
      type: 'radio', name: 'plan-brush', id: inputId, checked: brush === id, change: () => choose(id),
      'aria-invalid': app.problem(inputId) ? 'true' : null, 'aria-describedby': app.problem(inputId) ? `${inputId}-error` : null
    }),
    el('label', { for: inputId }, el('i', { class: `swatch ${paintClass(plan, id)}`, 'aria-hidden': 'true' }, mark), el('span', null, name)));
  const errors = plan.groups.map(({ id }) => `rate-${id}-hours`).filter(app.problem);
  return el('div', { class: 'brushes', id: 'plan-brushes' },
    el('fieldset', null, el('legend', null, 'Rate to paint'),
      el('div', { class: 'brush-list' }, plan.groups.map((group, i) => option(group.id, `rate-${group.id}-hours`, groupName(group, i), marks[i])), option(OTHER, 'brush-other', OTHER_NAME, ''),
        plan.groups.length >= MOST_RATES ? el('p', { id: 'plan-add-rate', tabindex: '-1' }, `You can enter up to ${MOST_RATES} rates.`) : add)),
    errors.map((id) => el('p', { class: 'error', id: `${id}-error` }, el('span', null, app.problem(id)))));
}

function top(app) {
  const { state: { plan }, derived: { times, meter } } = app;
  const isFlat = plan.type === 'flat';
  const several = plan.groups.length > 1 && !isFlat;
  const isPeak = plan.groups.length === 1 && /^peak$/i.test(plan.groups[0].name.trim());
  const isInUse = typeOf(plan) === 'times' && plan.timesFrom === 'file' && plan.filled.suggested === times.suggested;
  const isOffered = times.suggested && !isInUse && times.difference !== 'same' && times.difference !== 'different' && times.difference !== 'clock' && !plan.undo;
  return el('div', { class: 'painter-top', id: 'plan-top' },
    el('div', null, el('h2', { id: 'plan-check-title', tabindex: '-1' }, isPeak ? 'Paint your peak hours' : 'Paint your hours'),
      el('p', null, several ? 'Choose a rate, then click or drag across its hours. Click again to clear them.' : 'Click or drag across the hours that cost more.',
        meter.exam?.readings ? ` The bars show when this home buys power${times.clocksMove && plan.clock === 'standard' ? ', on standard time' : ''}.` : ' With a meter file, bars here show when your home buys power.')),
    el('div', { class: 'painter-buttons' },
      button('One rate all day', () => app.edit(() => { plan.type = isFlat ? null : 'flat'; }), { id: 'plan-flat', 'aria-pressed': String(isFlat) }),
      isOffered && button('Use the times from my file', () => app.useTimes('plan'), { id: 'plan-file-times' })));
}

function below(app, rows) {
  const { state, derived: { times } } = app;
  const { plan, view } = state;
  const isTimes = typeOf(plan) === 'times';
  const isStuck = view.stuck?.groups === plan.groups;
  return [
    isTimes && !isExact(rows) && el('p', { class: 'small', id: 'plan-partly' }, 'An hour in two colours is not one rate throughout, or not on every day of its row. Painting over it sets the whole hour on all of those days.'),
    isTimes && hasOverlap(rows) && el('p', { class: 'error', id: 'plan-overlap' }, el('span', null, 'Two rates cover some of the same hours. Paint those hours, or change the times.')),
    isStuck && el('p', { class: 'field-note', role: 'status', id: 'plan-stuck' }, view.stuck.text),
    el('div', { class: 'painted', role: 'status', id: 'plan-painted' }, describePlan(plan).map((text) => el('p', null, text))),
    plan.type === 'flat' && hasHours(plan) && button('Bring back my times', () => {
      app.edit(() => { plan.type = null; });
      app.focus('plan-flat');
    }, { kind: 'link', id: 'plan-times-back' }),
    isTimes && (timesNote(app, 'plan') ?? (times.difference === 'same' && plan.timesFrom === 'person' && el('p', { class: 'small' }, MATCH)))
  ];
}

const barsTable = (bars) => disclosure('plan-bars', 'See the power bought in each hour as a table', table({
  label: 'Average power bought in each hour of the day', head: ['Hour', 'Bought'], rows: bars.map((kwh, hour) => [hourText(hour), kwh === null ? 'No data' : `${kwh.toFixed(2)} kWh`])
}));

// `exact` holds the fields to type times in.
export function painter(app, exact) {
  const { state, derived: { times } } = app;
  const { plan } = state;
  const month = monthShown(state);
  const rows = rowsOf(plan, month);
  const bars = barsNow(app);
  const error = app.problem('plan-type');
  const source = typeOf(plan) === 'times' && sourceText(state, times);
  return el('section', { class: `card painter${error ? ' lacking' : ''}`, id: 'plan-hours', 'aria-labelledby': 'plan-check-title' },
    top(app),
    source ? el('p', { id: 'plan-times-source' }, source) : typeOf(plan) !== 'times' && times.suggested && el('p', null, labelsText(times.suggested)),
    chooser(app),
    typeOf(plan) === 'times' && isSeasonal(plan) && selectField({
      id: 'plan-strip-month', label: 'Month shown', hint: 'Some rates only apply in some months. Painting a rate changes every month it applies in.', value: month, options: MONTHS.map((name, m) => [m + 1, name]),
      change: (value) => app.look({ stripMonth: Number(value), stuck: null })
    }),
    error && el('p', { class: 'error', id: 'plan-type-error' }, el('span', null, error)),
    bars && el('p', { class: 'hidden-visually' }, describeBars(bars)),
    hoursGrid(app, rows, error),
    el('p', { class: 'keys', id: 'plan-keys' }, 'Arrow keys move. Space paints an hour, or clears it. Shift with an arrow key paints on from there.'),
    // The ids keep these when something comes in above them, and so what is open and the focus.
    el('div', { class: 'painter-end', id: 'plan-below' }, below(app, rows), exact, bars && barsTable(bars)));
}
