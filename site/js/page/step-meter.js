// The first step, once a file is loaded: what it holds, where the home is and the questions about it. `app` is described in main.js.

import { perDayText } from './conversion.js';
import { usesPlace } from './convert-entry.js';
import { el } from './dom.js';
import { middleCut } from './format.js';
import { button, disclosure, facts, radioField, section, selectField } from './forms.js';
import { chooseNmi, chooseRole, describeReadings, missingText, ROLE_NAMES } from './meter-entry.js';
import { allZones, ELSEWHERE, ownClock, placeName, placeOf, PLACES } from './places.js';
import { implausibleTexts } from './report-data.js';
import { stepPage } from './step-frame.js';

// Where the home is. The converter asks the same question.
export function placeFields(app, prefix) {
  const { meter } = app.state;
  const fields = [selectField({
    id: `${prefix}-place`, label: 'Where is the home?', hint: 'This sets the time zone.', value: meter.place,
    options: [...PLACES.map(({ id, name }) => [id, name]), [ELSEWHERE, 'Somewhere else']],
    change: (id) => app.setPlace(id, placeOf(id)?.zone ?? meter.zone)
  })];
  if (meter.place === ELSEWHERE) {
    fields.push(selectField({
      id: `${prefix}-zone`, label: 'Time zone', value: meter.zone, options: allZones(meter.zone).map((zone) => [zone, zone.replaceAll('_', ' ')]),
      change: (zone) => app.setPlace(ELSEWHERE, zone)
    }));
  }
  return fields;
}

const hasChannelQuestion = ({ channels, askChannels }) => askChannels || channels.some(({ role }) => !role);

function channelFields(app, { channels }) {
  return channels.map(({ id, field, name, hint, options, role }) => [
    selectField({
      id: field, label: `Channel ${name}`, hint, value: role, choose: role ? null : 'Choose', error: app.problem(field),
      options: options.map((one) => [one, ROLE_NAMES.get(one)]),
      change: (value) => app.edit(() => chooseRole(app.state.meter, id, value), field)
    }),
    role === 'separate' && el('p', { class: 'small' }, 'Left out of the results. A battery usually cannot supply a separate circuit.')
  ]);
}

function placeQuestion(app) {
  const { meter, file } = app.state;
  // Another place would change what the times of a converted file mean, so that is only asked in the converter.
  if (!file.converted || !usesPlace(file.converted.table, file.converted.answers)) return placeFields(app, 'meter');
  return [facts([['Home', placeName(meter)]]), el('p', null, 'The file was converted for this place.'),
    button('Change the conversion', app.reopenConverter, { kind: 'link', id: 'meter-reopen' })];
}

// Only what the file itself does not say.
function questions(app, found) {
  const { meter, file } = app.state;
  const set = (name, id) => (value) => app.edit(() => { meter[name] = value; }, id);
  return [
    found.askNmi && radioField({
      id: 'meter-nmi', legend: 'Which meter is for this home?', hint: 'Your file has more than one meter number (NMI). It is on your bill.',
      value: meter.nmi, error: app.problem('meter-nmi'), big: true, change: (nmi) => app.edit(() => chooseNmi(meter, nmi), 'meter-nmi'),
      options: found.nmis.map(({ nmi, perDay }) => [nmi, `${nmi}, ${perDay.toFixed(1)} kWh a day`])
    }),
    found.askClock && radioField({
      id: 'meter-clock', legend: 'Which clock does the file use?',
      hint: 'Not sure? Compare a time in the file with something you remember, such as a power cut.',
      value: meter.clock, error: app.problem('meter-clock'), big: true, change: set('clock', 'meter-clock'),
      options: [['nem', 'Eastern standard time, the NEM12 standard'], ['local', ownClock(meter.zone)]]
    }),
    hasChannelQuestion(found) ? section('channels', 'What does each channel measure?', {},
      el('p', null, 'Your meter records more than one flow of power. Your bill may name them.'), el('div', { class: 'fields' }, channelFields(app, found)))
      : !file.data.converted && found.channels.length > 0 && disclosure('meter-channels', 'Check what each channel measures', el('div', { class: 'fields' }, channelFields(app, found))),
    found.askExport && radioField({
      id: 'meter-export', legend: 'Does this home send solar power to the grid?', hint: 'Your file has no readings for power sent to the grid.',
      value: meter.noExport, error: app.problem('meter-export'), big: true, change: set('noExport', 'meter-export'),
      options: [['none', 'No. We have no solar, or none is sent to the grid'], ['missing', 'Yes, or we used to. The readings are missing']]
    }),
    found.solar && radioField({
      id: 'meter-solar', legend: `Was solar installed around ${found.solar}?`, hint: 'Your file shows no power sent to the grid before then.',
      value: found.solarAnswer, error: app.problem('meter-solar'), big: true,
      change: (solar) => app.edit(() => Object.assign(meter, { solar, solarDate: found.solar }), 'meter-solar'),
      options: [['yes', 'Yes. Use readings from then on'], ['no', 'No. Use the whole file']]
    })
  ];
}

function fileCard(app, { exam }) {
  const { file } = app.state;
  const rows = [file.converted && ['Format', 'Converted to NEM12'], ...(exam?.readings ? [
    ['Readings', describeReadings(exam)], ['Missing', missingText(exam)], ['Power bought', perDayText(exam.perDay.import)], ['Power sent', perDayText(exam.perDay.export)]
  ] : [])].filter(Boolean);
  return section('meter-file', middleCut(file.name), { kind: 'card' }, rows.length > 0 && facts(rows),
    el('div', { class: 'buttons' },
      button('Replace file', app.chooseFile, { id: 'choose-file' }),
      file.converted && !usesPlace(file.converted.table, file.converted.answers) && button('Change the conversion', app.reopenConverter, { kind: 'link', id: 'meter-reopen' })));
}

export function meterStep(app) {
  const { meter: found, cannot } = app.derived;
  const message = found.problems.find(({ id }) => id === 'meter-message');
  const unlikely = found.exam?.readings ? implausibleTexts(found.exam) : [];
  return stepPage(app, 'meter', { title: 'Check your meter data', intro: 'Make sure this is the right file, and say where the home is.' },
    message && el('div', { class: 'error-box', id: 'meter-message', tabindex: '-1' }, el('p', null, message.text)),
    cannot && el('p', { class: 'note', id: 'meter-cannot' }, found.exam.cannot ? 'There is not enough data to give you an answer.' : `There is not enough data in the last ${found.period} months, which you chose, to give you an answer.`),
    unlikely.length > 0 && el('div', { class: 'note' }, unlikely.map((text) => el('p', null, text))),
    el('div', { class: 'halves' }, fileCard(app, found), section('meter-home', 'Your home', { kind: 'card' }, placeQuestion(app))),
    questions(app, found));
}
