// Wording for every code the calculations and the file readers can produce. The codes and their details are
// listed in codes.js. Names and values from the person's file may be in the results, so show them as text only.

import { groupDigits, list, MONTHS, percent, plural } from './format.js';

const NEW_COPY = 'Ask your retailer or network company for a new copy.';
export const SET_ONE_ASIDE = 'If they are the same meter, set one of them to “Do not use”.';
const quoted = (text) => `“${text}”`;
const firstLine = ({ line, count }) => (count > 1 ? `The first is on line ${groupDigits(line)}.` : `It is on line ${groupDigits(line)}.`);
const isAre = (count) => (count === 1 ? 'is' : 'are');
const monthNames = (months) => list(months.map((month) => MONTHS[month - 1]));

// Looks up wording without being fooled by codes such as "constructor".
function wordsFor(table, code, details, otherwise) {
  return Object.hasOwn(table, code) ? table[code](details) : otherwise;
}

// Problems that stop a file being used, as { title, text }.
const DATA_ERRORS = {
  'bad-line': ({ reason, value, line, count }) => {
    if (reason === 'negative-value') {
      return { title: 'This file has negative readings where there should be none.', text: `The first is on line ${groupDigits(line)}. ${NEW_COPY}` };
    }
    const cause = wordsFor(DATA_REASONS, reason, { value: quoted(value) }, 'It cannot be read.');
    return {
      title: 'Part of this file is damaged.',
      text: `The first problem is on line ${groupDigits(line)}. ${cause} ${count === 1 ? 'One line is' : `${groupDigits(count)} lines are`} affected. ${NEW_COPY}`
    };
  },
  'clock-conflict': ({ line }) => ({
    title: 'This file mixes two clocks.', text: `From line ${groupDigits(line)} its times are on a different clock. If you joined two files, choose just one of them.`
  }),
  nem13: () => ({ title: 'This file has meter totals, not interval readings.', text: 'It is a NEM13 file. Ask for interval data in NEM12 format.' }),
  'no-readings': () => ({ title: 'This file has no readings in it.', text: NEW_COPY }),
  'too-many-channels': ({ limit }) => ({
    title: `This file has more than ${groupDigits(limit)} channels.`, text: 'It seems to cover many homes. Choose a file for one home.'
  }),
  'too-long': () => ({ title: 'This file covers more than 20 years.', text: 'Choose a shorter period.' }),
  'nmi-needed': () => ({ title: 'This file has more than one meter.', text: 'Choose your meter.' }),
  'no-import': () => ({ title: 'This file has no power use in kWh.', text: 'Ask your retailer or network company for interval data in kWh.' }),
  'export-unknown': () => ({ title: 'This file does not show power sent to the grid.', text: 'Say whether this home sends solar to the grid.' }),
  'export-missing': () => ({ title: 'Your file does not show the solar power you send to the grid.', text: 'Without it, your savings cannot be worked out.' }),
  'net-with-others': () => ({
    title: 'One channel has both directions, and others have one each.',
    text: 'They cannot be used together. Set the channel with both to “Do not use”, or set the others to “Do not use”.'
  }),
  'role-not-allowed': () => ({ title: 'A channel cannot be used that way.', text: 'Choose something else for what it measures.' }),
  'empty-period': () => ({
    title: 'Power bought and power sent do not cover the same dates.', text: 'Check what each channel measures, or ask for a file with both for the same 12 months.'
  }),
  'no-complete-readings': ({ issues = [] }) => (issues.some(({ code }) => code === 'identical-meters') ? {
    title: 'Two meters have exactly the same readings.', text: `They may be one meter listed twice, so those days are not used, and nothing else is complete. ${SET_ONE_ASIDE}`
  } : {
    title: 'No reading has everything it needs.', text: 'Wherever one channel has a value, another has none. Check what each channel measures, or ask for a new copy.'
  })
};

// Why a line of a NEM12 file cannot be read. `value` is already in quotation marks.
const DATA_REASONS = {
  'unknown-record': () => 'It does not start with a known record number.',
  'clock-marker': ({ value }) => `The clock written there, ${value}, cannot be read.`,
  nmi: () => 'The meter number is missing.',
  suffix: () => 'The channel name is missing.',
  'interval-length': ({ value }) => `The reading length, ${value}, should be 5, 15, 30 or 60 minutes.`,
  'no-200': () => 'Nothing says which channel these readings belong to.',
  date: ({ value }) => `The date, ${value}, cannot be read.`,
  'too-few-values': () => 'The day has too few readings.',
  'too-many-values': () => 'The day has too many readings.',
  value: ({ value }) => `${value} is not a number.`,
  'negative-value': ({ value }) => `${value} is negative.`,
  'too-large': ({ value }) => `${value} is far too much for one reading.`,
  'no-300': () => 'It says how good some readings are, but there are no readings before it.',
  'interval-range': () => 'It says how good some readings are, but not which ones.'
};

// Things to know about a file that can be used.
const DATA_ISSUES = {
  'unknown-record': (issue) => `${plural(issue.count, 'line')} could not be recognised and ${isAre(issue.count)} not used. ${firstLine(issue)}`,
  'unit-not-used': ({ value }) => `Readings in ${value ? quoted(value) : 'an unnamed unit'} are not used, because they are not energy.`,
  'quality-unrecognised': (issue) => `${plural(issue.count, 'quality code')} could not be recognised. So the file does not show whether those readings are estimates. ${firstLine(issue)}`,
  'quality-overlap': (issue) => `${plural(issue.count, 'line')} about reading quality ${issue.count === 1 ? 'overlaps' : 'overlap'} another. The later one is used. ${firstLine(issue)}`,
  'channel-empty': ({ suffix }) => `Channel ${suffix} has a heading but no readings under it, so it is left out.`,
  'channel-unknown': ({ suffix }) => `Channel ${suffix} has no known readings, so any power it measured is left out.`,
  'duplicate-day': ({ count }) => `${plural(count, 'day')} ${count === 1 ? 'appears' : 'appear'} twice with different values. The latest version is used.`,
  'meters-added': ({ count }) => `Two meters have readings on the same ${count === 1 ? 'day' : `${groupDigits(count)} days`}. They are added together.`,
  'identical-meters': ({ count }) => `Two meters have exactly the same readings on ${plural(count, 'day')}, so they may be one meter listed twice. Those days are not used.`
};

// Problems that stop a file being opened or converted. A string, or { title, text } for a file that is refused.
const CONVERTER_ERRORS = {
  spreadsheet: () => ({
    title: 'This is a spreadsheet, not a CSV file.', text: 'Open it, choose “Save as” or “Export”, pick CSV, then choose that file.', isSpreadsheet: true
  }),
  'not-text': () => ({
    title: 'This file cannot be read here.', text: 'Choose a CSV or NEM12 file. If it is a zip file, open it and choose the file inside.'
  }),
  'empty-file': () => ({ title: 'This file is empty.', text: NEW_COPY }),
  'open-quote': ({ line }) => ({
    title: 'Part of this file is damaged.', text: `A quotation mark on line ${groupDigits(line)} is never closed. ${NEW_COPY}`
  }),
  'mapping-incomplete': ({ field }) => `Answer the question about the ${wordsFor(MAPPING_FIELDS, field, {}, 'columns')}.`,
  'bad-heading': ({ value, column }) => (value ? `The heading ${quoted(value)} of column ${column} is not a time. Check the first and last reading.`
    : `Column ${column} has no heading. Check the first and last reading.`),
  'types-unassigned': ({ types }) => `Say what ${list(types.slice(0, 5).map((type) => (type ? quoted(type) : 'an empty cell')))} ${types.length === 1 ? 'means' : 'mean'}.`,
  'bad-row': (details) => wordsFor(CONVERTER_REASONS, details.reason, details, `${plural(details.count, 'row')} could not be read. ${firstLine(details)}`),
  'no-rows': () => 'No readings were found in the columns you chose.',
  'no-times': () => ({
    title: 'This file has one total for each day.', text: 'A battery changes when you use power, so readings are needed at least every hour. Ask for interval data.'
  }),
  'too-many-types': ({ count, limit }) => `The column that says which is which has ${groupDigits(count)} different values in use. The most is ${groupDigits(limit)}. Choose another column.`,
  'interval-length': ({ minutes }) => (minutes === null ? 'Readings are not evenly spaced, so their length cannot be worked out.'
    : `Readings are ${plural(minutes, 'minute')} apart. They need to be 5, 15, 30 or 60 minutes.`),
  'type-lengths': ({ type, minutes, others, line }) =>
    `Readings for ${quoted(type)} are ${minutes} minutes apart, but others are ${others} minutes apart. They cannot be added together. See line ${groupDigits(line)}.`,
  'duplicate-differs': ({ count, line, otherLine }) => (count === 1
    ? `One time appears twice with different values, on lines ${groupDigits(line)} and ${groupDigits(otherLine)}.`
    : `${groupDigits(count)} times appear twice with different values. The first is on lines ${groupDigits(line)} and ${groupDigits(otherLine)}.`),
  misaligned: ({ minutes }) => `These readings do not start on a whole ${minutes === 60 ? 'hour' : `${minutes} minutes`} in the clock you chose. Check the clock.`,
  'too-long': () => 'This file covers more than 20 years. Choose a shorter period, or check the order of the day and month.'
};

const MAPPING_FIELDS = {
  energy: () => 'power bought and sent', wide: () => 'first and last reading', dateColumn: () => 'date column', clock: () => 'clock'
};

// What to say at the top about a file that may not be meter data at all.
const FILE_DOUBTS = {
  'no-dates': () => 'This does not look like meter data, because no column has dates. If it is, choose the columns below.',
  'no-numbers': () => 'This does not look like meter data, because no column has numbers for the readings. If it is, choose the columns below.',
  'no-times': () => 'No times were found in this file. A battery changes when you use power, so readings are needed at least every hour. If the file has times, choose their column below.'
};

const CONVERTER_REASONS = {
  date: (d) => `${plural(d.count, 'date or time', 'dates or times')} could not be read. The first is ${quoted(d.value)} on line ${groupDigits(d.line)}.`,
  time: (d) => `${plural(d.count, 'date or time', 'dates or times')} could not be read. The first is ${quoted(d.value)} on line ${groupDigits(d.line)}.`,
  value: (d) => `${plural(d.count, 'reading')} ${d.count === 1 ? 'is not a number' : 'are not numbers'}. The first is ${quoted(d.value)} on line ${groupDigits(d.line)}.`,
  'negative-value': (d) => `A column of power bought or sent has negative values. The first is on line ${groupDigits(d.line)}. If it holds both, choose the option “with minus signs”. If not, check the column.`,
  'too-large': (d) => `${plural(d.count, 'reading')} ${isAre(d.count)} far too large for a home. The first is on line ${groupDigits(d.line)}. Check the column and the unit.`
};

const CONVERTER_ISSUES = {
  'extra-cells': ({ count, line }) => `${plural(count, 'row')} ${count === 1 ? 'has' : 'have'} more values than there are columns. The first is line ${groupDigits(line)}. A comma inside a number can cause this, which would make the figures wrong. Check the file.`,
  'quality-unrecognised': (issue) => `${plural(issue.count, 'reading')} ${isAre(issue.count)} marked ${quoted(issue.value)} or something else that is not recognised. So the file does not show whether ${issue.count === 1 ? 'it is an estimate' : 'they are estimates'}.`,
  duplicate: ({ count }) => `${plural(count, 'row')} ${count === 1 ? 'appears' : 'appear'} twice with the same values. One of each is used.`,
  'repeated-hour': ({ count }) => `Clocks go back once a year, and ${plural(count, 'reading')} could belong to either hour. ${count === 1 ? 'It is' : 'They are'} treated as missing.`,
  'skipped-hour': ({ count }) => `Clocks go forward once a year. ${plural(count, 'reading')} for the hour that was skipped ${isAre(count)} ignored.`,
  'negative-export': ({ column }) => `Power sent is written with minus signs in column ${column}. The signs are left out.`,
  'length-changed': ({ count }) => `The time between readings changes. ${plural(count, 'reading')} could be of either length, and ${isAre(count)} treated as missing.`,
  'type-missing': ({ count }) => `${plural(count, 'reading')} ${count === 1 ? 'has' : 'have'} only part of the power, because one column or type is missing. ${count === 1 ? 'It is' : 'They are'} treated as missing.`,
  'partial-types': ({ types, count }) => `${list(types.slice(0, 5).map(typeName))} ${types.length === 1 ? 'has' : 'have'} no readings at ${plural(count, 'time')} when others do. Check that nothing is missing.`,
  'date-unclear': ({ count }) => `${plural(count, 'reading')} could be from either of two days when clocks go forward. ${count === 1 ? 'It is' : 'They are'} treated as missing.`,
  'implausible-energy': ({ flow, perDay }) => `Power ${flow === 'export' ? 'sent' : 'bought'}: that is ${groupDigits(perDay)} kWh a day, far more than most homes use. Check the columns and the unit.`
};

// Side by side columns are known by a flow and a number, such as "import 3".
function typeName(type) {
  const [, flow, column] = /^(import|export) (\d+)$/.exec(type) ?? [];
  if (flow) return `Column ${Number(column) + 1}`;
  return type ? quoted(type) : 'The empty type';
}

// Why each question from suggestMapping() is asked.
const QUESTIONS = {
  dateColumn: () => 'No column was recognised as the date.',
  timeColumn: () => 'No column was recognised as the time.',
  dateOrder: () => 'These dates can be read two ways.',
  timeMarks: () => 'The file does not say whether its times are the start or the end.',
  clock: () => 'The file does not say which clock it uses.',
  energy: () => 'Please check. The column names do not make this certain.',
  runningTotal: () => 'These columns look like running totals, which count up. The simulator needs the power used in each interval.',
  roles: () => 'Please check. The names in the file do not make this certain.',
  decimal: () => 'A comma in these numbers can mean two things.',
  unit: () => 'The file does not say which unit it uses.',
  quality: () => 'One column may say whether readings were estimated, but it is not certain.'
};

// Problems checkPlan() can find. The page checks every field itself first, so most are only a safety net.
const PLAN_PROBLEMS = {
  'plan-malformed': () => 'The plan could not be read. Enter it again.',
  'clock-invalid': () => 'Say whether these times move with daylight saving.',
  'rate-invalid': () => 'Enter a rate of 0 or more.',
  'periods-invalid': () => 'The rates could not be read. Enter them again.',
  'period-malformed': () => 'A rate could not be read. Enter it again.',
  'days-invalid': () => 'Choose at least one day.',
  'months-invalid': () => 'Choose at least one month.',
  'time-invalid': () => 'Enter a start and an end time.',
  'period-empty': () => 'The start and end are the same. For all day, use 12:00 am to 12:00 am.',
  'periods-overlap': () => 'Two rates cover the same time. Change one of the times.'
};

// Errors calculate() can throw. Also only a safety net.
const CALCULATION_ERRORS = {
  'plan-invalid': ({ problems = [] }) => wordsFor(PLAN_PROBLEMS, problems[0]?.code, {}, 'Check your electricity plan.'),
  'zone-invalid': () => 'Choose where the home is.',
  'number-invalid': () => 'Check the numbers in your quote.',
  'quotes-invalid': () => 'Check your battery quotes.',
  'quote-malformed': () => 'Check your battery quotes.',
  'no-readings': () => 'The file has no readings to use.'
};

const CALCULATION_ISSUES = {
  'thin-months': ({ months }) => `${monthNames(months)} ${months.length === 1 ? 'has' : 'have'} less than 7 days of data, so ${months.length === 1 ? 'its' : 'their'} figures are estimated from the months on either side. The real month could be quite different, especially in midwinter or midsummer.`,
  'rate-changes-inside-intervals': () => 'A rate starts or ends partway through a reading. That whole reading uses the rate at its start.'
};

// Why there is no answer. `period` is the text of the dates covered.
const CANNOT_SAY = {
  // 10.3% would look like the 10% that is allowed.
  'missing-data': ({ share, period }) => `${share < 0.105 ? 'Just over 10%' : percent(share)} of the readings from ${period} are missing. An answer needs at least 90% of them.`,
  'thin-months': ({ months }) => `${months.length > 3 ? `${groupDigits(months.length)} months of the year` : monthNames(months)} ${months.length === 1 ? 'has' : 'have'} less than 7 days of data. An answer needs every season.`,
  'export-missing': () => 'Your file does not show the solar power you send to the grid. Without it, your savings cannot be worked out.',
  // Never blocks an answer on its own.
  'estimated-data': ({ share }) => `${percent(share)} of readings are estimates, not actual meter readings.`
};

// Why an answer is doubtful.
const TREAT_WITH_CARE = {
  'missing-data': ({ share }) => `${percent(share)} of readings are missing.`,
  'thin-months': ({ months }) => `${monthNames(months)} ${months.length === 1 ? 'has' : 'have'} less than 7 days of data.`,
  'estimated-data': ({ share }) => `${percent(share)} of readings are estimates, not actual meter readings.`,
  'export-missing': () => 'Your file does not show the solar power you send to the grid.'
};

const UNEXPECTED = { title: 'Something went wrong reading this file.', text: 'It may be too large. Try a shorter period.' };

export const WORDS = {
  DATA_ERRORS, DATA_REASONS, DATA_ISSUES, CONVERTER_ERRORS, FILE_DOUBTS, CONVERTER_REASONS, CONVERTER_ISSUES, QUESTIONS,
  PLAN_PROBLEMS, CALCULATION_ERRORS, CALCULATION_ISSUES, CANNOT_SAY, TREAT_WITH_CARE
};

export const dataErrorText = ({ code, details }) => wordsFor(DATA_ERRORS, code, details, UNEXPECTED);

// Why a file was refused, as { title, text, isSpreadsheet }. `name` is the file's. Many kinds of file are zip files inside.
export function refusedText({ code, details = {} }, name) {
  if (code === 'spreadsheet' && !/\.(xls[xmb]?|ods|numbers)$/i.test(name)) return CONVERTER_ERRORS['not-text']();
  if (code === 'not-text' && /\.(xls[xmb]?|ods|numbers)$/i.test(name)) return CONVERTER_ERRORS.spreadsheet();
  if (Object.hasOwn(DATA_ERRORS, code)) return DATA_ERRORS[code](details);
  const words = wordsFor(CONVERTER_ERRORS, code, details, UNEXPECTED);
  return typeof words === 'string' ? { title: 'This file cannot be used.', text: words } : words;
}

export const severalFiles = () => ({
  title: 'Choose one file at a time.', text: 'If your readings are split across files, ask for one file covering the last 12 months.'
});

export function converterErrorText({ code, details = {} }) {
  const words = wordsFor(CONVERTER_ERRORS, code, details, 'Something went wrong converting this file. It may be too large. Try a shorter period.');
  return typeof words === 'string' ? words : `${words.title} ${words.text}`;
}

export const fileDoubtText = (code) => wordsFor(FILE_DOUBTS, code, {}, '');
export const converterIssueText = (issue) => wordsFor(CONVERTER_ISSUES, issue.code, issue, '');
export const questionText = (name) => wordsFor(QUESTIONS, name, {}, '');
export const dataIssueText = (issue) => wordsFor(DATA_ISSUES, issue.code, issue, '');
export const calculationIssueText = (issue) => wordsFor(CALCULATION_ISSUES, issue.code, issue, '');
export const calculationErrorText = ({ code, details = {} }) => wordsFor(CALCULATION_ERRORS, code, details, 'Reload the page and try again.');
export const cannotSayText = (reason, period) => wordsFor(CANNOT_SAY, reason.code, { ...reason, period }, '');
export const careText = (reason) => wordsFor(TREAT_WITH_CARE, reason.code, reason, '');
