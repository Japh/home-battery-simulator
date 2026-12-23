// What only the person can answer about a file, and what was worked out without them. The answers and their problems are
// in convert-entry.js. A question that was asked once stays, so that nothing jumps away when it is answered.

import { commaQuestion, dateQuestion, hasOwnClock, headerRowOf, midnightSample, typesOf, usesPlace } from './convert-entry.js';
import { list, middleCut } from './format.js';
import { offsetText, placeName } from './places.js';

// The parts of a question by the ids of their fields, in the order they are asked.
const PARTS = [
  ['header', /^convert-header$/], ['dates', /^convert-dates$/], ['when', /^convert-(date|time)$/], ['order', /^convert-order$/], ['marks', /^convert-marks$/],
  ['readings', /^convert-(first|last)$/], ['energy', /^convert-(kind|import|export|signed|positive|value|type|checked|role-\d+)$/],
  ['comma', /^convert-comma$/], ['unit', /^convert-unit$/], ['clock', /^convert-(clock|offset)$/], ['quality', /^convert-quality$/]
];

// The problems from the top of the page to the bottom.
export function inPageOrder(problems) {
  const place = ({ id }) => PARTS.findIndex(([, ids]) => ids.test(id));
  return [...problems].sort((a, b) => place(a) - place(b));
}

// Adds the problems to the ids of everything that was ever open. Where the home is can only be guessed from the browser, so
// that is always asked if it matters, except in a file that is known to come from one place. Where it only matters for the
// check, as the times name their own clock, it is asked if the check raises a doubt: `isDoubtful`.
export function keepOpen({ table, answers, aurora, opened }, problems, isDoubtful = false) {
  for (const { id } of problems) opened.add(id);
  if ((!aurora && usesPlace(table, answers)) || isDoubtful) opened.add('convert-clock');
}

// Some have nothing to answer any more once another answer changes.
const STILL_THERE = {
  when: (table, { layout, dateColumn }, opened) => layout !== 'wide' || dateColumn === null || opened.has('convert-date'),
  order: (table, answers) => dateQuestion(table, answers).options !== null,
  readings: (table, { layout }) => layout === 'wide',
  comma: (table, answers) => commaQuestion(table, answers).options !== null
};

// The questions to show, as names from PARTS.
export function questionsOf({ table, answers, opened }, { aurora }) {
  const isOpen = ([, ids]) => [...opened].some((id) => ids.test(id));
  return PARTS.filter(isOpen).map(([name]) => name).filter((name) => (STILL_THERE[name]?.(table, answers, opened) ?? true) && (name !== 'dates' || aurora));
}

const ORDERS = { dmy: 'day/month/year', mdy: 'month/day/year', ymd: 'year/month/day' };
const ROLES = { import: 'bought', export: 'sent', separate: 'a separate circuit', ignore: 'not used' };
const UNITS = { kWh: 'energy in kWh', Wh: 'energy in Wh', kW: 'average power in kW' };

// Two days that 0:00 as an end time could belong to, or null. `midnight` is how the conversion read it.
export const midnightQuestion = ({ table, answers, midnight }) => (answers.timeMarks === 'end' && midnight ? midnightSample(table, answers) : null);

// What was worked out and is not in the choosers or the questions, as short phrases.
export function workedOut({ table, answers, midnight }, asked, meter) {
  const { layout, kind } = answers;
  const wide = layout === 'wide';
  const isAsked = (name) => asked.includes(name);
  const header = headerRowOf(table, answers);
  const types = kind === 'typed' && !isAsked('energy') ? typesOf(table, answers) : [];
  const { dateOrder } = dateQuestion(table, answers);
  const { decimal } = commaQuestion(table, answers);
  return [
    wide ? 'one day in each row' : 'one reading in each row',
    !isAsked('header') && (header === null ? 'no row of names' : header !== -1 && `names in row ${table.lines[header]}`),
    !isAsked('order') && dateOrder && `dates as ${ORDERS[dateOrder]}`,
    wide && !isAsked('marks') && answers.timeMarks && `each time is the ${answers.timeMarks} of its reading`,
    !wide && kind !== 'typed' && !isAsked('unit') && answers.unit && UNITS[answers.unit],
    wide && !isAsked('energy') && kind === 'all' && 'every reading is power bought',
    !isAsked('energy') && kind === 'signed' && answers.positive && `minus signs for power ${answers.positive === 'import' ? 'sent' : 'bought'}`,
    types.length > 0 && (types.length > 4 ? `what ${types.length} names mean` : list(types.map((type) => `${type ? `“${middleCut(type, 24)}”` : 'an empty cell'} is ${ROLES[answers.roles.get(type)]}`))),
    !isAsked('clock') && (hasOwnClock(table, answers) ? 'times that name their own clock' : { local: 'times that follow the clock on the wall', standard: 'times on standard time', fixed: `times on ${offsetText(answers.offsetMinutes ?? 0)}` }[answers.clock]),
    !isAsked('clock') && `home in ${/ Territory$/.test(placeName(meter)) ? 'the ' : ''}${placeName(meter)}`,
    midnightQuestion({ table, answers, midnight }) && `0:00 as the end of ${(answers.midnight ?? midnight) === 'starting' ? 'the day before' : 'that day'}`,
    decimal === ',' && 'commas as decimal points'
  ].filter(Boolean);
}
