// The warning that the plan's times differ from the file's, on the plan ('plan') and at the top of the answer
// ('answer'), where the hours are drawn if that can show all of the difference. `app` is described in main.js.

import { DAY } from '../time.js';
import { shortHours } from './clock-strips.js';
import { el } from './dom.js';
import { frame, hourNames, rect, text, textWidth } from './draw.js';
import { list } from './format.js';
import { bullets, button } from './forms.js';
import { describeDays } from './plan-entry.js';
import { comparedHours, describeBars, describeDifference, hoursInPlace, placedClock, REPLACED } from './plan-times.js';

const TALL = 40; // px

const inWords = (hours) => (hours.length > 0 ? list(hours.map(({ from, to }) => shortHours(from, to))) : 'no hours');

// Where the words for each block go, in px: in it, or beside it where it is too narrow and there is room. If one of them
// fits nowhere, none are given.
export function placeHours(hours, width) {
  const x = (minutes) => (minutes / DAY) * width;
  const blocks = hours.map(({ from, to }) => ({ start: x(from), end: x(to), words: shortHours(from, to) }));
  let taken = 0;
  const places = blocks.map(({ start, end, words }, i) => {
    const size = textWidth(words) * 1.2;
    const next = blocks[i + 1]?.start ?? width;
    if (end - start >= size + 12) { taken = end; return { at: (start + end) / 2, anchor: 'middle', words, isInside: true }; }
    if (start - taken >= size + 14) { taken = end; return { at: start - 8, anchor: 'end', words, isInside: false }; }
    if (next - end >= size + 14) { taken = end + 8 + size; return { at: end + 8, anchor: 'start', words, isInside: false }; }
    return null;
  });
  return places.includes(null) ? null : places;
}

function drawHours(node, width, hours, kind) {
  const x = (minutes) => (minutes / DAY) * width;
  const found = placeHours(hours, width);
  const places = found ?? [];
  node.nextElementSibling.hidden = found !== null; // the same in words, for where there is no room
  frame(node, width, TALL, rect(0, 0, width, TALL, 'hours-track', { rx: 8 }), hours.map(({ from, to }) => rect(x(from), 0, x(to - from), TALL, kind, { rx: 8 })),
    places.map(({ at, anchor, words, isInside }) => text(at, TALL / 2 + 5, anchor, words, isInside ? `strong on-${kind}` : 'strong')),
    hours.length === 0 && text(12, TALL / 2 + 5, 'start', 'No hours', 'strong'));
}

function drawHourNames(node, width) {
  frame(node, width, 20, hourNames((hour) => (hour / 24) * width, 15));
}

// `rows` are [name, hours, class, what is below the name].
const bars = (rows) => el('div', { class: 'hour-bars' },
  rows.map(([name, hours, kind, below]) => el('div', null,
    el('p', null, el('strong', null, name), below && el('span', { class: 'small muted' }, below)),
    el('div', { class: 'chart', role: 'img', 'aria-label': `${inWords(hours)}.`, draw: (node, width) => drawHours(node, width, hours, kind) }),
    el('p', { class: 'small hours-said', 'aria-hidden': 'true' }, `${inWords(hours).charAt(0).toUpperCase()}${inWords(hours).slice(1)}`))),
  el('div', { 'aria-hidden': 'true' }, el('span'), el('div', { class: 'chart', draw: drawHourNames })));

const useButton = (app, where) => el('div', { class: 'buttons' }, button('Use the times from the file', () => app.useTimes(where), { id: `${where}-use-times`, kind: where === 'answer' ? 'main' : '' }));

function undoButton(app, where) {
  return button('Undo', () => app.undoTimes(where), { kind: where === 'answer' ? '' : 'link', id: `${where}-times-undo`, 'aria-label': 'Undo using the times from the file' });
}

function answerNote(app) {
  const { state: { plan, meter }, derived: { times } } = app;
  const card = (title, ...contents) => el('section', { class: 'card check-times', id: 'answer-times-differ', 'aria-labelledby': 'answer-times-title' }, el('h2', { id: 'answer-times-title' }, title), contents);
  if (plan.undo) {
    const rates = hoursInPlace(plan);
    return card(REPLACED.slice(0, -1), rates && bars(rates.map(({ name, days, hours }) => [`${name} is now`, hours, 'hours-file', days && describeDays(days)])),
      el('p', null, [placedClock(plan, meter.zone), 'The answer has been worked out again.'].filter(Boolean).join(' ')), el('div', { class: 'buttons' }, undoButton(app, 'answer')));
  }
  const words = describeDifference(times, meter.zone);
  if (!words) return null;
  const rates = times.difference === 'different' ? comparedHours(plan, times.suggested) : null;
  if (!rates) return card(words.title, el('p', null, words.text), words.rates && bullets(words.rates), words.texts.map((one) => el('p', null, one)), useButton(app, 'answer'));
  const drawn = describeBars(rates, plan, times, meter.zone);
  return card(drawn.title, el('p', null, drawn.text),
    rates.map(({ name, days, entered, inFile }) => [
      (rates.length > 1 || days) && el('p', { class: 'bars-for' }, el('strong', null, name), days && `, ${describeDays(days)}`),
      bars([['You entered', entered, 'hours-entered', drawn.clocks?.entered], ['Your file', inFile, 'hours-file', drawn.clocks?.inFile]])
    ]),
    el('p', null, drawn.texts.join(' ')), useButton(app, 'answer'));
}

// The warning, or the way back after its button was used, or null.
export function timesNote(app, where) {
  if (where === 'answer') return answerNote(app);
  const { state: { plan, meter }, derived: { times } } = app;
  if (plan.undo) return el('div', { class: 'note' }, el('p', null, `${REPLACED} `, undoButton(app, where)));
  const words = describeDifference(times, meter.zone);
  return words && el('div', { class: 'note', id: `${where}-times-differ` }, el('p', null, el('strong', null, words.title), ` ${words.text}`),
    words.rates && bullets(words.rates), words.texts.map((one) => el('p', null, one)), useButton(app, where));
}
