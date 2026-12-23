// The converter: questions about a file that is not NEM12, and a check of the result. `app` is described in
// main.js. app.state.converter is { id, name, table, aurora, answers, dates, midnight, asked, touched, view,
// result, downloaded }, where result is { key, value } or { key, error } for the mapping with that key.

import {
  ASK_QUALITY, changeTimeColumn, changeZone, checkAnswers, clockOptions, columnsOf, columnUses, commaQuestion, dateQuestion, energyCheck, energyKey, fieldOfError,
  fileDoubt, firstRows, hasOwnClock, headerRowOf, isAuroraMapping, isChecked, mappingKey, mappingOf, midnightSample, numberColumns, timeHint, typesOf, wideText
} from './convert-entry.js';
import { describeClockFit, describeLeftOut, describeSentHours, perDayText, periodText, readingName, readingValue, viewName } from './conversion.js';
import { DAY } from '../time.js';
import { el } from './dom.js';
import { date, lengths, middleCut } from './format.js';
import { bullets, button, checkboxField, disclosure, facts, radioField, section, selectField, table, textField, tickField } from './forms.js';
import { ROLE_NAMES } from './meter-entry.js';
import { OFFSETS, offsetText } from './places.js';
import { leftOutTexts } from './report-data.js';
import { screenTitle } from './step-frame.js';
import { placeFields } from './step-meter.js';
import { converterErrorText, converterIssueText, fileDoubtText } from './words.js';

// What follows from the answers: { problems, mapping, key, aurora, value, error, datesCorrected }. mapping is null while there are problems.
export function deriveConverter({ converter, meter }) {
  const { table: rows, answers, aurora, dates, result } = converter;
  // The dates of an Aurora file can only be corrected while its other answers stay as they were.
  const mapping = mappingOf(rows, answers, meter.zone);
  const asAurora = aurora && isAuroraMapping(rows, mapping);
  const problems = checkAnswers(rows, answers, { aurora: asAurora, dates, datesUnsure: converter.datesUnsure });
  // Which day a reading is from can only be asked after a first conversion.
  const blocking = problems.filter(({ id }) => id !== 'convert-dates');
  if (blocking.length > 0) return { problems, mapping: null, aurora: asAurora };
  const key = `${mappingKey(mapping)} ${asAurora} ${dates}`;
  const current = result?.key === key ? result : null;
  const found = { problems, mapping, key, aurora: asAurora, value: current?.value ?? null, error: current?.error ?? null };
  if (found.error) {
    const text = converterErrorText(found.error);
    found.problems = [...problems, { id: fieldOfError(found.error, answers) ?? 'convert-check', text, link: text }];
  }
  // Whether to say that dates were corrected: not while the person has yet to say which day is right.
  found.datesCorrected = Boolean(found.value?.datesMoved) && !problems.some(({ id }) => id === 'convert-dates');
  return found;
}

const rolesOffered = ['import', 'export', 'separate', 'ignore'].map((role) => [role, ROLE_NAMES.get(role)]);

function createFields(app, derived) {
  const { converter, meter } = app.state;
  const { answers, table: rows } = converter;
  // An answer that is still open is only an error once the person has tried to go on.
  const problem = (id) => (converter.asked || converter.touched.has(id) ? derived.problems.find((one) => one.id === id)?.text ?? null : null);
  const set = (changes) => app.convertEdit(() => Object.assign(answers, changes));
  const columns = columnsOf(rows, answers);
  const columnOptions = (list) => list.map(({ index, name }) => [index, middleCut(name)]);
  const number = (value) => (value === null ? null : Number(value));
  const column = (id, label, field, { list = columns, hint, none = null, change = (value) => set({ [field]: value }) } = {}) => selectField({
    id, label, hint, value: answers[field] ?? (none ? 'none' : null), choose: answers[field] === null && !none ? 'Choose' : null, error: problem(id),
    options: [...columnOptions(list), ...(none ? [['none', none]] : [])], change: (value) => change(value === 'none' ? null : number(value))
  });
  return { app, converter, answers, rows, derived, meter, problem, set, columns, columnOptions, column, wide: answers.layout === 'wide' };
}

function layoutQuestions({ app, converter, answers, set, problem }) {
  return section('convert-layout-part', '1. Layout', {},
    radioField({
      id: 'convert-layout', legend: 'Each row of the file holds', value: answers.layout, options: [['long', 'One reading'], ['wide', 'One day of readings']],
      change: (layout) => set({ layout, kind: layout === 'wide' && answers.kind === 'columns' ? null : layout === 'long' && answers.kind === 'all' ? null : answers.kind })
    }),
    textField({
      id: 'convert-header', label: 'Row with the column names', hint: 'Enter 0 if there is none.', value: answers.headerLine, error: problem('convert-header'), most: 7,
      input: (headerLine) => set({ headerLine }), change: () => app.whenReleased(() => { converter.touched.add('convert-header'); app.render(); })
    }));
}

function timeQuestions(fields) {
  const { app, converter, answers, rows, set, problem, column, wide } = fields;
  const changeTime = (changes) => app.convertEdit(() => changeTimeColumn(answers, changes));
  const joined = !wide && answers.dateIn === 'one';
  const dates = dateQuestion(rows, answers);
  const midnight = answers.timeMarks === 'end' && converter.midnight ? midnightSample(rows, answers) : null;
  return section('convert-times-part', '2. Dates and times', {},
    !wide && radioField({
      id: 'convert-date-in', legend: 'Date and time are in', value: answers.dateIn, error: problem('convert-date-in'), options: [['one', 'One column'], ['two', 'Two columns']],
      change: (dateIn) => changeTime({ dateIn })
    }),
    el('div', { class: 'pair' },
      column('convert-date', joined ? 'Date and time column' : 'Date column', 'dateColumn', { change: (dateColumn) => changeTime({ dateColumn }) }),
      !wide && answers.dateIn === 'two' && column('convert-time', 'Time column', 'timeColumn', { change: (timeColumn) => changeTime({ timeColumn }) }),
      wide && column('convert-first', 'First reading', 'firstColumn'), wide && column('convert-last', 'Last reading', 'lastColumn')),
    wide && wideText(rows, answers) && el('p', { class: 'small' }, wideText(rows, answers)),
    radioField({
      id: 'convert-marks', legend: 'Each time marks the', hint: timeHint(rows, answers), value: answers.timeMarks, error: problem('convert-marks'),
      options: [['start', 'Start of the reading'], ['end', 'End of the reading']], change: (timeMarks) => set({ timeMarks })
    }),
    dates.options && radioField({
      id: 'convert-order', legend: `What date is ${dates.sample}?`, value: answers.dateOrder, error: problem('convert-order'),
      options: dates.options.map(({ order, name }) => [order, name]), change: (dateOrder) => set({ dateOrder })
    }),
    midnight && selectField({
      id: 'convert-midnight', label: `0:00 on ${midnight.day} means`, value: answers.midnight ?? converter.midnight,
      options: [['starting', `the end of ${midnight.before}`], ['ending', `the end of ${midnight.day}`]], change: (value) => set({ midnight: value })
    }));
}

function clockQuestions(fields) {
  const { app, answers, rows, derived, meter, set, problem } = fields;
  const own = hasOwnClock(rows, answers);
  const fit = derived.value && !own ? describeClockFit({ ...derived.value, clock: answers.clock }, meter.zone) : null;
  return section('convert-clock-part', '3. Clock', {},
    placeFields(app, 'convert'),
    own ? el('p', null, 'The times in this file say which clock they use, so there is nothing to choose.') : [
      radioField({
        id: 'convert-clock', legend: 'The times in the file', value: answers.clock, error: problem('convert-clock'),
        options: clockOptions(meter.zone, new Date().getFullYear()), change: (clock) => set({ clock })
      }),
      answers.clock === 'fixed' && selectField({
        id: 'convert-offset', label: 'Hours ahead of UTC', value: answers.offsetMinutes, choose: answers.offsetMinutes === null ? 'Choose' : null,
        error: problem('convert-offset'), options: OFFSETS.map((offset) => [offset, offsetText(offset)]), change: (value) => set({ offsetMinutes: value === null ? null : Number(value) })
      }),
      fit && el('p', { class: fit.isOdd ? 'note' : 'small' }, fit.text)
    ]);
}

function energyColumns({ answers, rows, set, problem, columnOptions }) {
  const options = columnOptions(numberColumns(rows, answers));
  const toggle = (list, value, on) => (on ? [...list, value] : list.filter((one) => one !== value));
  const listOf = (flow) => options.map(([value, name]) => ({ value, name, checked: answers[flow].includes(value) }));
  const hint = 'Choose more than one if your file splits them, such as peak and off-peak. Do not include a total.';
  return [
    checkboxField({
      id: 'convert-import', legend: 'Power bought from the grid', hint, options: listOf('import'), error: problem('convert-import'),
      change: (value, on) => set({ import: toggle(answers.import, value, on) })
    }),
    checkboxField({
      id: 'convert-export', legend: 'Solar sent to the grid', hint, error: problem('convert-export'),
      options: [...listOf('export'), { value: 'none', name: 'There is no such column', checked: answers.noExport }],
      change: (value, on) => set(value === 'none' ? { noExport: on, export: on ? [] : answers.export } : { export: toggle(answers.export, value, on), noExport: false })
    })
  ];
}

// Other tariffs in an Aurora file are asked about at the top.
const AURORA_TARIFFS = ['T140', 'T93PEAK', 'T93OFFPEAK'];
const isAskedAbove = ({ aurora }, type) => aurora && !AURORA_TARIFFS.includes(type);

function typeFields({ app, converter, answers, rows, problem, column, wide }) {
  const types = typesOf(rows, answers).slice(0, 20);
  return [
    !wide && column('convert-value', 'Column with the readings', 'valueColumn'),
    column('convert-type', 'Column that says which is which', 'typeColumn'),
    types.map((type, index) => {
      if (isAskedAbove(converter, type)) return null;
      const role = answers.roles.get(type) ?? null;
      return selectField({
        id: `convert-role-${index}`, label: `${type ? `“${middleCut(type)}”` : 'An empty cell'} means`, value: role, choose: role ? null : 'Choose',
        options: rolesOffered, error: problem(`convert-role-${index}`), change: (value) => app.convertEdit(() => answers.roles.set(type, value))
      });
    })
  ];
}

const KINDS = {
  long: [['columns', 'Separate columns'], ['signed', 'One column, with minus signs'], ['typed', 'One column, with another column saying which is which']],
  wide: [['all', 'Every reading is power bought'], ['signed', 'One row for each day, with minus signs'], ['typed', 'Separate rows, with a column saying which is which']]
};

function energyQuestions(fields) {
  const { app, answers, rows, set, problem, column, wide, columnOptions, columns } = fields;
  const { kind } = answers;
  const check = energyCheck(rows, answers);
  const comma = commaQuestion(rows, answers);
  const quality = answers.qualityColumn;
  return section('convert-energy-part', '4. Power bought and sent', {},
    radioField({
      id: 'convert-kind', legend: 'Power bought and sent are in', value: kind, error: problem('convert-kind'), options: KINDS[answers.layout], change: (value) => set({ kind: value })
    }),
    kind === 'columns' && !wide && energyColumns(fields),
    kind === 'signed' && [
      !wide && column('convert-signed', 'Column', 'signedColumn'),
      radioField({
        id: 'convert-positive', legend: 'A minus sign means', value: answers.positive === null ? null : answers.positive === 'import' ? 'export' : 'import', error: problem('convert-positive'),
        options: [['export', ROLE_NAMES.get('export')], ['import', ROLE_NAMES.get('import')]], change: (minus) => set({ positive: minus === 'export' ? 'import' : 'export' })
      })
    ],
    kind === 'typed' && typeFields(fields),
    check.confirm && el('div', { class: 'note stack' }, el('p', null, check.text), tickField({
      id: 'convert-checked', label: check.confirm, checked: isChecked(rows, answers), error: problem('convert-checked'),
      change: (on) => app.convertEdit(() => { answers.checked = on ? energyKey(rows, answers) : null; })
    })),
    comma.options && radioField({
      id: 'convert-comma', legend: `What does the comma in ${comma.sample} mean?`, value: answers.comma, error: problem('convert-comma'),
      options: comma.options, change: (value) => set({ comma: value })
    }),
    selectField({
      id: 'convert-unit', label: 'Unit', value: answers.unit, choose: answers.unit === null ? 'Choose' : null, options: ['kWh', 'Wh', 'kW'].map((unit) => [unit, unit]), error: problem('convert-unit'),
      hint: answers.unit === 'kW' ? 'Average power, turned into energy using the length of each reading.' : null, change: (unit) => set({ unit })
    }),
    selectField({
      id: 'convert-quality', label: 'Column that says if a reading was estimated', value: quality === ASK_QUALITY ? null : quality ?? 'none', choose: quality === ASK_QUALITY ? 'Choose' : null,
      error: problem('convert-quality'), options: [['none', 'There is no such column'], ...columnOptions(columns)],
      change: (value) => set({ qualityColumn: value === null ? ASK_QUALITY : value === 'none' ? null : Number(value) })
    }));
}

function resultRows({ value }, { view }, zone) {
  const shown = value.views[view] ?? value.views[0];
  return table({
    label: 'Readings after conversion', stacked: false, head: ['Reading', 'Bought, kWh', 'Sent, kWh'],
    rows: shown.rows.map((row) => [readingName(row, zone), readingValue(row.import), readingValue(row.export)])
  });
}

function auroraQuestions({ app, converter, answers, rows, derived, problem }) {
  const { datesUnsure, datesSample, dates } = converter;
  const types = typesOf(rows, answers);
  return [
    types.map((type, index) => isAskedAbove(converter, type) && selectField({
      id: `convert-role-${index}`, label: `What is tariff ${middleCut(type)}?`, value: answers.roles.get(type) ?? null, choose: answers.roles.get(type) ? null : 'Choose',
      options: rolesOffered, error: problem(`convert-role-${index}`), change: (role) => app.convertEdit(() => answers.roles.set(type, role))
    })),
    !derived.aurora && converter.datesMatter && el('p', { class: 'note', id: 'convert-dates-off' },
      'Early-morning dates are now used as they are written. They can only be corrected with Tasmanian time and the columns this file came with.'),
    derived.aurora && datesUnsure && radioField({
      id: 'convert-dates', legend: 'Which day is this reading from?', value: dates, error: problem('convert-dates'),
      hint: `Line ${datesSample.line} of the file has the date ${date(datesSample.written * DAY)} and the time ${datesSample.time}. Some Aurora files put early-morning readings on the day before.`,
      options: [['written', date(datesSample.written * DAY)], ['utc', date(datesSample.moved * DAY)]], change: (value) => app.convertEdit(() => { converter.dates = value; })
    })
  ];
}

function checkSection(fields) {
  const { app, converter, derived, meter } = fields;
  const { value, error, problems } = derived;
  const extra = value?.issues.find(({ code }) => code === 'extra-cells');
  const notes = value ? [...value.issues.filter((issue) => issue !== extra).map(converterIssueText), ...describeLeftOut(value.summary, value),
    ...leftOutTexts({ coverage: value.period, offsetMinutes: value.data.offsetMinutes, zone: meter.zone })] : [];
  const sent = value && describeSentHours(value.sentHours);
  const list = converter.asked ? problems : problems.filter(() => error);
  const open = converter.asked || error ? [] : problems;
  const linkTo = ({ id, text }) => el('a', { href: `#${id}`, click: (event) => { event.preventDefault(); app.focus(id); } }, text);
  return el('section', { class: 'check card stack', id: 'convert-check', tabindex: '-1', 'aria-labelledby': 'convert-check-title' },
    el('h2', { id: 'convert-check-title' }, converter.aurora ? 'Check the result' : '5. Check the result'),
    converter.aurora && auroraQuestions(fields),
    list.length > 0 && el('div', { class: 'error-box', id: 'convert-problems', tabindex: '-1' },
      el('p', null, el('strong', null, `${list.length === 1 ? 'One thing' : `${list.length} things`} to fix before you can continue`)),
      el('ul', null, list.map((one) => el('li', null, one.id === 'convert-check' ? one.text : linkTo(one))))),
    open.length > 0 && el('div', { id: 'convert-open' }, el('p', null, el('strong', null, 'Still to answer')), el('ul', null, open.map((one) => el('li', null, linkTo(one))))),
    value ? [
      extra && el('p', { class: 'note', id: 'convert-extra' }, el('strong', null, converterIssueText(extra))),
      facts([['Period', periodText(value, meter.zone)], ['Each reading covers', lengths(value.summary.lengths)],
        ['Power bought', perDayText(value.perDay.import)], ['Power sent', perDayText(value.perDay.export)]]),
      sent && el('p', { class: sent.isOdd ? 'note' : 'small' }, sent.text),
      derived.datesCorrected && el('p', { class: 'small' }, 'Early-morning dates in this file were corrected.'),
      value.views.length > 1 && selectField({
        id: 'convert-view', label: 'Show', value: Math.min(converter.view, value.views.length - 1), options: value.views.map((view, i) => [i, viewName(view, meter.zone)]),
        change: (view) => { converter.view = Number(view); app.render(); }
      }),
      resultRows(derived, converter, meter.zone),
      notes.length > 0 && el('div', { class: 'note' }, el('p', null, el('strong', null, notes.length === 1 ? 'One thing to know' : `${notes.length} things to know`)), bullets(notes))
    ] : !error && el('p', { class: 'muted' }, derived.mapping ? 'Converting your file.' : 'A preview will appear here.'),
    el('div', { class: 'buttons' }, button('Use this data', app.useConversion, { kind: 'main', id: 'convert-use' }), button('Download as NEM12', app.downloadConversion, { id: 'convert-download' })),
    converter.downloaded && el('p', { class: 'small' }, 'Next time you can choose this file and skip these questions.'),
    el('div', { class: 'buttons' }, button('Choose a different file', app.chooseFile, { kind: 'link', id: 'convert-other' }),
      app.state.previous && button(`Keep using ${middleCut(app.state.previous.file.name, 40)}`, app.keepPrevious, { kind: 'link' })));
}

function startOfFile({ rows, answers, columns }) {
  if (headerRowOf(rows, answers) === -1) return null;
  const uses = columnUses(rows, answers);
  const shown = columns.slice(0, 100);
  return section('convert-raw', 'The start of your file', { kind: 'card raw' },
    el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'The start of your file' }, el('table', null,
      el('thead', null, el('tr', null, shown.map(({ name }) => el('th', { scope: 'col' }, middleCut(name)))),
        el('tr', null, shown.map(({ index }) => el('td', { class: uses.has(index) ? 'use' : 'unused' }, uses.get(index) ?? 'Not used')))),
      el('tbody', null, firstRows(rows, answers).map((row) => el('tr', null, shown.map(({ index }) => el('td', null, middleCut(row[index] ?? '')))))))));
}

export function converterContents(app) {
  const { converter } = app.state;
  const fields = createFields(app, app.converting);
  const questions = () => [layoutQuestions(fields), timeQuestions(fields), clockQuestions(fields), energyQuestions(fields)];
  const name = el('strong', null, middleCut(converter.name));
  if (converter.aurora) {
    return el('div', { class: 'page converter aurora' },
      screenTitle('Check your file to continue', [name, ' is an Aurora Energy file, so the questions are answered for you. Check the result, then continue.']), checkSection(fields),
      disclosure('convert-more', 'Change the answers', startOfFile(fields), el('div', { class: 'questions' }, questions())));
  }
  const doubt = fileDoubtText(converter.doubt);
  return el('div', { class: 'page converter' },
    screenTitle('Convert your file to continue', ['The simulator reads NEM12, the standard format for Australian meter data. ', name, ' is something else, so it will be converted here in your browser.']),
    doubt && el('p', { class: 'note' }, doubt), startOfFile(fields), el('div', { class: 'convert-columns' }, el('div', { class: 'questions' }, questions()), checkSection(fields)));
}

// The clock follows from the zone in some places.
export function placeChanged({ converter, meter }) {
  const { table: rows, answers, aurora } = converter;
  changeZone(rows, answers, meter.zone);
  // The clock of an Aurora file is known, unless the home is said to be somewhere else.
  if (aurora && answers.clock === null && isAuroraMapping(rows, mappingOf(rows, { ...answers, clock: 'local' }, meter.zone))) answers.clock = 'local';
}
