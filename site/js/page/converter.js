// The converter: what each column of a file that is not NEM12 holds, what only the person can answer, and a check of the
// result. `app` is described in main.js. app.state.converter is { id, name, table, aurora, answers, doubt, dates, midnight,
// asked, touched, opened, kept, all, trial, view, result, downloaded }, where result is { key, value } or { key, error } for the
// mapping with that key, `opened` has the ids of all that was ever a question, `kept` the columns to keep in the preview,
// and `all` says whether all are shown.

import { previewColumns, readingUses, setUse, tryOut, useOf, usesFor, valueUse } from './convert-columns.js';
import {
  ASK_QUALITY, changeZone, checkAnswers, clockOptions, columnsOf, commaQuestion, dateQuestion, energyCheck, energyKey, fieldOfError,
  firstRows, hasOwnClock, isAuroraMapping, isChecked, mappingKey, mappingOf, numberColumns, timeHint, typesOf, usesPlace, wideText
} from './convert-entry.js';
import { previewCard } from './convert-preview.js';
import { inPageOrder, keepOpen, midnightQuestion, questionsOf, workedOut } from './convert-questions.js';
import { describeClockFit, describeSentHours } from './conversion.js';
import { DAY } from '../time.js';
import { el } from './dom.js';
import { capitalise, date, list, middleCut, numberWord } from './format.js';
import { button, disclosure, radioField, section, selectField, textField, tickField } from './forms.js';
import { ROLE_NAMES } from './meter-entry.js';
import { OFFSETS, offsetText } from './places.js';
import { fixBox, screenTitle } from './step-frame.js';
import { placeFields } from './step-meter.js';
import { converterErrorText, fileDoubtText } from './words.js';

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

function createFields(app, derived) {
  const { converter, meter } = app.state;
  const { answers, table: rows, opened } = converter;
  // An answer that is still open is only an error once the person has tried to go on.
  const problem = (id) => (derived.error || converter.asked || converter.touched.has(id) ? derived.problems.find((one) => one.id === id)?.text ?? null : null);
  const set = (changes) => app.convertEdit(() => Object.assign(answers, changes));
  const columns = columnsOf(rows, answers);
  const optionsOf = (some) => some.map(({ index, name }) => [index, middleCut(name)]);
  // A change of what columns are for, by the list with this id.
  const choose = (id, change) => app.convertEdit(() => tryOut(converter, id, change));
  // A list to choose the one column of an answer from. `use` is what it is for, as in convert-columns.js.
  const column = (id, label, answer, use) => selectField({
    id, label, value: answers[answer], choose: answers[answer] === null ? 'Choose' : null, error: problem(id), options: optionsOf(columns),
    change: (chosen) => choose(id, () => {
      if (answers[answer] !== null) setUse(answers, answers[answer], 'none');
      if (chosen !== null) setUse(answers, Number(chosen), use);
    })
  });
  // While the row of names is wrong nothing else is a problem, but a list without a choice is still needed.
  const isShown = (id, answer) => opened.has(id) || answers[answer] === null;
  return { choose, isShown, app, converter, answers, rows, derived, meter, problem, set, columns, optionsOf, column, opened, wide: answers.layout === 'wide' };
}

// ---- The questions, by their names in convert-questions.js: { title, contents }

const SAME = 'same';

function whenQuestion(fields) {
  const { choose, answers, column, isShown, opened, wide, problem, optionsOf, columns } = fields;
  const joined = !wide && answers.dateIn === 'one';
  const timeAt = joined ? SAME : answers.dateIn === 'two' ? answers.timeColumn : null;
  const changeTime = (chosen) => choose('convert-time', () => {
    if (chosen === SAME && answers.dateColumn !== null) setUse(answers, answers.dateColumn, 'joined-unclear');
    else if (chosen === SAME) Object.assign(answers, { dateIn: 'one', timeColumn: null });
    else if (chosen !== null) setUse(answers, Number(chosen), 'time-unclear');
  });
  return {
    title: wide ? 'Which column has the dates?' : 'Where are the dates and times?',
    contents: [
      isShown('convert-date', 'dateColumn') && column('convert-date', 'Date', 'dateColumn', joined ? 'joined-unclear' : 'date'),
      !wide && opened.has('convert-time') && selectField({
        id: 'convert-time', label: 'Time', value: timeAt, choose: timeAt === null ? 'Choose' : null, error: problem('convert-time'),
        options: [[SAME, 'In the same column as the date'], ...optionsOf(columns.filter(({ index }) => index !== answers.dateColumn))], change: changeTime
      })
    ]
  };
}

function orderQuestion({ answers, rows, set, problem }) {
  const { sample, options } = dateQuestion(rows, answers);
  const title = `What date is ${sample}?`;
  return {
    title, contents: radioField({
      id: 'convert-order', legend: title, value: answers.dateOrder, error: problem('convert-order'),
      options: options.map(({ order, name }) => [order, name]), change: (dateOrder) => set({ dateOrder })
    })
  };
}

function marksQuestion({ answers, rows, set, problem }) {
  const title = 'What does each time mark?';
  return {
    title, contents: radioField({
      id: 'convert-marks', legend: title, hint: timeHint(rows, answers), value: answers.timeMarks, error: problem('convert-marks'),
      options: [['start', 'The start of its reading'], ['end', 'The end of its reading']], change: (timeMarks) => set({ timeMarks })
    })
  };
}

function readingsQuestion({ choose, answers, rows, columns, optionsOf, problem }) {
  const one = (id, label, field) => selectField({
    id, label, value: answers[field], choose: answers[field] === null ? 'Choose' : null, error: problem(id), options: optionsOf(columns),
    change: (value) => choose(id, () => { answers[field] = value === null ? null : Number(value); })
  });
  return {
    title: 'Which columns have the readings?',
    contents: [el('div', { class: 'pair' }, one('convert-first', 'First reading', 'firstColumn'), one('convert-last', 'Last reading', 'lastColumn')),
      wideText(rows, answers) && el('p', { class: 'small' }, wideText(rows, answers))]
  };
}

const FLOWS = { import: ROLE_NAMES.get('import'), export: ROLE_NAMES.get('export') };
const NONE = 'none';

// One list can hold one column, so several are only named here. The choosers above are for those.
function flowField(fields, flow) {
  const { choose, answers, rows, columns, optionsOf, opened, problem } = fields;
  const id = `convert-${flow}`;
  const chosen = answers[flow];
  if (opened.has(id) && chosen.length < 2) {
    const value = chosen[0] ?? (flow === 'export' && answers.noExport ? NONE : null);
    return selectField({
      id, label: FLOWS[flow], value, choose: value === null ? 'Choose' : null, error: problem(id),
      hint: flow === 'import' ? 'If your file splits this, such as peak and off-peak, choose each column in the table instead. Do not include a total.' : null,
      options: [...(flow === 'export' ? [[NONE, 'There is no such column']] : []), ...optionsOf(numberColumns(rows, answers))],
      change: (one) => choose(id, () => {
        if (answers[flow].length > 0) setUse(answers, answers[flow][0], 'none');
        if (flow === 'export') answers.noExport = one === NONE;
        if (one !== null && one !== NONE) setUse(answers, Number(one), flow);
      })
    });
  }
  const names = chosen.map((index) => `“${middleCut(columns[index]?.name ?? `Column ${index + 1}`)}”`);
  const error = problem(id);
  return el('div', { class: `field${error ? ' wrong' : ''}`, id, tabindex: '-1' },
    el('p', null, el('strong', null, FLOWS[flow]), ': ', names.length > 0 ? list(names) : answers.noExport ? 'no such column' : 'not chosen yet'),
    error && el('p', { class: 'error' }, el('span', null, error)));
}

const KINDS = [['all', 'Every reading is power bought'], ['signed', 'One row for each day, with minus signs'], ['typed', 'Separate rows, with a column saying which is which']];
const rolesOffered = ['import', 'export', 'separate', 'ignore'].map((role) => [role, ROLE_NAMES.get(role)]);

function typeFields({ choose, answers, rows, problem, column, isShown, wide }) {
  const types = typesOf(rows, answers).slice(0, 20);
  return [
    !wide && isShown('convert-value', 'valueColumn') && column('convert-value', 'Column with the readings', 'valueColumn', valueUse(answers)),
    (wide || types.length === 0 || isShown('convert-type', 'typeColumn')) && column('convert-type', 'Column that says which is which', 'typeColumn', 'type'),
    types.map((type, index) => {
      const role = answers.roles.get(type) ?? null;
      return selectField({
        id: `convert-role-${index}`, label: `${type ? `“${middleCut(type)}”` : 'An empty cell'} means`, value: role, choose: role ? null : 'Choose',
        options: rolesOffered, error: problem(`convert-role-${index}`), change: (value) => choose(`convert-role-${index}`, () => answers.roles.set(type, value))
      });
    })
  ];
}

function energyQuestion(fields) {
  const { app, choose, answers, rows, set, problem, column, isShown, wide } = fields;
  const { kind } = answers;
  const check = energyCheck(rows, answers);
  return {
    title: 'What was measured?',
    contents: [
      wide && radioField({ id: 'convert-kind', legend: 'Power bought and sent are in', value: kind, error: problem('convert-kind'), options: KINDS, change: (value) => choose('convert-kind', () => { answers.kind = value; }) }),
      kind === 'columns' && !wide && [flowField(fields, 'import'), flowField(fields, 'export')],
      kind === 'signed' && [
        !wide && isShown('convert-signed', 'signedColumn') && column('convert-signed', 'Column with the readings', 'signedColumn', 'signed'),
        radioField({
          id: 'convert-positive', legend: 'A minus sign means', value: answers.positive === null ? null : answers.positive === 'import' ? 'export' : 'import', error: problem('convert-positive'),
          options: [['export', FLOWS.export], ['import', FLOWS.import]], change: (minus) => set({ positive: minus === 'export' ? 'import' : 'export' })
        })
      ],
      kind === 'typed' && typeFields(fields),
      check.confirm && el('div', { class: 'note stack', id: 'convert-confirm' }, el('p', null, check.text), tickField({
        id: 'convert-checked', label: check.confirm, checked: isChecked(rows, answers), error: problem('convert-checked'),
        change: (on) => app.convertEdit(() => { answers.checked = on ? energyKey(rows, answers) : null; })
      }))
    ]
  };
}

function commaField({ answers, rows, set, problem }) {
  const { sample, options } = commaQuestion(rows, answers);
  const title = `What does the comma in ${sample} mean?`;
  return { title, contents: radioField({ id: 'convert-comma', legend: title, value: answers.comma, error: problem('convert-comma'), options, change: (comma) => set({ comma }) }) };
}

const unitQuestion = ({ answers, set, problem }) => ({
  title: 'Which unit are the readings in?',
  contents: selectField({
    id: 'convert-unit', label: 'Unit', value: answers.unit, choose: answers.unit === null ? 'Choose' : null, options: ['kWh', 'Wh', 'kW'].map((unit) => [unit, unit]), error: problem('convert-unit'),
    hint: answers.unit === 'kW' ? 'Average power, turned into energy using the length of each reading.' : null, change: (unit) => set({ unit })
  })
});

function clockQuestion(fields) {
  const { app, answers, rows, derived, meter, set, problem } = fields;
  const own = hasOwnClock(rows, answers);
  const fit = derived.value && !own ? describeClockFit({ ...derived.value, clock: answers.clock }, meter.zone) : null;
  const title = 'Which clock do the times use?';
  return {
    title: own ? 'Is this where the home is?' : title,
    contents: [placeFields(app, 'convert'),
      own ? el('p', null, 'The times in this file name their own clock, so only the place is needed. It sets the hours in the picture.') : [
        radioField({
          id: 'convert-clock', legend: title, value: answers.clock, error: problem('convert-clock'),
          options: clockOptions(meter.zone, new Date().getFullYear()), change: (clock) => set({ clock })
        }),
        answers.clock === 'fixed' && selectField({
          id: 'convert-offset', label: 'Hours ahead of UTC', value: answers.offsetMinutes, choose: answers.offsetMinutes === null ? 'Choose' : null,
          error: problem('convert-offset'), options: OFFSETS.map((offset) => [offset, offsetText(offset)]), change: (value) => set({ offsetMinutes: value === null ? null : Number(value) })
        }),
        fit && el('p', { class: fit.isOdd ? 'note' : 'small', id: 'convert-fit' }, fit.text)
      ]]
  };
}

function qualityQuestion({ choose, answers, columns, optionsOf, problem }) {
  const { qualityColumn: quality } = answers;
  return {
    title: 'Does a column say which readings were estimated?',
    contents: selectField({
      id: 'convert-quality', label: 'Column', value: quality === ASK_QUALITY ? null : quality ?? NONE, choose: quality === ASK_QUALITY ? 'Choose' : null,
      error: problem('convert-quality'), options: [[NONE, 'There is no such column'], ...optionsOf(columns)],
      change: (value) => choose('convert-quality', () => {
        if (value === null || value === NONE) answers.qualityColumn = value === null ? ASK_QUALITY : null;
        else setUse(answers, Number(value), 'quality');
      })
    })
  };
}

function datesQuestion({ app, converter, problem }) {
  const { datesSample, dates } = converter;
  const title = 'Which day is this reading from?';
  return {
    title,
    contents: radioField({
      id: 'convert-dates', legend: title, value: dates, error: problem('convert-dates'),
      hint: `Line ${datesSample.line} of the file has the date ${date(datesSample.written * DAY)} and the time ${datesSample.time}. Some Aurora files put early-morning readings on the day before.`,
      options: [['written', date(datesSample.written * DAY)], ['utc', date(datesSample.moved * DAY)]], change: (value) => app.convertEdit(() => { converter.dates = value; })
    })
  };
}

const headerQuestion = ({ app, converter, answers, set, problem }) => ({
  title: 'Which row has the column names?',
  contents: textField({
    id: 'convert-header', label: 'Row with the column names', hint: 'Enter 0 if there is none.', value: answers.headerLine, error: problem('convert-header'), most: 7,
    input: (headerLine) => set({ headerLine }),
    // Not `change`: a wrong number moves the field among the questions, and the browser does not see that the new one was typed in.
    blur: () => app.whenReleased(() => { converter.touched.add('convert-header'); app.render(); })
  })
});

const QUESTIONS = {
  header: headerQuestion, dates: datesQuestion, when: whenQuestion, order: orderQuestion, marks: marksQuestion, readings: readingsQuestion, energy: energyQuestion,
  comma: commaField, unit: unitQuestion, clock: clockQuestion, quality: qualityQuestion
};

const things = (count) => (count === 1 ? 'One thing' : `${capitalise(numberWord(count))} things`);

function questions(fields, asked) {
  const { converter, derived } = fields;
  const part = (name, i) => {
    const { title, contents } = QUESTIONS[name](fields);
    return el('section', { id: `convert-ask-${name}`, class: 'asked', 'aria-labelledby': `convert-ask-${name}-title` },
      el('h3', { id: `convert-ask-${name}-title` }, asked.length > 1 ? `${i + 1}. ${title}` : title), contents);
  };
  // A problem of the whole file belongs to no question.
  const isStuck = derived.problems.length > 0;
  return section('convert-questions', asked.length > 0 ? `${things(asked.length)} only you can answer` : isStuck ? 'There is nothing to answer here' : 'Everything was worked out from your file', {},
    asked.length === 0 && el('p', null, isStuck ? 'But the file cannot be converted yet. The reason is with the preview.' : 'Check the result, then use this data.'),
    !derived.aurora && converter.aurora && converter.datesMatter && el('p', { class: 'note', id: 'convert-dates-off' },
      'Early-morning dates are now used as they are written. They can only be corrected with Tasmanian time and the columns this file came with.'),
    asked.map(part));
}

// ---- What each column holds

function chooser({ choose, converter, answers, columns }, { index, name }) {
  const current = useOf(answers, index);
  const isShared = columns.some((one) => one.index !== index && one.name === name);
  const id = `convert-column-${index}`;
  return el('select', {
    id, value: current, 'aria-label': `What “${name}” holds${isShared ? `, column ${index + 1}` : ''}`,
    change: ({ target: { value } }) => {
      converter.kept.add(index);
      choose(id, () => setUse(answers, index, value));
    }
  }, usesFor(answers, current).map(([group, uses]) => {
    const options = uses.map(([use, text]) => el('option', { value: use }, text));
    return group ? el('optgroup', { label: group }, options) : options;
  }));
}

const dayChooser = ({ answers, set }, { name }) => el('select', {
  id: 'convert-column-day', value: answers.unit ?? '', 'aria-label': `What the columns “${name}” hold`, change: ({ target: { value } }) => set({ unit: value || null })
}, readingUses(answers.unit).map(([unit, text]) => el('option', { value: unit }, text)));

function columnTable(fields) {
  const { app, converter, answers, rows, columns } = fields;
  const { shown, hidden, most, canHide } = previewColumns(columns, answers, converter);
  const isDay = ({ first }) => first !== undefined;
  const cellOf = (row, item) => (isDay(item) ? `${row.slice(item.first, item.first + 3).join(' · ')} …` : middleCut(row[item.index] ?? ''));
  const names = hidden.slice(0, 6).map(({ name }) => `“${middleCut(name, 24)}”`);
  return [
    el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'The start of your file' }, el('table', { class: 'columns' },
      el('thead', null, el('tr', null, shown.map((item) => el('th', { scope: 'col' }, el('span', null, middleCut(item.name)), isDay(item) ? dayChooser(fields, item) : chooser(fields, item))))),
      el('tbody', null, firstRows(rows, answers).map((row) => el('tr', null, shown.map((item) => el('td', null, cellOf(row, item)))))))),
    (hidden.length > 0 || (converter.all && canHide)) && el('div', { class: 'unused', id: 'convert-hidden' },
      hidden.length > 0 && el('p', null, `Not used: ${list(hidden.length > names.length ? [...names, `${hidden.length - names.length} more`] : names)}.`),
      canHide && button(converter.all ? 'Show only the columns in use' : `Show ${most < shown.length + hidden.length ? `${most} of ${shown.length + hidden.length}` : `all ${most}`} columns`, () => {
        converter.all = !converter.all;
        app.render();
        app.focus(converter.all ? `convert-column-${hidden[0].index}` : 'convert-all');
      }, { kind: 'link', id: 'convert-all' }))
  ];
}

function changeLayout(answers, layout) {
  const { kind } = answers;
  Object.assign(answers, { layout, kind: layout === 'wide' && kind === 'columns' ? null : layout === 'long' && kind !== 'signed' && kind !== 'typed' ? 'columns' : kind });
}

const layoutField = ({ choose, answers }) => radioField({
  id: 'convert-layout', legend: 'Each row of the file holds', value: answers.layout, options: [['long', 'One reading'], ['wide', 'One day of readings']],
  change: (layout) => choose('convert-layout', () => changeLayout(answers, layout))
});

function midnightField({ converter, answers, set }) {
  const midnight = midnightQuestion(converter);
  return midnight && selectField({
    id: 'convert-midnight', label: `0:00 on ${midnight.day} means`, value: answers.midnight ?? converter.midnight,
    options: [['starting', `the end of ${midnight.before}`], ['ending', `the end of ${midnight.day}`]], change: (value) => set({ midnight: value })
  });
}

// Everything that no chooser has and that is not among the questions stays here, to be changed.
function columnsCard(fields, asked) {
  const { converter, answers, meter, wide } = fields;
  const inside = [['readings', wide], ['marks', wide], ['energy', wide || answers.kind !== 'columns'], ['unit', true], ['clock', true]]
    .filter(([name, isThere]) => isThere && !asked.includes(name)).map(([name]) => name);
  return section('convert-columns', 'What each column holds', { kind: 'card' },
    el('p', null, 'Worked out from your file. Change any that are wrong.'),
    columnTable(fields),
    disclosure('convert-more', `Also worked out: ${workedOut(converter, asked, meter).join(', ')}`,
      el('div', { class: 'fields' }, layoutField(fields), !asked.includes('header') && headerQuestion(fields).contents, midnightField(fields)),
      inside.map((name) => el('div', { id: `convert-set-${name}`, class: 'stack' }, QUESTIONS[name](fields).contents))));
}

const fixTitle = (count) => (count === 0 ? 'Nothing left to fix' : `${things(count)} to fix before you can use this data`);

export function converterContents(app) {
  const { state: { converter }, converting } = app;
  const derived = { ...converting, problems: inPageOrder(converting.problems) };
  const { aurora, answers } = converter;
  const isDoubtful = !usesPlace(converter.table, answers) && derived.value?.perDay.export > 0 && describeSentHours(derived.value.usualDay.export, answers.kind).fit !== 'solar';
  keepOpen(converter, derived.problems, isDoubtful);
  const fields = createFields(app, derived);
  // Columns of numbers that were not recognised may well be power, so they are not put away with the others.
  if (converter.kept.size === 0) numberColumns(converter.table, answers).slice(0, 8).forEach(({ index }) => converter.kept.add(index));
  for (const { index } of fields.columns) if (useOf(answers, index) !== 'none') converter.kept.add(index);
  const asked = questionsOf(converter, derived);
  const name = el('strong', null, middleCut(converter.name));
  const doubt = fileDoubtText(converter.doubt);
  const top = converter.asked ? fixBox(app, { title: fixTitle(derived.problems.length), problems: derived.problems })
    : aurora ? screenTitle('Check your file to continue', [name, ' is an Aurora Energy file, so its columns are known. Check the result, then continue.'])
      : screenTitle('Convert your file to continue', ['The simulator reads NEM12, the standard format for Australian meter data. ', name, ' is something else, so it will be converted here in your browser.']);
  const columns = columnsCard(fields, asked);
  return el('div', { class: 'page converter' }, top,
    doubt && el('p', { class: 'note', id: 'convert-doubt' }, doubt),
    !aurora && columns,
    el('div', { class: 'convert-parts', id: 'convert-parts' }, questions(fields, asked), previewCard(app, derived)),
    aurora && disclosure('convert-change', 'Change the answers', columns));
}

// The clock follows from the zone in some places.
export function placeChanged({ converter, meter }) {
  const { table: rows, answers, aurora } = converter;
  changeZone(rows, answers, meter.zone);
  // The clock of an Aurora file is known, unless the home is said to be somewhere else.
  if (aurora && answers.clock === null && isAuroraMapping(rows, mappingOf(rows, { ...answers, clock: 'local' }, meter.zone))) answers.clock = 'local';
}
