// A first guess at which numbers are import and which are export. Part of suggest.js.
// A guess that may be wrong is fine as long as the user is asked, so only names made up entirely of words
// that are known, in a table without other numbers, are used without asking.

import { DECIMAL_MARKS, findDecimal, readNumber } from './cells.js';

const MAX_TYPES = 50;
const NEAR_ZERO = 0.2; // of the value before
const MOST_FALLS = 0.9;

const GRID = /import|grid|purchas|bought|\be1\b/i;
const USE = /consum|usage|\bused?\b|\bcon\b/i; // from the grid, or everything the home uses
const PART = /peak|shoulder|general|anytime/i; // of the import, if it is not export
const EXPORT = /export|feed.?in|to.?grid|\bsold\b|\bb1\b/i;
const GENERATION = /generat|\bgen\b/i; // sent to the grid, or everything the panels make
const NOT_GRID = /self|solar|\bpv\b|battery|powerwall|inverter/i;
const SEPARATE = /controlled|hot.?water|dedicated/i;
const TOTAL = /total|\ball\b|\bsum\b|\bnet\b/i;
const NOT_ENERGY = /register|cumul|demand|index|cost|\$|price|charge|nmi|serial|account|number|device|meter|post.?code|reactive|apparent|k?var/i;
// Headings of other things, by unit or by name. A type may well be called a tariff or a rate.
const OTHER_UNIT = /[$¢€£%°]|\bcents?\b|\bc ?(?:\/|per\b)|(?:\/|\bper) ?k?wh|\bk?va(?:rh?|h)?\b|(?:^|[^a-z])hz\b|[([] ?(?:m?a|k?v|c|[mg]j|k?l|m3|m³) ?[)\]]|(?:^|[^a-z])k?v$|\bamps?\b|\bvolts?\b/i;
const OTHER = /tariff|(?<!gene)rate|price|cost|supply.?charge|volt|current|frequency|status|temperature|humidity|reactive|apparent|demand|factor/i;
const ENERGY_UNIT = /(?:^|[^a-z])k?wh?(?:$|[^a-z])/i;
const LABEL = /nmi|serial|account|number|device|post.?code|\bid\b|^meter$|^(year|month|week|day|hour|minute|interval|period|season)\b/i;
const VALUE = /k?wh|profile|usage|consum|energy|value|reading|quantity|import|export/i;
const TYPE = /type|con\W?gen|register|channel|suffix|tariff|flow|direction|stream|description/i;
const NMI = /^nmi$/i;
const SO_FAR = /daily|today|to.date|cumul|running|lifetime/i; // of a total that keeps rising

const PLAIN = new Set(('import imports imported export exports exported purchase purchases purchased bought sold feed fed in feedin '
  + 'from to the grid energy electricity power active total usage used consumption consumed generation generated con gen '
  + 'general anytime peak off offpeak shoulder solar tariff rate e1 b1 kwh wh kw').split(' '));

const isExport = (text) => EXPORT.test(text) || GENERATION.test(text);
const isImport = (text) => !isExport(text) && !NOT_GRID.test(text) && (GRID.test(text) || USE.test(text));
const amount = (text, decimal) => readNumber(text ?? '', decimal);
const marksFor = (decimal) => (decimal === null ? DECIMAL_MARKS : [decimal]); // null where it is not known

// Are these the names of one flow's parts, or of a single thing?
const areParts = (names) => names.length < 2 || names.every((name) => PART.test(name));

const isOther = (name) => OTHER_UNIT.test(name) || OTHER.test(name);

// Is a column of numbers plainly something other than energy?
const isExplained = ({ kind, name }) => kind !== 'number' || OTHER_UNIT.test(name)
  || (OTHER.test(name) && !ENERGY_UNIT.test(name)) || (LABEL.test(name) && !VALUE.test(name) && !ENERGY_UNIT.test(name));

// 'import' or 'export' if a name says so and nothing more, or null. Consumption and generation can be
// the whole home's, unless the file is about a meter.
function plainRole(name, metered) {
  if (/^[DEF]\d$/i.test(name)) return 'import';
  if (/^[ABC]\d$/i.test(name)) return 'export';
  const words = name.replace(/([a-z]{2})([A-Z])/g, '$1 $2').toLowerCase().split(/[\s()[\]_.:,-]+/).filter(Boolean);
  if (!words.every((word) => PLAIN.has(word))) return null;
  const text = words.join(' ');
  const sold = EXPORT.test(text) || (metered && GENERATION.test(text));
  const bought = /import|purchas|bought|from (the )?grid|\be1\b/.test(text) || (USE.test(text) && (metered || /grid/.test(text)))
    || (PART.test(text) && !/\b(kw|power)\b/.test(text) && !sold); // peak power is not off-peak's counterpart
  if (sold === bought || (bought && /solar|\bgen/.test(text))) return null;
  return sold ? 'export' : 'import';
}

// Types with their roles as a Map, null where a role is not plain, and whether the user need not check.
// `metered` says that the file is about a meter, so consumption and generation are what the meter saw.
function guessRoles(texts, metered) {
  const plainExport = texts.some((text) => EXPORT.test(text));
  const roleOf = (text) => {
    if (/^[DEF]\d$/i.test(text)) return 'import';
    if (/^[ABC]\d$/i.test(text)) return 'export';
    if (SEPARATE.test(text)) return 'separate';
    if (NOT_ENERGY.test(text) || TOTAL.test(text)) return null;
    if (isExport(text)) return plainExport && !EXPORT.test(text) ? null : 'export';
    return isImport(text) || (PART.test(text) && !NOT_GRID.test(text)) ? 'import' : null;
  };
  const roles = new Map(texts.map((text) => [text, roleOf(text)]));
  const withRole = (role) => texts.filter((text) => roles.get(text) === role);
  const sure = texts.every((text) => plainRole(text, metered) === roles.get(text) && roles.get(text))
    && ['import', 'export'].every((role) => areParts(withRole(role)));
  return { roles, sure };
}

// One flow's columns without a total of the others, which shows in its name or its values.
function withoutTotal(list, sample) {
  const parts = list.filter(({ name }) => !TOTAL.test(name));
  if (parts.length === 0) return list.slice(0, 1);
  if (parts.length < 3) return parts;
  const total = parts.find((column) => !PART.test(column.name) && isSum(column, parts.filter((part) => part !== column), sample));
  return parts.filter((column) => column !== total);
}

// Is a column the total of others, in every row?
function isSum({ index }, parts, sample) {
  const others = parts.map((part) => part.index);
  return marksFor(findDecimal(sample, [index, ...others]).decimal).some((decimal) => {
    const amounts = (list) => sample.map((row) => list.reduce((sum, c) => sum + (amount(row[c], decimal) || 0), 0));
    const totals = amounts([index]);
    return totals.some(Boolean) && amounts(others).every((sum, i) => Math.abs(sum - totals[i]) < 0.005);
  });
}

// Columns named import and export side by side: { energy, sure }, or null if there are none.
function guessColumns(columns, sample, metered) {
  const usable = columns.filter(({ kind, name }) =>
    !NOT_ENERGY.test(name) && !isOther(name) && (kind === 'number' || (kind === 'empty' && (GRID.test(name) || EXPORT.test(name)))));
  const named = (test) => withoutTotal(usable.filter(({ name }) => test(name) && !SEPARATE.test(name)), sample);
  const prefer = (list, test) => (list.some(({ name }) => test.test(name)) ? list.filter(({ name }) => test.test(name)) : list);
  const bought = prefer(named((name) => isImport(name) || (PART.test(name) && !isExport(name) && !NOT_GRID.test(name))), GRID);
  const sold = prefer(named(isExport), EXPORT);
  const names = (list) => list.map(({ name }) => name);
  const partsOnly = bought.length > 1 && areParts(names(bought));
  if (bought.length === 0 || (sold.length === 0 && !partsOnly)) return null;
  const left = columns.filter((column) => ![...bought, ...sold].includes(column) && !isExplained(column));
  const sure = sold.length > 0 && areParts(names(bought)) && areParts(names(sold))
    && names(bought).every((name) => plainRole(name, metered) === 'import')
    && names(sold).every((name) => EXPORT.test(name) && plainRole(name, metered) === 'export')
    && left.every((column) => isSum(column, bought, sample) || isSum(column, sold, sample));
  return { energy: { kind: 'columns', import: bought.map(({ index }) => index), export: sold.map(({ index }) => index) }, sure };
}

// The number column most likely to be the energy, or null.
function findValueColumn(columns, sample) {
  const score = ({ index, name }) => (VALUE.test(name) ? 2 : 0) - (NOT_ENERGY.test(name) || TOTAL.test(name) ? 3 : 0)
    + (sample.some((row) => /\d[.,]\d/.test(row[index] ?? '')) ? 1 : 0);
  return columns.filter((column) => !isExplained(column) && !isOther(column.name))
    .reduce((best, column) => (!best || score(column) > score(best) ? column : best), null);
}

// The column that best tells import from export, by its values or failing that by its name.
function findTypeColumn(columns, sample) {
  const ranked = columns.filter(({ kind }) => ['text', 'number'].includes(kind)).map((column) => {
    const values = [...new Set(sample.map((row) => row[column.index] ?? '').filter(Boolean))];
    if (values.length > MAX_TYPES) return { column, rank: 0 };
    const known = new Set([...guessRoles(values, true).roles.values()].filter(Boolean));
    const named = values.length > 1 && (TYPE.test(column.name) || NMI.test(column.name));
    return { column, rank: known.size * 2 + (named ? 1 : 0) };
  });
  return ranked.reduce((a, b) => (b.rank > (a?.rank ?? 0) ? b : a), null)?.column ?? null;
}

// Is a series of { value, day } a total that keeps rising? One that starts again each day falls only when
// the day changes, or one reading later if that still belongs to the day before, and then nearly to 0.
function onlyRises(series) {
  let rises = 0;
  let falls = 0;
  let restarts = 0;
  for (let i = 1; i < series.length; i++) {
    const { value: before, day } = series[i - 1];
    const { value } = series[i];
    if (value > before) rises++;
    if (value >= before) continue;
    falls++;
    if (value <= before * NEAR_ZERO && (series[i].day !== day || series[i - 2]?.day !== day)) restarts++;
  }
  return rises >= 3 && rises >= 3 * falls && restarts >= MOST_FALLS * falls;
}

function isRunningTotal(all) {
  const series = all.filter(({ value }) => Number.isFinite(value));
  return series.length >= 24 && (onlyRises(series) || onlyRises(series.toReversed()));
}

// Does what is in use look like a total that keeps counting up? `names` has the names of the value columns.
// Types that the user has left out do not matter. `decimal` is null if the decimal mark is not known.
export function looksLikeRunningTotal({ data, energy, valueColumns, names, dayOf, decimal }) {
  const leftOut = (type) => ['separate', 'ignore'].includes(energy.roles?.get(type));
  const types = [...(energy.roles?.keys() ?? [])].filter((type) => !leftOut(type));
  if ([...types, ...names].some((name) => SO_FAR.test(name))) return true;
  return marksFor(decimal).some((mark) => {
    const readings = new Map();
    for (const row of data) {
      const day = dayOf(row);
      for (const c of valueColumns) {
        const key = energy.kind === 'typed' ? row[energy.typeColumn] ?? '' : c;
        if (leftOut(key)) continue;
        if (!readings.has(key)) readings.set(key, []);
        readings.get(key).push({ value: amount(row[c], mark), day });
      }
    }
    return [...readings.values()].some(isRunningTotal);
  });
}

function guessTyped(typeColumn, valueColumn, { data, hasDate, metered }) {
  const texts = new Set();
  for (const row of data) {
    const text = row[typeColumn] ?? '';
    if (!texts.has(text) && hasDate(row)) texts.add(text); // otherwise it is a note or a total
  }
  const { roles, sure } = guessRoles([...texts], metered);
  return { energy: { kind: 'typed', valueColumn, typeColumn, roles }, questions: sure ? [] : ['roles'] };
}

// Nothing says what the numbers are, so the user is always asked.
function guessUnnamed(column, wideColumns, data) {
  const index = column?.index ?? null;
  const inUse = wideColumns ?? (index === null ? [] : [index]);
  const sold = column !== null && EXPORT.test(column.name);
  let energy = { kind: 'columns', import: sold ? [] : inUse, export: sold ? inUse : [] };
  const decimal = findDecimal(data, inUse).decimal ?? '.'; // the sign is the same with either
  const has = (test) => data.some((row) => inUse.some((c) => test(amount(row[c], decimal))));
  // An export column may write every amount as a negative number.
  if (has((value) => value < 0) && (!sold || has((value) => value > 0))) energy = { kind: 'signed', column: index, positive: sold ? 'export' : 'import' };
  else if (wideColumns) energy = { kind: 'typed', valueColumn: null, typeColumn: null, roles: new Map([['', 'import']]) };
  return { energy, questions: ['energy'] };
}

// { energy, valueColumns, decimal, questions }, where decimal is null if it is not known. `columns` are { index, name, kind }, without those known to be
// something else. dayOf gives a row's date as text. `wideColumns` has the columns of a wide file's
// intervals, or is null.
export function guessEnergy({ columns, sample, data, hasDate, dayOf, wideColumns }) {
  const metered = columns.some(({ name }) => NMI.test(name));
  const sideBySide = wideColumns ? null : guessColumns(columns, sample, metered);
  let guess;
  if (sideBySide) {
    guess = { energy: sideBySide.energy, questions: sideBySide.sure ? [] : ['energy'] };
  } else {
    const value = wideColumns ? null : findValueColumn(columns, sample);
    const type = findTypeColumn(columns.filter((column) => column !== value), sample);
    guess = type ? guessTyped(type.index, value?.index ?? null, { data, hasDate, metered })
      : guessUnnamed(value, wideColumns, data);
    if ((!wideColumns && !value) || columns.some((column) => ![value, type].includes(column) && !isExplained(column))) guess.questions.push('energy');
  }
  const { energy, questions } = guess;
  const valueColumns = wideColumns
    ?? [energy.valueColumn, energy.column, energy.import, energy.export].flat().filter((c) => c != null);
  const { decimal } = findDecimal(data, valueColumns);
  const names = columns.filter(({ index }) => valueColumns.includes(index)).map(({ name }) => name);
  if (looksLikeRunningTotal({ data, energy, valueColumns, names, dayOf, decimal })) questions.push('energy', 'runningTotal');
  if (decimal === null) questions.push('decimal');
  return { energy, valueColumns, decimal, questions };
}
