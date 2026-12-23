// The choosers above the preview of a file: what each column holds. They are another view of the answers in
// convert-entry.js, and change nothing else. A use is written as a name, or as a name and how, such as 'time-end' or
// 'value-kWh'. 'unclear' stands for what is still to be answered.

import { changeTimeColumn } from './convert-entry.js';

const UNCLEAR = 'unclear';
const FEW = 10; // columns that are all shown
const MOST = 300;

const TIMES = {
  long: [
    ['date', 'Date'], ['time-start', 'Time each reading starts'], ['time-end', 'Time each reading ends'],
    ['joined-start', 'Date and time each reading starts'], ['joined-end', 'Date and time each reading ends']
  ],
  wide: [['date', 'Date'], ['first', 'First reading of the day'], ['last', 'Last reading of the day']]
};
const TYPE = ['type', 'Bought or sent'];
const SAYS_WHICH = 'Another column says which';
const POWER = {
  long: [
    ['Power', [['import', 'Power bought'], ['export', 'Power sent'], ['signed', 'Bought and sent, with minus signs']]],
    [SAYS_WHICH, [TYPE, ['value-kWh', 'Energy in kWh'], ['value-Wh', 'Energy in Wh'], ['value-kW', 'Average power in kW']]]
  ],
  wide: [['Power', [TYPE]]]
};
const UNSETTLED = { 'time-unclear': 'Time, start or end?', 'joined-unclear': 'Date and time, start or end?', 'value-unclear': 'Energy, in which unit?' };
const READINGS = [['kWh', 'Energy in kWh'], ['Wh', 'Energy in Wh'], ['kW', 'Average power in kW']];

const marked = (what, how) => `${what}-${how ?? UNCLEAR}`;

export function useOf(answers, index) {
  const { layout, dateIn, timeMarks, kind, unit } = answers;
  const wide = layout === 'wide';
  if (index === answers.dateColumn) return !wide && dateIn === 'one' ? marked('joined', timeMarks) : 'date';
  if (!wide && dateIn === 'two' && index === answers.timeColumn) return marked('time', timeMarks);
  if (wide && index === answers.firstColumn) return 'first';
  if (wide && index === answers.lastColumn) return 'last';
  if (!wide && kind === 'columns' && answers.import.includes(index)) return 'import';
  if (!wide && kind === 'columns' && answers.export.includes(index)) return 'export';
  if (!wide && kind === 'signed' && index === answers.signedColumn) return 'signed';
  if (!wide && kind === 'typed' && index === answers.valueColumn) return marked('value', unit);
  if (kind === 'typed' && index === answers.typeColumn) return 'type';
  return index === answers.qualityColumn ? 'quality' : 'none';
}

// The choices for a column with the use it has now, as [heading or null, [[use, name]]].
export function usesFor({ layout }, current) {
  const now = UNSETTLED[current] ? [[null, [[current, UNSETTLED[current]]]]] : [];
  return [...now, [null, [['none', 'Not used']]], ['Date and time', TIMES[layout]], ...POWER[layout], ['Other', [['quality', 'Estimated or not']]]];
}

function clearUse(answers, index) {
  const [what] = useOf(answers, index).split('-');
  const without = (list) => list.filter((one) => one !== index);
  if (what === 'date' || what === 'joined') changeTimeColumn(answers, { dateColumn: null });
  else if (what === 'time') changeTimeColumn(answers, { timeColumn: null });
  else if (what === 'import' || what === 'export') answers[what] = without(answers[what]);
  else if (what === 'quality') answers.qualityColumn = null;
  else if (what !== 'none') answers[{ first: 'firstColumn', last: 'lastColumn', signed: 'signedColumn', value: 'valueColumn', type: 'typeColumn' }[what]] = null;
}

// Another way of writing bought and sent starts afresh, so that nothing is chosen that no chooser shows.
function changeKind(answers, kind, changes) {
  if (answers.kind !== kind) Object.assign(answers, { kind }, changes);
}

// Gives a column a use, and takes away the one it had. Only one column can have most of them.
export function setUse(answers, index, use) {
  const before = useOf(answers, index);
  if (use === before) return;
  const [what, how] = use.split('-');
  const isSame = what === before.split('-')[0]; // only how it is written changes
  if (!isSame) clearUse(answers, index);
  if (what === 'date') changeTimeColumn(answers, { dateColumn: index, timeColumn: answers.dateIn === 'two' ? answers.timeColumn : null, dateIn: 'two' });
  else if (what === 'joined' && !isSame) changeTimeColumn(answers, { dateColumn: index, timeColumn: null, dateIn: 'one' });
  else if (what === 'time' && !isSame) changeTimeColumn(answers, { timeColumn: index, dateIn: 'two' });
  else if (what === 'first' || what === 'last') answers[`${what}Column`] = index;
  else if (what === 'import' || what === 'export') {
    changeKind(answers, 'columns', { import: [], export: [], noExport: false });
    answers[what] = [...answers[what], index].sort((a, b) => a - b);
    if (what === 'export') answers.noExport = false;
  } else if (what === 'signed') {
    changeKind(answers, 'signed');
    answers.signedColumn = index;
  } else if (what === 'type') {
    const only = answers.kind === 'columns' && answers.import.length === 1 ? answers.import[0] : answers.kind === 'signed' ? answers.signedColumn : null;
    changeKind(answers, 'typed', { valueColumn: only });
    answers.typeColumn = index;
  } else if (what === 'value') {
    changeKind(answers, 'typed', { typeColumn: null });
    answers.valueColumn = index;
  } else if (what === 'quality') answers.qualityColumn = index;
  if ((what === 'joined' || what === 'time') && how !== UNCLEAR) answers.timeMarks = how;
  if (what === 'value' && how !== UNCLEAR) answers.unit = how;
}

// Keys and arrows go through the choices of a list one by one, and each is a change. So every further change from the same
// list, with nothing else changed since, starts again from the answers as they were before the first. What was only passed by
// takes nothing away from other columns and leaves no questions behind. `converter.trial` is { id, before, after }.
export function tryOut(converter, id, change) {
  const { answers, trial } = converter;
  const stamp = () => JSON.stringify([{ ...answers, roles: [...answers.roles] }, converter.dates]);
  const copy = (some) => ({ ...some, roles: new Map(some.roles) });
  const before = trial?.id === id && trial.after === stamp() ? trial.before : { answers: copy(answers), opened: new Set(converter.opened) };
  Object.assign(answers, copy(before.answers));
  converter.opened = new Set(before.opened);
  change();
  converter.trial = { id, before, after: stamp() };
}

export const valueUse = ({ unit }) => marked('value', unit);

// The choices for the readings of a whole day, which are one column in the preview.
export const readingUses = (unit) => (unit === null ? [['', UNSETTLED['value-unclear']], ...READINGS] : READINGS);

// What to show of the file, from left to right: { index, name } for a column, or { first, last, name } for the readings of a
// whole day. With many columns those without a use are in `hidden`, unless `all` is asked for or they are in `kept`. `most` is
// how many `all` would show, and `canHide` whether it makes a difference.
export function previewColumns(columns, answers, { all = false, kept = new Set() } = {}) {
  const { layout, firstColumn: first, lastColumn: last } = answers;
  const isRange = layout === 'wide' && first !== null && last !== null && last > first && last < columns.length;
  // A column among them that also has another use needs its own chooser, to be put right.
  const isDay = isRange && [answers.dateColumn, answers.qualityColumn, answers.kind === 'typed' ? answers.typeColumn : null].every((index) => !(index !== null && index >= first && index <= last));
  const items = isDay ? [
    ...columns.slice(0, first), { first, last, name: `${columns[first].name} to ${columns[last].name}` }, ...columns.slice(last + 1)
  ] : columns;
  const isUsed = ({ index }) => index === undefined || kept.has(index) || useOf(answers, index) !== 'none';
  const used = items.filter(isUsed).length;
  const canHide = items.length > FEW && used >= 2;
  let room = all || !canHide ? Math.max(MOST - used, 0) : 0; // for columns without a use
  const [shown, hidden] = [[], []];
  for (const item of items) (isUsed(item) || room-- > 0 ? shown : hidden).push(item);
  return { shown, hidden, most: Math.max(Math.min(items.length, MOST), used), canHide };
}
