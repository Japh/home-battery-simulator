// The check of a conversion: the shape of a usual day, what follows from it and the figures. `app` is described in main.js,
// and `derived` is from deriveConverter().

import { describeLeftOut, describeSentHours, perDayText, periodText, readingName, readingValue, viewName } from './conversion.js';
import { el, svg } from './dom.js';
import { frame, hourNames, line, px, text } from './draw.js';
import { clockTime, lengths, middleCut } from './format.js';
import { bullets, button, disclosure, facts, selectField, table } from './forms.js';
import { leftOutTexts } from './report-data.js';
import { converterIssueText } from './words.js';

const TALL = 300;
const EDGE = 24; // for the words at the top and the bottom

const EMPTY = new Array(24).fill(0);

// Hours of a usual day: bought above the line and sent below it, on one scale.
function drawShape(node, width, { import: bought, export: sent }) {
  const [up, down] = [bought ?? EMPTY, sent ?? EMPTY];
  const [pitch, base] = [width / 24, TALL / 2];
  const scale = (base - EDGE) / (Math.max(...up, ...down) || 1);
  const gap = Math.min(3, pitch * 0.2);
  const bar = (value, hour, way, name) => value * scale >= 0.3 && svg('rect', {
    x: px(hour * pitch + gap / 2), y: px(way < 0 ? base - value * scale : base), width: px(pitch - gap), height: px(value * scale), rx: px(Math.min(4, (value * scale) / 2)), class: name
  });
  frame(node, width, TALL + 28,
    line(width / 2, 0, width / 2, TALL, 'midday'), text(width / 2 + 8, 14, 'start', 'Midday'),
    up.map((value, hour) => bar(value, hour, -1, 'bought')), down.map((value, hour) => bar(value, hour, 1, 'sent')),
    line(0, base, width, base, 'base'), text(0, 14, 'start', 'Bought', 'strong'), text(0, TALL - 4, 'start', 'Sent', 'strong'),
    hourNames((hour) => hour * pitch, TALL + 22));
}

const hourName = (hour) => `${clockTime(hour * 60)} to ${clockTime(((hour + 1) % 24) * 60)}`;

function figures({ converter, meter }, { value }, app) {
  const { usualDay } = value;
  const view = Math.min(converter.view, value.views.length - 1);
  const amount = (list, hour) => (list ? list[hour].toFixed(2) : '–');
  return disclosure('convert-figures', 'See the figures',
    el('h3', null, 'Readings after conversion'),
    value.views.length > 1 && selectField({
      id: 'convert-view', label: 'Show', value: view, options: value.views.map((one, i) => [i, viewName(one, meter.zone)]),
      change: (chosen) => { converter.view = Number(chosen); app.render(); }
    }),
    table({
      label: 'Readings after conversion', stacked: false, head: ['Reading', 'Bought, kWh', 'Sent, kWh'],
      rows: value.views[view].rows.map((row) => [readingName(row, meter.zone), readingValue(row.import), readingValue(row.export)])
    }),
    el('h3', null, 'An average day'),
    table({ label: 'An average day', stacked: false, head: ['Hour', 'Bought, kWh', 'Sent, kWh'], rows: EMPTY.map((_, hour) => [hourName(hour), amount(usualDay.import, hour), amount(usualDay.export, hour)]) }));
}

function shape({ answers }, { value }) {
  const { text: about, fit } = describeSentHours(value.usualDay.export, answers.kind);
  const sign = { solar: '✓', odd: '!' }[fit];
  return [
    el('div', { class: 'chart', id: 'convert-chart', role: 'img', 'aria-label': `Power bought and sent in each hour of an average day. ${about}`, draw: (node, width) => drawShape(node, width, value.usualDay) }),
    el('p', { class: `shape ${fit}` }, sign && el('strong', { 'aria-hidden': 'true' }, sign), el('span', null, about))
  ];
}

function result(app, derived) {
  const { converter, meter } = app.state;
  const { value } = derived;
  const extra = value.issues.find(({ code }) => code === 'extra-cells');
  const notes = [...value.issues.filter((issue) => issue !== extra).map(converterIssueText), ...describeLeftOut(value.summary, value),
    ...leftOutTexts({ coverage: value.period, offsetMinutes: value.data.offsetMinutes, zone: meter.zone })];
  return el('div', { class: 'stack', id: 'convert-result' },
    extra && el('p', { class: 'note', id: 'convert-extra' }, el('strong', null, converterIssueText(extra))),
    shape(converter, derived),
    facts([['Period', periodText(value, meter.zone)], ['Each reading covers', lengths(value.summary.lengths)],
      ['Power bought', perDayText(value.perDay.import)], ['Power sent', perDayText(value.perDay.export)]]),
    derived.datesCorrected && el('p', { class: 'small' }, 'Early-morning dates in this file were corrected.'),
    notes.length > 0 && el('div', { class: 'note' }, el('p', null, el('strong', null, notes.length === 1 ? 'One thing to know' : `${notes.length} things to know`)), bullets(notes)),
    figures(app.state, derived, app));
}

function waiting(app, { mapping, problems, error }) {
  const linkTo = ({ id, link }) => (id === 'convert-check' ? link : el('a', { href: `#${id}`, click: (event) => { event.preventDefault(); app.focus(id); } }, link));
  const links = el('ul', null, problems.map((problem) => el('li', null, linkTo(problem))));
  if (error) return el('div', { class: 'error-box', id: 'convert-wrong' }, el('p', null, el('strong', null, 'This cannot be converted yet')), links);
  if (mapping) return el('div', { class: 'to-come', id: 'convert-busy' }, el('p', { class: 'strong' }, 'Converting your file.'));
  return el('div', { class: 'to-come', id: 'convert-open' }, el('p', { class: 'strong' }, 'A preview will appear here.'), el('p', null, 'Still to answer:'), links);
}

export function previewCard(app, derived) {
  const { state: { converter, previous } } = app;
  return el('section', { class: 'check card stack', id: 'convert-check', tabindex: '-1', 'aria-labelledby': 'convert-check-title' },
    el('h2', { id: 'convert-check-title' }, 'Does this look like your home?'),
    derived.value ? result(app, derived) : waiting(app, derived),
    el('div', { class: 'buttons' }, button('Use this data', app.useConversion, { kind: 'main', id: 'convert-use' }), button('Download as NEM12', app.downloadConversion, { id: 'convert-download' }),
      button('Choose a different file', app.chooseFile, { kind: 'link', id: 'convert-other' }),
      previous && button(`Keep using ${middleCut(previous.file.name, 40)}`, app.keepPrevious, { kind: 'link', id: 'keep-previous' })),
    converter.downloaded && el('p', { class: 'small' }, 'Next time you can choose this file and skip these questions.'));
}
