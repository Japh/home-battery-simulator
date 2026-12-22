// Step 1: the meter file and the questions about it. `app` is described in main.js.

import { usesPlace } from './convert-entry.js';
import { el } from './dom.js';
import { middleCut } from './format.js';
import { button, disclosure, facts, radioField, selectField } from './forms.js';
import { chooseNmi, chooseRole, describeReadings, missingText, ROLE_NAMES } from './meter-entry.js';
import { implausibleTexts } from './report-data.js';
import { allZones, ELSEWHERE, ownClock, placeOf, PLACES } from './places.js';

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

const placeName = ({ place, zone }) => placeOf(place)?.name ?? zone.replaceAll('_', ' ');

const refusedBox = (app) => {
  const { refused, previous } = app.state;
  return el('div', { class: 'error-box', id: 'refused', tabindex: '-1', role: 'group', 'aria-labelledby': 'refused-title' },
    el('p', null, el('strong', { id: 'refused-title' }, refused.title), ` ${refused.text}`),
    el('div', { class: 'buttons' },
      button('Choose a different file', app.chooseFile, { id: 'choose-file' }),
      previous && button(`Keep using ${middleCut(previous.file.name, 40)}`, app.keepPrevious, { kind: 'link' })));
};

function emptyStep(app) {
  const { reading, refused } = app.state;
  if (reading) return el('p', null, `Reading ${middleCut(reading.name)}.`);
  if (refused) return refusedBox(app);
  return el('div', { class: 'drop' },
    el('p', { class: 'strong' }, el('span', { class: 'drop-rest' }, 'Drop your meter file here'), el('span', { class: 'drop-over' }, 'Drop to read this file')),
    button('Choose meter file', app.chooseFile, { id: 'choose-file' }),
    el('p', { class: 'small muted' }, 'A NEM12 file works straight away. Other CSV files can be converted here.'));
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

function questions(app, found) {
  const { meter, file } = app.state;
  const set = (name, id) => (value) => app.edit(() => { meter[name] = value; }, id);
  return [
    found.askNmi && radioField({
      id: 'meter-nmi', legend: 'Which meter is for this home?', hint: 'Your file has more than one meter number (NMI). It is on your bill.',
      value: meter.nmi, error: app.problem('meter-nmi'), change: (nmi) => app.edit(() => chooseNmi(meter, nmi), 'meter-nmi'),
      options: found.nmis.map(({ nmi, perDay }) => [nmi, `${nmi}, ${perDay.toFixed(1)} kWh a day`])
    }),
    // Another place would change what the times of a converted file mean, so that is only asked in the converter.
    file.converted && usesPlace(file.converted.table, file.converted.answers)
      ? el('div', null, facts([['Home', placeName(meter)]]), el('p', { class: 'small' }, 'The file was converted for this place. ', button('Change the conversion', app.reopenConverter, { kind: 'link' })))
      : el('div', { class: 'stack' }, placeFields(app, 'meter')),
    found.askClock && radioField({
      id: 'meter-clock', legend: 'Which clock does the file use?',
      hint: 'Not sure? Compare a time in the file with something you remember, such as a power cut.',
      value: meter.clock, error: app.problem('meter-clock'), change: set('clock', 'meter-clock'),
      options: [['nem', 'Eastern standard time, the NEM12 standard'], ['local', ownClock(meter.zone)]]
    }),
    hasChannelQuestion(found) ? el('div', { class: 'stack' },
      el('h3', null, 'What does each channel measure?'),
      el('p', { class: 'small muted' }, 'Your meter records more than one flow of power. Your bill may name them.'), channelFields(app, found))
      : !file.data.converted && found.channels.length > 0 && disclosure('meter-channels', 'Check what each channel measures', channelFields(app, found)),
    found.askExport && radioField({
      id: 'meter-export', legend: 'Does this home send solar power to the grid?', hint: 'Your file has no readings for power sent to the grid.',
      value: meter.noExport, error: app.problem('meter-export'), change: set('noExport', 'meter-export'),
      options: [['none', 'No. We have no solar, or none is sent to the grid'], ['missing', 'Yes, or we used to. The readings are missing']]
    }),
    found.solar && radioField({
      id: 'meter-solar', legend: `Was solar installed around ${found.solar}?`, hint: 'Your file shows no power sent to the grid before then.',
      value: found.solarAnswer, error: app.problem('meter-solar'),
      change: (solar) => app.edit(() => Object.assign(meter, { solar, solarDate: found.solar }), 'meter-solar'),
      options: [['yes', 'Yes. Use readings from then on'], ['no', 'No. Use the whole file']]
    })
  ];
}

export function meterForm(app) {
  const { file } = app.state;
  if (!file) return emptyStep(app);
  const { meter: found } = app.derived;
  const message = found.problems.find(({ id }) => id === 'meter-message');
  const unlikely = found.exam?.readings ? implausibleTexts(found.exam) : [];
  return el('div', { class: 'stack' },
    facts([['File', middleCut(file.name)], file.converted && ['', 'Converted to NEM12'], found.exam?.readings && ['Readings', describeReadings(found.exam)]].filter(Boolean)),
    el('div', { class: 'buttons' },
      button('Replace file', app.chooseFile, { id: 'choose-file' }),
      file.converted && !usesPlace(file.converted.table, file.converted.answers) && button('Change the conversion', app.reopenConverter, { kind: 'link' })),
    message && el('div', { class: 'error-box', id: 'meter-message', tabindex: '-1' }, el('p', null, message.text)),
    unlikely.length > 0 && el('div', { class: 'note' }, unlikely.map((text) => el('p', null, text))),
    questions(app, found));
}

export function meterSummary(app) {
  const { file } = app.state;
  if (!file) return null;
  const { exam, separate } = app.derived.meter;
  const leftOut = separate || (file.converted?.separateRows > 0 ? 1 : 0);
  return facts([
    ['File', middleCut(file.name)],
    exam?.readings && ['Period', describeReadings(exam).split(', every')[0]],
    exam?.readings && ['Missing', missingText(exam)],
    leftOut > 0 && ['Left out', leftOut === 1 ? '1 circuit' : `${leftOut} circuits`]
  ].filter(Boolean));
}
