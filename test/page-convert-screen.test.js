// The converter's screen as it is built, with its own fields used at random: what it asks, what it says is still open and what
// is converted must always agree.

import test from 'node:test';
import assert from 'node:assert/strict';
import { isAurora } from '../site/js/aurora.js';
import { fileDoubt, isAuroraMapping, mappingOf, startAnswers, startAuroraAnswers, usesPlace } from '../site/js/page/convert-entry.js';
import { tryOut, useOf } from '../site/js/page/convert-columns.js';
import { converterContents, deriveConverter, placeChanged } from '../site/js/page/converter.js';
import { el, fill } from '../site/js/page/dom.js';
import { JOBS } from '../site/js/page/jobs.js';
import { numberWord } from '../site/js/page/format.js';
import { pad, table } from './converter-data.js';
import { fakePage } from './fake-page.js';

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${pad(i >> 1)}:${i % 2 ? '30' : '00'}`);
const DAYS = [13, 14, 15].map((day) => `${day}/03/2025`);
const each = (row) => DAYS.flatMap((day) => HALF_HOURS.flatMap((time, i) => [row(day, time, i)].flat().map(String)));
const sent = (i) => (i >= 18 && i < 32 ? 0.5 : 0);
const FILES = {
  long: ['Date,From,To,Used,Fed,Net,Kind,Quality', ...each((day, time, i) => [day, time, HALF_HOURS[(i + 1) % 48], (i % 7) / 10, sent(i), i % 3 ? 0.4 : -0.2, i % 2 ? 'Solar' : 'Use', 'A'].join())],
  typed: ['Date,Start time,Usage type,Energy (kWh)', ...each((day, time, i) => [`${day},${time},General usage,0.3`, `${day},${time},Solar,${sent(i)}`])],
  wide: [['NMI', 'Kind', 'Date', ...HALF_HOURS, 'Note'].join(), ...DAYS.flatMap((day) => ['Use', 'Solar'].map((kind) => ['X1', kind, day, ...HALF_HOURS.map((_, i) => (kind === 'Use' ? 0.2 : sent(i))), 'A'].join()))],
  own: ['Time,Import kWh,Export kWh', ...each((day, time, i) => [`2025-03-${day.slice(0, 2)}T${time}:00Z`, 0.2, sent(i)].join())],
  ambiguous: ['Date,Time,Use,Solar', ...HALF_HOURS.map((time, i) => ['03/04/2025', time, 0.2, sent(i)].join())],
  many: [['Date', 'Time', ...Array.from({ length: 12 }, (_, i) => `N${i}`), 'Used kWh', 'Sent kWh'].join(), ...each((day, time, i) => [day, time, ...Array(12).fill('x'), 0.2, sent(i)].join())],
  aurora: ['Date,Time Start,Time End,Tariff,kWh', ...each((day, time, i) => [`${day},${time},,T93PEAK,0.3`, `${day},${time},,T140,${sent(i)}`])]
};

// The parts of the page that the converter uses, without its delays: a conversion is there as soon as it can be.
function open(root, rows, { place = 'qld', zone = 'Australia/Brisbane' } = {}) {
  const source = table(...rows);
  const aurora = isAurora(source);
  const meter = aurora ? { place: 'tas', zone: 'Australia/Hobart' } : { place, zone };
  const answers = aurora ? startAuroraAnswers(source) : startAnswers(source, zone);
  const converter = {
    id: 'a', name: 'a.csv', table: source, aurora, answers, doubt: aurora ? null : fileDoubt(source, answers), dates: null, datesUnsure: false, datesMatter: false, datesSample: null, midnight: null,
    asked: false, touched: new Set(), opened: new Set(), kept: new Set(), all: false, trial: null, view: 0, result: null, downloaded: false, next: null
  };
  const app = { state: { converter, meter, previous: null }, focus() {}, whenReleased: (work) => work() };
  const draw = () => {
    app.converting = deriveConverter(app.state);
    fill(root, converterContents(app));
  };
  app.render = () => {
    draw();
    const { mapping, key, value, error, aurora: asAurora } = app.converting;
    if (!mapping || value || error) return;
    converter.result = { key, value: null, error: null };
    try {
      const found = JOBS.get('convert')({ id: 'a', table: source, mapping, aurora: asAurora, dates: converter.dates });
      Object.assign(converter.result, { value: found });
      converter.midnight = found.summary.midnight;
      if (asAurora) Object.assign(converter, { datesUnsure: found.datesUnsure, datesSample: found.datesSample, datesMatter: found.datesMoved || (found.datesUnsure && converter.dates !== 'written') });
    } catch (thrown) {
      if (thrown.name !== 'InputError') throw thrown;
      converter.result.error = { code: thrown.code, details: thrown.details };
    }
    draw();
  };
  app.convertEdit = (change) => { change(); app.render(); };
  app.setPlace = (to, there) => {
    const isMoved = meter.zone !== there;
    Object.assign(meter, { place: to, zone: there });
    app.convertEdit(() => { if (isMoved) tryOut(converter, 'convert-place', () => placeChanged(app.state)); });
  };
  app.render();
  return app;
}

const byId = (root, id) => root.all((node) => node.id === id)[0] ?? null;
const isField = ({ nodeName }) => nodeName === 'SELECT' || nodeName === 'INPUT';
const choose = (root, id, value) => {
  const node = byId(root, id);
  assert.ok(node, id);
  if (node.nodeName === 'INPUT' && node.type !== 'text') node.checked = value ?? true;
  else node.value = value;
  node.fire(node.nodeName === 'INPUT' && node.type === 'text' ? 'input' : 'change');
};
const asked = (root) => root.all((node) => node.getAttribute('class') === 'asked');
const title = (root) => byId(root, 'convert-questions-title').textContent;

function check(root, app, story) {
  const { converter, meter } = app.state;
  const { answers, table: source } = converter;
  const { problems, value, error, mapping } = app.converting;
  const parts = asked(root);
  const count = parts.length === 1 ? 'one' : numberWord(parts.length);
  const heading = title(root).toLowerCase();
  // The heading counts the questions, and each of them has something to answer.
  if (parts.length > 0) assert.equal(heading, `${count} ${parts.length === 1 ? 'thing' : 'things'} only you can answer`, story);
  else assert.equal(heading.startsWith('everything was worked out'), problems.length === 0, story);
  for (const part of parts) assert.ok(part.all(isField).length > 0 || part.all((node) => /^convert-(import|export)$/.test(node.id)).length > 0, `${story}: ${part.textContent}`);
  // All that is still open is among the questions, and the preview lists the same.
  const questions = byId(root, 'convert-questions');
  for (const { id } of problems) if (id !== 'convert-check') assert.ok(byId(questions, id), `${story}: ${id} is open but not asked`);
  const list = byId(root, 'convert-open') ?? byId(root, 'convert-wrong');
  assert.equal(list ? list.all(({ nodeName }) => nodeName === 'LI').length : 0, value ? 0 : problems.length, story);
  assert.equal(Boolean(byId(root, 'convert-result')), Boolean(value), story);
  if (value) assert.ok(mapping && !error && problems.every(({ id }) => id === 'convert-dates'), story);
  // Every list shows what is in use, also after its options changed.
  const uses = new Map(source.rows[0].map((_, index) => [index, useOf(answers, index)]));
  const isGrouped = byId(root, 'convert-column-day') !== null;
  for (const [index, use] of uses) {
    const list = byId(root, `convert-column-${index}`);
    if (list) assert.equal(list.value, use, `${story}: column ${index}`);
    else assert.ok(use === 'none' || (isGrouped && (use === 'first' || use === 'last')), `${story}: column ${index} is used as ${use} and has no list`);
  }
  // A page built afresh would show the same in every list and box.
  const fresh = el('main', null, converterContents(app));
  const state = (page) => page.all(isField).map((node) => [node.id, node.type === 'radio' || node.type === 'checkbox' ? node.checked : node.value]);
  assert.deepEqual(state(root), state(fresh), story);
  // Nothing about the place is left to a guess that nobody can see.
  if (!parts.some(({ id }) => id === 'convert-ask-clock')) assert.match(byId(root, 'convert-more').childNodes[0].textContent, /home in /, story);
  assert.equal(converter.aurora && isAuroraMapping(source, mappingOf(source, answers, meter.zone)), app.converting.aurora, story);
}

test('the questions, the heading, what is still open and what is converted agree after any changes', (t) => {
  const root = fakePage(t);
  let seed = 7;
  const random = (most) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >> 8) % most;
  };
  let converted = 0;
  for (let turn = 0; turn < 140; turn++) {
    const name = Object.keys(FILES)[turn % Object.keys(FILES).length];
    fill(root);
    const app = open(root, FILES[name], random(2) ? {} : { place: 'nsw', zone: 'Australia/Sydney' });
    let story = `${turn} ${name}`;
    check(root, app, story);
    for (let step = 0; step < 12; step++) {
      // Half of the time this answers something that is still open, so that files are converted as well.
      const open = random(2) && app.converting.problems.map(({ id }) => byId(root, id)).find(Boolean);
      const within = open ? [open, ...open.all(isField)].filter(isField) : [];
      const fields = within.length > 0 ? within : root.all((node) => isField(node) && node.id !== 'convert-view');
      const field = fields[random(fields.length)];
      if (field.nodeName === 'SELECT') field.value = field.options[random(field.options.length)].value;
      else if (field.type === 'text') field.value = ['', '0', '1', '2', '99'][random(5)];
      else field.checked = field.type === 'radio' || !field.checked;
      story += ` > ${field.id}=${field.type === 'checkbox' ? field.checked : field.value}`;
      field.fire(field.type === 'text' ? 'input' : 'change');
      check(root, app, story);
      if (app.converting.value) converted += 1;
    }
  }
  assert.ok(converted > 100, `${converted}`);
});

test('a list shows its value after its options changed', (t) => {
  const root = fakePage(t);
  const list = (value, ...options) => el('select', { id: 'a', value }, options.map((one) => el('option', { value: one }, one)));
  fill(root, list('b', 'a', 'b'));
  for (const [value, ...options] of [['z', 'a', 'b', 'x', 'y', 'z'], ['b', 'b'], ['c', 'a', 'b', 'c', 'd'], ['a', 'a', 'b'], ['q', 'p', 'q', 'r']]) {
    fill(root, list(value, ...options));
    assert.equal(byId(root, 'a').value, value);
  }
  fill(root, el('select', { id: 'a', value: 'type' }, el('optgroup', { label: 'One' }, el('option', { value: 'none' })), el('optgroup', { label: 'Two' }, el('option', { value: 'type' }))));
  assert.equal(byId(root, 'a').value, 'type');
});

test('days of readings do not leave a question without a field', (t) => {
  const root = fakePage(t);
  const app = open(root, FILES.long);
  choose(root, 'convert-column-1', 'none'); // asks where the times are
  choose(root, 'convert-layout-wide');
  assert.ok(app.state.converter.opened.has('convert-time') || !asked(root).some(({ id }) => id === 'convert-ask-when'));
  assert.ok(!asked(root).some(({ id }) => id === 'convert-ask-when'));
  check(root, app, 'wide');
});

test('questions that come up while going through a list go away with the choice', (t) => {
  const root = fakePage(t);
  const app = open(root, FILES.typed, { place: 'nsw', zone: 'Australia/Sydney' });
  const before = asked(root).map(({ id }) => id);
  const { value } = byId(root, 'convert-column-0');
  for (const use of ['none', 'signed', 'quality', 'import', value]) choose(root, 'convert-column-0', use);
  assert.deepEqual(asked(root).map(({ id }) => id), before);
  for (const layout of ['wide', 'long']) choose(root, `convert-layout-${layout}`);
  assert.deepEqual(asked(root).map(({ id }) => id), before);
  // One that a settled choice needs stays, also once it is answered.
  choose(root, 'convert-column-2', 'none');
  assert.ok(asked(root).some(({ id }) => id === 'convert-ask-energy'));
  choose(root, 'convert-type', '2');
  assert.equal(byId(root, 'convert-column-2').value, 'type');
  assert.ok(asked(root).some(({ id }) => id === 'convert-ask-energy'));
  check(root, app, 'typed');
});

test('an Aurora file without its row of names is not said to be worked out', (t) => {
  const root = fakePage(t);
  const app = open(root, FILES.aurora);
  choose(root, 'convert-header', '');
  assert.match(title(root), /^One thing only you can answer$/);
  assert.ok(byId(byId(root, 'convert-questions'), 'convert-header'));
  assert.equal(byId(root, 'convert-header-error'), null); // not while someone is typing
  byId(root, 'convert-header').fire('blur');
  assert.match(byId(root, 'convert-header-error').textContent, /^Enter the number of the row/);
  choose(root, 'convert-header', '1'); // stays where it is, as someone is typing in it
  assert.ok(byId(byId(root, 'convert-questions'), 'convert-header'));
  check(root, app, 'aurora');
});

test('the place is named where the times have their own clock, and asked if the power sent does not fit it', (t) => {
  const root = fakePage(t);
  // Sent from 9 am to 4 pm UTC, which is the evening and night of Queensland.
  const app = open(root, FILES.own);
  if (byId(root, 'convert-marks-start')) choose(root, 'convert-marks-start');
  assert.ok(!usesPlace(app.state.converter.table, app.state.converter.answers) && app.converting.value);
  assert.ok(byId(byId(root, 'convert-questions'), 'convert-place'));
  fill(root);
  const london = open(root, FILES.own, { place: 'other', zone: 'Europe/London' });
  if (byId(root, 'convert-marks-start')) choose(root, 'convert-marks-start');
  assert.ok(london.converting.value);
  assert.equal(byId(byId(root, 'convert-questions'), 'convert-place'), null);
  assert.match(byId(root, 'convert-more').childNodes[0].textContent, /times that name their own clock, home in Europe\/London/);
});
