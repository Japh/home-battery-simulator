// Painting the plan's hours, one stroke at a time: what one press, drag or run of Shift and arrows paints, which is
// everything between the hour it began on and the one it has got to. Each move paints again from the plan as it was
// before the stroke, so going back takes hours off again. painter.js has the elements and tells this what was pressed.
// `app` is described in main.js. Hours are { row, hour }, a row being an index of ROWS.

import { list, MONTHS } from './format.js';
import { groupName } from './plan-entry.js';
import { appliesIn, monthsOf, OTHER, OTHER_NAME, paint, ROWS, rowsOf, startOf } from './paint.js';
import { keepTimes, markTyped } from './plan-times.js';

const SLIP = 8; // px a finger can move and still only tap
const EXACT = '“Type exact times instead”';

export const cellId = ({ row, hour }) => `hour-${row}-${hour}`;

export const nameOf = ({ groups }) => (id) => {
  const index = groups.findIndex((group) => group.id === id);
  return index < 0 ? OTHER_NAME : groupName(groups[index], index);
};

// The month the rows show: the one chosen, or else this month if any rate applies in it, or else one where a rate does.
// While there is one rate all day the choice is not on the page, so a month without any rate is passed over.
export function monthShown({ plan, view }, now = new Date().getMonth() + 1) {
  const groups = startOf(plan);
  const isUsed = (month) => groups.some((group) => appliesIn(group, month));
  if (view.stripMonth !== null && (plan.type !== 'flat' || isUsed(view.stripMonth))) return view.stripMonth;
  if (isUsed(now)) return now;
  const group = [groups.find(({ id }) => id === view.brush), ...groups].find((one) => one && monthsOf(one).length > 0);
  return group ? Math.min(...monthsOf(group)) : now;
}

// The rate that is painted with: the one chosen if it applies in the month shown, or else the first that does. null
// if none does. With one rate all day there is nothing to clear, so it is never OTHER then.
export function brushOf(state) {
  const { plan, view } = state;
  if (view.brush === OTHER && plan.groups.length > 1 && plan.type !== 'flat') return OTHER;
  const usable = startOf(plan).filter((group) => appliesIn(group, monthShown(state)));
  return (usable.find(({ id }) => id === view.brush) ?? usable[0])?.id ?? null;
}

// ---- Why something was not painted

// The note is only about the plan as it was then.
const stampOf = ({ type, groups }) => JSON.stringify([type, groups]);
export const noteShown = ({ plan, view }) => (view.stuck?.stamp === stampOf(plan) ? view.stuck.text : null);

function noRateText({ plan, view }, month) {
  const group = plan.groups.find(({ id }) => id === view.brush) ?? plan.groups.find((one) => monthsOf(one).length > 0) ?? plan.groups[0];
  const name = nameOf(plan)(group.id);
  if (monthsOf(group).length === 0) return `Nothing was painted, as ${name} has no months yet. Choose them under ${EXACT}.`;
  return `Nothing was painted, as ${name} does not apply in ${MONTHS[month - 1]}. Show a month in which it does, such as ${MONTHS[Math.min(...monthsOf(group)) - 1]}.`;
}

// A month in which these hours of a rate can be cleared, or undefined.
function monthToClear(plan, group, { rows, hours, month }) {
  const covers = (groups, m) => rowsOf({ ...plan, groups }, m).some((row, r) => rows.includes(r)
    && row.slice(hours[0], hours[1] + 1).some(({ days }) => days.some((parts) => parts.some(({ ids }) => ids.includes(group.id)))));
  return [month, ...monthsOf(group)].filter((m) => appliesIn(group, m)).find((m) => {
    const cleared = paint(plan, { rows, hours, id: OTHER, month: m });
    return cleared.refused === null && !covers(cleared.groups, m);
  });
}

// `result` is from paint(plan, stroke), and is about the plan as it was before the stroke.
export function stuckText(plan, stroke, { blocked, refused }) {
  const name = nameOf(plan);
  const names = (groups) => list(groups.map(({ id }) => name(id)));
  if (refused?.why === 'night') {
    return `Nothing was changed. ${names(refused.groups)} runs past midnight and only applies in some months, so its hours after midnight cannot stay without the evening before. Change its times under ${EXACT}.`;
  }
  if (refused) {
    return `Nothing was changed. ${names(refused.groups)} would both cover the same hours early on the first of a month, because one of them runs on from the evening before. Change their times under ${EXACT}.`;
  }
  const ways = blocked.map((group) => {
    const month = monthToClear(plan, group, stroke);
    return month ? `To clear ${name(group.id)} there in all its months, show ${MONTHS[month - 1]}, choose “${OTHER_NAME}” and paint over it.` : `Change the times of ${name(group.id)} under ${EXACT}.`;
  });
  return `${names(blocked)} ${blocked.length === 1 ? 'covers' : 'cover'} some of these hours in months when ${name(stroke.id)} does not apply, so those hours were left as they are. ${ways.join(' ')}`;
}

// ---- Strokes

const inOrder = (a, b) => (a < b ? [a, b] : [b, a]);

// The plan's fields that a stroke changes, or that come back with it.
const fieldsOf = ({ type, groups, next, timesFrom, undo, kept }) => ({ type, groups, next, timesFrom, undo, kept });

// app.edit() ends an undo that is the same one as before, and this one is back on purpose.
const restore = (plan, before) => Object.assign(plan, before, { undo: before.undo && { ...before.undo } });

const MOVES = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0], Home: [0, -23], End: [0, 23] };

export function createStrokes() {
  // { plan, stamp, from, to, id, brush, month, before, isDone, shift }, or { plan, stamp, waiting, x } for a finger that may be
  // about to scroll. `plan` and `stamp` are what it belongs to.
  let stroke = null;
  let pressed = null; // the pointer that pressed last

  // Drops a stroke that was left behind: another plan is there now, such as the person's own after the example, or this
  // one was changed in some other way. Everything that goes on with a stroke comes through here.
  function current({ state: { plan } }) {
    if (stroke && (stroke.plan !== plan || stroke.stamp !== stampOf(plan))) stroke = null;
    return stroke;
  }

  function begin(app, from, isExtending = false) {
    const { state } = app;
    const { plan, view } = state;
    const id = brushOf(state);
    const month = monthShown(state);
    if (id === null) {
      app.look({ cell: from, stuck: { stamp: stampOf(plan), text: noRateText(state, month) } });
      return null;
    }
    // Pressing an hour that has the colour already clears it.
    const isPainted = !isExtending && rowsOf(plan, month)[from.row][from.hour].id === id;
    view.cell = from;
    return { plan, stamp: stampOf(plan), from, to: null, id: isPainted ? OTHER : id, brush: id, month, before: fieldsOf(plan), isDone: false, shift: 0 };
  }

  function extend(app, to) {
    if (!current(app) || (stroke.to?.row === to.row && stroke.to.hour === to.hour)) return;
    const { from, id, brush, month, before } = stroke;
    const { plan, view } = app.state;
    stroke.to = to;
    const [top, bottom] = inOrder(from.row, to.row);
    const wanted = { rows: top === bottom ? [top] : [top, bottom], hours: inOrder(from.hour, to.hour), id, month };
    const was = { ...plan, ...before };
    const { blocked, refused, ...changed } = paint(was, wanted);
    const isChanged = changed.groups.some((group, i) => group !== before.groups[i]);
    let text = null;
    if (blocked.length > 0 || refused) text = stuckText(was, wanted, { blocked, refused });
    else if (!isChanged && id === OTHER) text = `Nothing to clear here. To paint, choose a rate other than “${OTHER_NAME}”.`;
    const now = isChanged ? changed : before;
    const looks = { cell: to, stuck: text && { stamp: stampOf(now), text } };
    if (!isChanged && !stroke.isDone) {
      app.look(looks);
      return;
    }
    stroke.isDone = true;
    // With one rate all day the month and the rate were not on the page, so they are chosen now.
    if (before.type === 'flat') Object.assign(looks, { brush, stripMonth: view.stripMonth === null ? null : month });
    app.edit(() => {
      Object.assign(view, looks);
      restore(plan, before);
      if (!isChanged) return;
      Object.assign(plan, changed, { undo: null }); // what the undo is about is not there any more
      if (before.type === 'flat') keepTimes(plan, was);
      markTyped(plan);
    });
    stroke.stamp = stampOf(plan);
  }

  // Paints with the pointer. A note that comes or goes above the hours moves them. The page scrolls to make up for it
  // where it can, as the focus is on an hour. The rest is `shift`, so that the pointer stays on the row it was on.
  function extendAt(app, to, top) {
    const before = top();
    extend(app, to);
    if (stroke) stroke.shift += top() - before;
  }

  function start(app, cell, top) {
    app.focus(cellId(cell));
    stroke = begin(app, cell);
    extendAt(app, cell, top);
  }

  return {
    // `top` gives where the rows are on the screen.
    press(app, { cell, pointerId, isMouse, x, top }) {
      pressed = pointerId;
      // A finger may be about to scroll the page. That is known once it moves or lets go.
      if (isMouse) start(app, cell, top);
      else stroke = { plan: app.state.plan, stamp: stampOf(app.state.plan), waiting: cell, x };
    },
    // `cellAt` gives the nearest hour, with the pointer moved down by some px.
    move(app, { isMouse, isDown, x, top, cellAt }) {
      if (!current(app)) return;
      if (isMouse && !isDown) { // it was let go somewhere else
        stroke = null;
        return;
      }
      if (stroke.waiting) {
        if (Math.abs(x - stroke.x) < SLIP) return;
        start(app, stroke.waiting, top);
      }
      if (stroke) extendAt(app, cellAt(stroke.shift), top);
    },
    release(app, { top }) {
      if (current(app)?.waiting) start(app, stroke.waiting, top);
      stroke = null;
    },
    // Takes back what the stroke did, as when the browser turns it into scrolling.
    cancel(app) {
      const { before, isDone } = current(app) ?? {};
      stroke = null;
      if (isDone) app.edit(() => restore(app.state.plan, before));
    },
    // A screen reader can press an hour without any pointer. The click that ends a press was dealt with already, and has
    // the same pointer. Browsers that do not say which pointer it was count the clicks, and those have none.
    click(app, { cell, pointerId, detail }) {
      const isHandled = pointerId === undefined ? detail > 0 : pointerId === pressed;
      pressed = null;
      if (isHandled) return;
      stroke = begin(app, cell);
      extend(app, cell);
      stroke = null;
    },
    // Whether the key was for the rows.
    key(app, { key, isShift, isRepeat, cell }) {
      if (key === ' ' || key === 'Enter') {
        if (isRepeat) return true;
        stroke = begin(app, cell);
        extend(app, cell);
        return true;
      }
      const move = MOVES[key];
      if (!move) return false;
      const limit = (value, most) => Math.min(Math.max(value, 0), most);
      const to = { row: limit(cell.row + move[0], ROWS.length - 1), hour: limit(cell.hour + move[1], 23) };
      if (isShift) {
        // Goes on with what Space began, or starts painting here.
        if (!current(app) || stroke.waiting) stroke = begin(app, cell, true);
        if (stroke) extend(app, to);
        else app.look({ cell: to });
      } else {
        stroke = null;
        app.look({ cell: to });
      }
      app.focus(cellId(to));
      return true;
    },
    // Anything may have changed by the time someone comes back.
    leave() {
      stroke = null;
    }
  };
}
