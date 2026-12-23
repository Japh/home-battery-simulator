import test from 'node:test';
import assert from 'node:assert/strict';
import { createSchedule } from '../site/js/plan.js';
import { clashesOf, describePlan, OTHER, partsOfDay, rowsOf } from '../site/js/page/paint.js';
import { exampleState, newState, takeFile } from '../site/js/page/page-state.js';
import { addGroup, checkPlanEntry, hasHours, newTime, typeOf } from '../site/js/page/plan-entry.js';
import { bringBackText, bringBackTimes, markTyped, timesInFile, undoFileTimes, useFileTimes } from '../site/js/page/plan-times.js';
import { brushOf, createStrokes, monthShown, noteShown } from '../site/js/page/strokes.js';
import { utc } from './helpers.js';

const plain = (text) => text?.replaceAll('\u00A0', ' ') ?? null;
const at = (row, hour) => ({ row, hour });
const top = () => 0;

// What main.js gives the painter, without a page.
function open(plan = {}, view = {}) {
  const state = newState('Australia/Hobart');
  Object.assign(state.plan, plan);
  Object.assign(state.view, view);
  const app = {
    state, focused: null,
    edit(change) {
      const { plan: edited } = app.state;
      const { undo } = edited;
      change();
      if (edited.undo === undo) edited.undo = null;
    },
    look: (changes) => Object.assign(app.state.view, changes),
    focus: (id) => { app.focused = id; }
  };
  const strokes = createStrokes();
  const mouse = { pointerId: 1, isMouse: true, x: 0, top };
  const follow = (from, stops, pointer = mouse) => {
    strokes.press(app, { ...pointer, cell: from });
    for (const to of stops) strokes.move(app, { ...pointer, isDown: true, x: 100, cellAt: () => to });
    strokes.release(app, { top });
  };
  const drag = (from, to, pointer = mouse) => follow(from, [to], pointer);
  return {
    app, state, strokes, follow, drag, plan: state.plan, view: state.view,
    press: (cell) => drag(cell, cell),
    listen: (cell) => strokes.click(app, { cell, pointerId: -1, detail: 0 }), // a screen reader
    key: (key, cell, more = {}) => strokes.key(app, { key, cell, isShift: false, isRepeat: false, ...more }),
    note: () => plain(noteShown(state)),
    words: () => describePlan(state.plan).map(plain),
    say: () => describePlan(state.plan, { month: monthShown(state) }).map(plain)
  };
}
const time = (days, from, to, id = 90) => ({ ...newTime(id), days, from, to });
const rate = (id, name, times, months = null) => ({ id, name, rate: '40', times, months: months ? 'some' : 'all', chosenMonths: months ?? [] });
const PEAK = { type: 'times', timesFrom: 'person', groups: [rate(1, 'Peak', [time('weekdays', '15:30', '21:00')])], next: 200 };

test('a drag paints between two hours, and going back takes hours off again', () => {
  const { app, strokes, words, view } = open();
  strokes.press(app, { cell: at(0, 15), pointerId: 1, isMouse: true, x: 0, top });
  const move = (cell, more) => strokes.move(app, { isMouse: true, isDown: true, x: 0, top, cellAt: () => cell, ...more });
  move(at(1, 20));
  assert.deepEqual(words(), ['Peak is 3 pm to 9 pm, every day.']);
  move(at(0, 16));
  assert.deepEqual(words(), ['Peak is 3 pm to 5 pm, Monday to Friday.']);
  move(at(0, 22), { isDown: false }); // it was let go outside the window
  move(at(0, 23));
  assert.deepEqual([words(), view.cell], [['Peak is 3 pm to 5 pm, Monday to Friday.'], at(0, 16)]);
});

test('what moves the rows does not move the pointer to another row', () => {
  const { app, strokes } = open();
  const tops = [100, 60, 60, 60]; // the first hour takes a note of 40 px away
  strokes.press(app, { cell: at(0, 15), pointerId: 1, isMouse: true, x: 0, top: () => tops.shift() });
  let asked = null;
  strokes.move(app, { isMouse: true, isDown: true, x: 0, top: () => 60, cellAt: (shift) => { asked = shift; return at(0, 16); } });
  assert.equal(asked, -40);
});

test('a finger paints after a sideways move or a tap, and not while it scrolls', () => {
  const { app, strokes, words, state } = open(structuredClone(PEAK));
  const before = structuredClone(state.plan);
  const finger = { cell: at(0, 3), pointerId: 7, isMouse: false, x: 50, top };
  strokes.press(app, finger);
  strokes.move(app, { isMouse: false, isDown: true, x: 55, top, cellAt: () => at(1, 3) });
  strokes.cancel(app);
  assert.deepEqual(state.plan, before);
  // One that has painted already gets everything back.
  strokes.press(app, finger);
  strokes.move(app, { isMouse: false, isDown: true, x: 80, top, cellAt: () => at(0, 5) });
  assert.match(words()[0], /3 am to 6 am/);
  strokes.cancel(app);
  assert.deepEqual(state.plan, before);
  strokes.press(app, finger);
  strokes.release(app, { top });
  strokes.click(app, { cell: at(0, 3), pointerId: 7, detail: 1 }); // the end of the same tap
  assert.match(words()[0], /3 am to 4 am/);
});

test('a screen reader can press an hour, also after a finger has painted', () => {
  const { drag, listen, words } = open();
  drag(at(0, 9), at(0, 13), { pointerId: 7, isMouse: false, x: 0, top }); // no click follows this
  listen(at(0, 20));
  assert.deepEqual(words(), ['Peak is 9 am to 2 pm and 8 pm to 9 pm, Monday to Friday.']);
  listen(at(0, 20));
  assert.deepEqual(words(), ['Peak is 9 am to 2 pm, Monday to Friday.']);
});

test('keys move, paint, and paint on', () => {
  const { app, key, words, view } = open();
  key('ArrowLeft', at(0, 0));
  assert.deepEqual([view.cell, app.focused], [at(0, 0), 'hour-0-0']);
  key('End', at(0, 0));
  assert.deepEqual(view.cell, at(0, 23));
  assert.equal(key('Tab', at(0, 23)), false);
  key(' ', at(0, 2));
  key(' ', at(0, 2), { isRepeat: true });
  key('ArrowRight', at(0, 2), { isShift: true });
  key('ArrowDown', at(0, 3), { isShift: true });
  assert.deepEqual(words(), ['Peak is 2 am to 4 am, every day.']);
  key('ArrowRight', at(1, 3));
  key('ArrowRight', at(1, 4), { isShift: true }); // paints from where it stands
  assert.deepEqual(words(), ['Peak is 2 am to 4 am, Monday to Friday; 2 am to 6 am, Saturday and Sunday.']);
});

test('times behind one rate all day come back after painting there', () => {
  const { plan, press, drag, words, view } = open({ ...structuredClone(PEAK), type: 'flat', clock: 'standard' });
  assert.equal(bringBackText(plan, null), 'Bring back my times');
  press(at(0, 3));
  assert.deepEqual(words(), ['Peak is 3 am to 4 am, Monday to Friday.']);
  assert.equal(bringBackText(plan, null), 'Bring back my earlier times');
  // Still there after more painting, another answer about the clock and a new price.
  drag(at(1, 5), at(1, 7));
  plan.clock = 'local';
  plan.groups[0].rate = '51';
  bringBackTimes(plan);
  assert.deepEqual([words(), plan.clock, plan.groups[0].rate, plan.type], [['Peak is 3:30 pm to 9 pm, Monday to Friday.'], 'standard', '51', 'times']);
  assert.deepEqual(plan.groups[0].times, PEAK.groups[0].times);
  bringBackTimes(plan); // and round again
  assert.match(words()[0], /^Peak is 3 am to 4 am/);
  // Clearing everything does not lose them either.
  view.brush = 1;
  drag(at(0, 3), at(0, 3));
  drag(at(1, 5), at(1, 7));
  assert.deepEqual([hasHours(plan), bringBackText(plan, null)], [false, 'Bring back my earlier times']);
  bringBackTimes(plan);
  assert.deepEqual([words(), bringBackText(plan, null)], [['Peak is 3:30 pm to 9 pm, Monday to Friday.'], null]);
});

test('going back to where a stroke began leaves no times put aside', () => {
  const { app, plan, strokes } = open({ ...structuredClone(PEAK), type: 'flat' });
  const before = structuredClone(plan);
  strokes.press(app, { cell: at(0, 3), pointerId: 7, isMouse: false, x: 0, top });
  strokes.move(app, { isMouse: false, isDown: true, x: 50, top, cellAt: () => at(0, 4) });
  strokes.cancel(app);
  assert.deepEqual(plan, before);
});

const SUGGESTED = { zone: 'Australia/Hobart', clock: 'standard', rest: 'Off-peak', rates: [{ name: 'Peak', times: [{ days: [1, 2, 3, 4, 5], from: 900, to: 1200 }] }] };
const fileWith = (suggestedTimes, id = 'f') => ({ id, name: 'a.csv', converted: null, data: { suggestedTimes } });

test('the way back says whose times they are', () => {
  const { state, plan, press } = open();
  state.file = fileWith(SUGGESTED);
  useFileTimes(state, 2025);
  plan.type = 'flat';
  assert.equal(bringBackText(plan, SUGGESTED), 'Bring back the times from my file');
  assert.equal(bringBackText(plan, null), 'Bring back the times from a file');
  press(at(0, 3));
  assert.equal(bringBackText(plan, SUGGESTED), 'Bring back the times from my file');
  bringBackTimes(plan);
  assert.deepEqual([plan.timesFrom, plan.filled.suggested], ['file', SUGGESTED]);
  assert.equal(bringBackText(plan, SUGGESTED), 'Bring back my earlier times');
  // Another file ends what came from this one, and not what the person painted.
  plan.type = 'flat';
  press(at(0, 9));
  assert.equal(plan.kept.length, 2);
  takeFile(state, fileWith(null, 'g'));
  assert.deepEqual(plan.kept.map(({ timesFrom }) => timesFrom), ['person']);
});

test('using the file on purpose ends the times put aside, until that is undone', () => {
  const { state, plan, press } = open({ ...structuredClone(PEAK), type: 'flat' });
  state.file = fileWith(SUGGESTED);
  press(at(0, 3));
  useFileTimes(state, 2025);
  assert.equal(bringBackText(plan, SUGGESTED), null);
  undoFileTimes(plan);
  assert.equal(bringBackText(plan, SUGGESTED), 'Bring back my earlier times');
});

test('with one rate all day the brush is a real rate', () => {
  const plan = structuredClone(PEAK);
  plan.groups.push(rate(3, 'Shoulder', [time('every', '07:00', '09:00', 91)]));
  const { state, press, words, view } = open({ ...plan, type: 'flat' }, { brush: OTHER });
  assert.equal(brushOf(state), 1);
  press(at(0, 3));
  assert.deepEqual([words(), view.brush], [['Peak is 3 am to 4 am, Monday to Friday.', 'Shoulder has no hours yet.'], 1]);
});

test('the rows start on a month in which a rate applies', () => {
  const groups = [rate(1, 'Summer', [time('every', '15:00', '20:00')], [12, 1, 2]), rate(3, 'Winter', [time('every', '07:00', '09:00')], [6, 7])];
  const show = (some, view, now, type = 'times') => {
    const { state } = open({ type, groups: some }, view);
    return monthShown(state, now);
  };
  assert.deepEqual([show(groups, {}, 2), show(groups, {}, 4), show(groups, { brush: 3 }, 4), show([groups[1]], {}, 12)], [2, 1, 6, 6]);
  // One that was chosen stays, except where the choice is not on the page.
  assert.deepEqual([show(groups, { stripMonth: 4 }, 2), show(groups, { stripMonth: 4 }, 2, 'flat')], [4, 2]);
  assert.equal(show([rate(1, 'Peak', [time('every', '15:00', '20:00')], [])], {}, 4), 4);
});

test('when nothing can be painted a note says why', () => {
  const summer = () => rate(1, 'Summer peak', [time('every', '15:00', '20:00')], [12, 1, 2]);
  const one = open({ type: 'times', groups: [summer()] }, { stripMonth: 7 });
  one.press(at(0, 12));
  assert.equal(one.note(), 'Nothing was painted, as Summer peak does not apply in July. Show a month in which it does, such as January.');
  assert.deepEqual(one.say(), ['Summer peak is 3 pm to 8 pm, every day, December to February.', 'The rows show July, when Summer peak does not apply.']);
  one.view.stripMonth = 1;
  one.press(at(0, 12));
  assert.equal(one.note(), null);
  // The same with the keyboard and a screen reader.
  for (const act of ['listen', 'key']) {
    const none = open({ type: 'times', groups: [rate(1, 'Peak', [time('every', '07:00', '10:00')], [])] });
    if (act === 'key') none.key(' ', at(0, 12)); else none.listen(at(0, 12));
    assert.equal(none.note(), 'Nothing was painted, as Peak has no months yet. Choose them under “Type exact times instead”.');
    assert.equal(none.say()[0], 'Peak is 7 am to 10 am, every day, once you choose its months.');
    none.plan.groups[0].chosenMonths.push(12); // the note was about the plan as it was
    assert.equal(none.note(), null);
  }
  const clear = open({ ...structuredClone(PEAK), groups: [...structuredClone(PEAK.groups), rate(3, 'Shoulder', [newTime(91)])] }, { brush: OTHER });
  clear.plan.type = null; // as after one rate all day was turned off again
  clear.press(at(0, 3));
  assert.equal(clear.note(), 'Nothing to clear here. To paint, choose a rate other than “All other times”.');
});

test('with one rate all day, months that are not on the page do not stop painting', () => {
  const winter = open({ type: 'flat', groups: [rate(1, 'Peak', [time('every', '07:00', '10:00')], [6, 7])] }, { stripMonth: 12 });
  winter.press(at(0, 12));
  assert.deepEqual(winter.words(), ['Peak is 12 pm to 1 pm, Monday to Friday, June to July.']);
  assert.ok([6, 7].includes(monthShown(winter.state)));
  assert.equal(rowsOf(winter.plan, monthShown(winter.state))[0][12].id, 1);
  const none = open({ type: 'flat', groups: [rate(1, 'Peak', [time('every', '07:00', '10:00')], [])] });
  none.press(at(0, 12));
  assert.deepEqual(none.words(), ['Peak is 12 pm to 1 pm, Monday to Friday.']);
});

test('the advice about a rate in the way works when it is followed', () => {
  // Shoulder applies in July alone, and Peak in January and July.
  const groups = () => [rate(1, 'Peak', [time('every', '17:00', '20:00')], [1, 7]), rate(3, 'Shoulder', [time('every', '10:00', '12:00', 91)], [7, 8])];
  const it = open({ type: 'times', groups: groups() }, { brush: 1, stripMonth: 1 });
  it.drag(at(0, 10), at(0, 11));
  assert.equal(it.note(), 'Shoulder covers some of these hours in months when Peak does not apply, so those hours were left as they are. '
    + 'To clear Shoulder there in all its months, show July, choose “All other times” and paint over it.');
  Object.assign(it.view, { brush: OTHER, stripMonth: 7 });
  it.drag(at(0, 10), at(0, 11));
  Object.assign(it.view, { brush: 1, stripMonth: 1 });
  it.drag(at(0, 10), at(0, 11));
  assert.equal(it.note(), null);
  assert.match(it.words()[0], /^Peak is 10 am to 12 pm, Monday to Friday; 5 pm to 8 pm, every day/);
  // Where clearing would not work either, the typed times are the way.
  const night = groups();
  night[1].times = [time('every', '22:00', '02:00', 91)];
  const late = open({ type: 'times', groups: night }, { brush: 1, stripMonth: 1 });
  late.press(at(0, 23));
  assert.match(late.note(), /left as they are\. Change the times of Shoulder under “Type exact times instead”\.$/);
});

test('painting that would clash early on the first of a month is refused', () => {
  const groups = [rate(1, 'Summer', [time('every', '22:00', '06:00')], [12, 1, 2]), rate(3, 'Shoulder', [time('every', '12:00', '13:00', 91)], [3, 4, 5, 6, 7, 8, 9, 10, 11])];
  const it = open({ type: 'times', groups }, { brush: 3, stripMonth: 7 });
  it.drag(at(0, 0), at(0, 5));
  assert.equal(it.plan.groups, groups);
  assert.match(it.note(), /^Nothing was changed\. Summer and Shoulder would both cover the same hours early on the first of a month/);
  assert.deepEqual(checkPlanEntry({ ...it.plan, other: '20', feedIn: '5', supply: '100', clock: 'local' }).problems, []);
  it.drag(at(0, 6), at(0, 8)); // after the night it is fine
  assert.equal(it.note(), null);
});

test('hours in standard time say so, and what that means in summer', () => {
  const { plan } = open(structuredClone(PEAK));
  assert.deepEqual(describePlan(plan, { month: 1, later: 'an hour' }).map(plain), ['Peak is 3:30 pm to 9 pm, Monday to Friday.',
    'These hours are in standard time. During daylight saving they come an hour later on your clock.']);
  Object.assign(plan.groups[0], { months: 'some', chosenMonths: [6, 7] });
  assert.equal(describePlan(plan, { month: 6, later: 'an hour' })[1], 'These hours are in standard time. Any that apply during daylight saving come an hour later on your clock.');
});

// The times of a person, with those of the file put in their place.
function openWithFile(suggested = SUGGESTED) {
  const it = open(structuredClone(PEAK));
  it.state.file = fileWith(suggested);
  it.app.edit(() => useFileTimes(it.state, 2025));
  assert.ok(it.plan.undo);
  return it;
}

test('painting after the times of the file ends the way back to those before, however many moves it takes', () => {
  for (const stops of [[at(0, 4)], [at(0, 4), at(0, 5)], [at(0, 4), at(0, 3), at(0, 6), at(1, 6)]]) {
    const it = openWithFile();
    it.follow(at(0, 3), stops);
    assert.equal(it.plan.undo, null, `${stops.length} moves`);
  }
  const it = openWithFile();
  it.key(' ', at(0, 3));
  it.key('ArrowRight', at(0, 3), { isShift: true });
  it.key('ArrowRight', at(0, 4), { isShift: true });
  assert.equal(it.plan.undo, null);
});

test('a stroke that ends as it began keeps that way back, and so does one that is taken back', () => {
  const [{ times }] = SUGGESTED.rates;
  const start = openWithFile({ ...SUGGESTED, rates: [...SUGGESTED.rates, { name: 'Shoulder', times: times.map((one) => ({ ...one, from: 420, to: 600 })) }] });
  start.view.brush = OTHER; // clears an hour, and nothing where it began
  const isClear = (cell) => rowsOf(start.plan, monthShown(start.state))[cell.row][cell.hour].id === OTHER;
  const empty = Array.from({ length: 24 }, (_, hour) => at(0, hour)).find((cell) => isClear(cell) && cell.hour < 23 && !isClear(at(0, cell.hour + 1)));
  const next = at(0, empty.hour + 1);
  start.strokes.press(start.app, { cell: empty, pointerId: 1, isMouse: true, x: 0, top });
  const go = (cell) => start.strokes.move(start.app, { isMouse: true, isDown: true, x: 9, top, cellAt: () => cell });
  go(next);
  assert.equal(start.plan.undo, null);
  go(empty);
  assert.ok(start.plan.undo);
  start.strokes.cancel(start.app);
  assert.ok(start.plan.undo);
  start.app.edit(() => undoFileTimes(start.plan));
  assert.deepEqual(start.words(), ['Peak is 3:30 pm to 9 pm, Monday to Friday.']);
});

test('a stroke does not go on in another plan, or in one that was changed since', () => {
  const it = open();
  const own = it.state;
  const empty = structuredClone(own.plan);
  it.app.state = exampleState(null, own);
  const { plan: example } = it.app.state;
  it.key(' ', at(0, 3)); // in the plan of the example
  assert.equal(example.groups[0].rate, '44');
  it.app.state = own;
  it.key('ArrowRight', at(0, 3), { isShift: true });
  assert.equal(own.plan.groups[0].rate, empty.groups[0].rate);
  assert.deepEqual(rowsOf(own.plan, 1)[0].map(({ id }) => id !== OTHER).reduce((n, on) => n + on, 0), 2); // only what was painted here
  assert.equal(example.groups[0].rate, '44');

  const changed = open(structuredClone(PEAK));
  changed.key(' ', at(0, 3));
  changed.app.edit(() => { changed.plan.groups[0].rate = '55'; });
  changed.key('ArrowRight', at(0, 3), { isShift: true });
  assert.equal(changed.plan.groups[0].rate, '55');
});

// ---- Any order of actions

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Reads a sentence about a rate as a person would: minutes covered on each weekday in each month, by the day it starts.
function readSentence(text) {
  const [, name, body] = /^(.*?) is (.*)\.$/.exec(text);
  const minutes = (clock) => {
    const [, hour, minute = '0', half] = /^(\d+)(?::(\d\d))? (am|pm)$/.exec(clock);
    return (Number(hour) % 12) * 60 + Number(minute) + (half === 'pm' ? 720 : 0);
  };
  const parts = body.split('; ');
  let months = MONTH_NAMES.map((_, m) => m + 1);
  const seasons = /, ((?:(?:January|February|March|April|May|June|July|August|September|October|November|December)(?: to |, | and |$))+)$/.exec(parts.at(-1));
  if (seasons) {
    parts[parts.length - 1] = parts.at(-1).slice(0, seasons.index);
    months = seasons[1].split(/, | and /).flatMap((run) => {
      const [first, last = first] = run.split(' to ').map((one) => MONTH_NAMES.indexOf(one));
      return Array.from({ length: (last - first + 12) % 12 + 1 }, (_, i) => (first + i) % 12 + 1);
    });
  }
  const periods = parts.flatMap((part) => {
    const clock = '\\d+(?::\\d\\d)? [ap]m';
    const [, hours, days] = new RegExp(`^((?:(?:, | and )?(?:all day|${clock} to ${clock}))+), (.*)$`).exec(part);
    const list = { 'every day': [0, 1, 2, 3, 4, 5, 6], 'Monday to Friday': [1, 2, 3, 4, 5], 'Saturday and Sunday': [0, 6] }[days] ?? days.split(/, | and /).map((day) => DAY_NAMES.indexOf(day));
    return hours.split(/, | and /).map((range) => {
      const [from, to] = range === 'all day' ? [0, 1440] : range.split(' to ').map(minutes);
      return { days: list, from, to: to || 1440, months };
    });
  });
  return { name, periods };
}

test('in any order of actions no times are lost, nothing is ignored in silence, and rows, words and engine agree', () => {
  const shape = ({ groups }) => JSON.stringify(groups.map(({ id, times, months, chosenMonths }) => [id, times.map(({ id: _, ...rest }) => rest), months, chosenMonths]));
  const counts = { strokes: 0, notes: 0, compared: 0, owed: 0, crossings: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    let last = seed * 7919;
    const random = (below) => { last = (last * 48271) % 2147483647; return last % below; };
    const it = open();
    const { app, state, plan, view } = it;
    state.file = fileWith(SUGGESTED);
    let owed = new Set(); // times that must have a way back
    let owedBeforeFile = null;
    const typeTimes = () => {
      const group = plan.groups[random(plan.groups.length)];
      const text = (half) => `${String(Math.floor(half / 2) % 24).padStart(2, '0')}:${half % 2 ? '30' : '00'}`;
      const from = random(48);
      app.edit(() => {
        Object.assign(group.times[random(group.times.length)], { from: text(from), to: text(from + 1 + random(46)), days: ['every', 'weekdays', 'weekend'][random(3)] });
        plan.kept = [];
        markTyped(plan);
      });
      owed.clear();
    };
    const actions = [
      ...Array.from({ length: 5 }, () => () => {
        const before = shape(plan);
        const wasFlat = plan.type === 'flat';
        if (wasFlat && hasHours(plan)) owed.add(before);
        const [from, to] = [at(random(2), random(24)), at(random(2), random(24))];
        const kind = random(4);
        const hadUndo = plan.undo;
        const wasThere = shape(plan);
        if (kind === 0) it.drag(from, to);
        else if (kind === 1) it.listen(from);
        else if (kind === 2) it.key(' ', from);
        else it.follow(from, [...Array.from({ length: 1 + random(4) }, () => at(random(2), random(24))), to]);
        if (hadUndo && shape(plan) !== wasThere) assert.equal(plan.undo, null, `seed ${seed}: the undo is about times that are gone`);
        if (wasFlat && shape(plan) === before) owed.delete(before); // painted again as it was
        counts.strokes++;
        if (it.note()) counts.notes++;
        // A drag can end up with only hours that had the rate already.
        const isThere = (kind === 0 || kind === 3) && rowsOf(plan, monthShown(state))[from.row][from.hour].id === brushOf(state);
        assert.ok(wasFlat !== (plan.type === 'flat') || shape(plan) !== before || it.note() || isThere, `seed ${seed}: nothing happened`);
      }),
      typeTimes,
      // The example and back, with a stroke begun on either side.
      () => {
        const ownPlan = JSON.stringify(plan);
        const inExample = [at(random(2), random(24)), at(random(2), random(22))];
        app.state = exampleState(null, state);
        const examplePlan = app.state.plan;
        it.key('ArrowRight', inExample[0], { isShift: true });
        it.key(' ', inExample[1]);
        const left = JSON.stringify(examplePlan);
        assert.equal(JSON.stringify(plan), ownPlan, `seed ${seed}: the example changed the plan`);
        app.state = state;
        const cell = at(random(2), random(23));
        const wanted = structuredClone(state);
        const other = createStrokes(); // that was never in the example
        const copy = { ...app, state: wanted, edit(change) { const { undo } = wanted.plan; change(); if (wanted.plan.undo === undo) wanted.plan.undo = null; }, look: (changes) => Object.assign(wanted.view, changes) };
        if (plan.type === 'flat') return; // times that are put aside there are followed by the strokes above
        other.key(copy, { key: 'ArrowRight', cell, isShift: true, isRepeat: false });
        it.key('ArrowRight', cell, { isShift: true });
        assert.equal(JSON.stringify(plan), JSON.stringify(wanted.plan), `seed ${seed}: the example came along`);
        assert.equal(JSON.stringify(examplePlan), left);
        counts.crossings++;
      },
      () => { if (plan.type !== 'flat') app.edit(() => { plan.type = 'flat'; }); else app.edit(() => { plan.type = null; }); },
      () => {
        if (!bringBackText(plan, SUGGESTED)) return;
        if (plan.type !== 'flat' && hasHours(plan)) owed.add(shape(plan));
        app.edit(() => bringBackTimes(plan));
        owed.delete(shape(plan)); // back in the plan, to be changed on purpose
      },
      () => {
        if (!timesInFile(state, 2025)) return;
        const before = owed;
        app.edit(() => useFileTimes(state, 2025));
        [owed, owedBeforeFile] = [new Set(), before];
      },
      () => {
        if (!plan.undo) return;
        app.edit(() => undoFileTimes(plan));
        owed = owedBeforeFile;
      },
      () => { view.stripMonth = 1 + random(12); view.stuck = null; },
      () => { view.brush = random(3) === 0 ? OTHER : plan.groups[random(plan.groups.length)].id; },
      () => { if (plan.type !== 'flat' && plan.groups.length < 3) app.edit(() => { addGroup(plan); markTyped(plan); }); },
      () => {
        if (plan.type === 'flat') return;
        const group = plan.groups[random(plan.groups.length)];
        const first = random(12);
        app.edit(() => { Object.assign(group, random(3) ? { months: 'some', chosenMonths: Array.from({ length: random(7) }, (_, i) => (first + i) % 12 + 1) } : { months: 'all' }); markTyped(plan); });
        view.stripMonth = null;
      }
    ];
    for (let step = 0; step < 40; step++) {
      actions[random(actions.length)]();

      // Every set of times that was put aside can be reached with the button.
      if (owed.size > 0) {
        counts.owed++;
        const copy = structuredClone(plan);
        const seen = new Set([shape(copy)]);
        for (let i = 0; i <= owed.size + 6 && bringBackText(copy, null); i++) { bringBackTimes(copy); seen.add(shape(copy)); }
        for (const one of owed) assert.ok(seen.has(one), `seed ${seed}, step ${step}: times were lost`);
      }

      if (typeOf(plan) !== 'times') continue;
      const usable = plan.groups.filter((group) => group.times.some(({ from }) => from) && (group.months === 'all' || group.chosenMonths.length > 0));
      const entry = { ...plan, groups: usable.map((group) => ({ ...group, rate: String(100 + group.id) })), other: '1', feedIn: '5', supply: '100', clock: 'local' };
      const { plan: made, problems } = usable.length > 0 ? checkPlanEntry(entry) : { problems: [] };
      assert.equal(problems.some(({ text }) => /both cover/.test(text)), clashesOf(plan.groups).length > 0);
      if (!made || step % 4 > 0) continue;
      counts.compared++;
      const month = monthShown(state);
      const schedule = createSchedule(made, 'UTC');
      const sentences = describePlan(plan).filter((text) => !/no hours yet|once you choose/.test(text)).map(plain).map(readSentence);
      const said = sentences.flatMap(({ name, periods }) => periods.map((period) => ({ ...period, name, rate: usable.find((group) => group.name === name).id + 100 })));
      const saidSchedule = createSchedule({ ...made, periods: said.map((period) => ({ ...period, rate: period.rate / 100 })) }, 'UTC');
      for (let day = 1; day <= 28; day++) {
        const start = utc(`2025-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00Z`);
        const parts = partsOfDay(plan, new Date(start * 60000).getUTCDay(), month);
        for (let minute = 0; minute < 1440; minute += 30) {
          const real = schedule.rateAt(start + minute);
          assert.equal(saidSchedule.rateAt(start + minute), real, `seed ${seed}: the words differ`);
          const { id } = parts.find(({ from, to }) => from <= minute && minute < to);
          if (day > 1) assert.equal(id === OTHER ? 0.01 : (100 + id) / 100, real, `seed ${seed}: the rows differ`);
        }
      }
    }
  }
  assert.ok(counts.notes > 50 && counts.owed > 50 && counts.compared > 50 && counts.crossings > 50, JSON.stringify(counts));
});
