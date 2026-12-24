// The slow work, done in worker.js if possible so that the page stays responsive. Each job takes and returns plain data.

import { convertAurora, isAurora } from '../aurora.js';
import { convert, suggestMapping } from '../convert.js';
import { examineBattery } from '../detail.js';
import { InputError } from '../errors.js';
import { exampleNem12 } from '../example.js';
import { looksLikeNem12, parseNem12 } from '../nem12.js';
import { calculate } from '../results.js';
import { readTable } from '../table.js';
import { describeConversion } from './conversion.js';
import { hasDailyTotals } from './convert-entry.js';
import { hasEnergy } from './meter-entry.js';
import { derive, exampleState } from './page-state.js';

let held = { id: null, table: null }; // the last table, so that it need not be sent for every conversion
let turns = 0; // counts the files read and the tables sent

// `file` is a File. Gives { kind: 'nem12', data } or { kind: 'table', table, aurora, suggestion }.
async function read({ id, file, zone }) {
  const turn = ++turns;
  const text = await file.text();
  if (text.startsWith('%PDF')) throw new InputError('not-text');
  if (looksLikeNem12(text)) {
    const data = parseNem12(text);
    if (!hasEnergy(data)) throw new InputError('no-import');
    return { kind: 'nem12', data };
  }
  const table = readTable(text);
  // On the page itself, a file that was given up on can still finish after a later one.
  if (turn === turns) held = { id, table };
  const aurora = isAurora(table);
  const suggestion = aurora ? null : suggestMapping(table, zone);
  if (suggestion && hasDailyTotals(table, suggestion)) throw new InputError('no-times');
  return { kind: 'table', table, aurora, suggestion };
}

// Without a table the one held from the last job is used. As for a NEM12 file, data.suggestedTimes has the times
// that the labels show (label-times.js), here even if the download had no room for them.
function convertTable({ id, table, mapping, aurora, dates }) {
  if (table) {
    turns++;
    held = { id, table };
  }
  if (held.id !== id) throw new RangeError('This table is not here');
  const result = aurora ? convertAurora(held.table, mapping, { dates }) : convert(held.table, mapping);
  const data = parseNem12(result.nem12);
  if (!hasEnergy(data)) throw new InputError('no-rows');
  data.suggestedTimes = result.suggestedTimes;
  return { ...result, data, ...describeConversion(data, result, mapping.clock.zone) };
}

// The picture of the example home's year, with the same battery and plan as the example answer.
function exampleYear() {
  const { inputs: { exam: { readings, coverage, zone }, quotes, ...rest } } = derive(exampleState(parseNem12(exampleNem12()), null));
  const { quotes: [{ best }] } = calculate({ readings, coverage, zone, quotes, ...rest });
  const [{ capacity, power }] = quotes;
  return examineBattery({ readings, coverage, zone, plan: rest.plan, efficiency: rest.efficiency, ownUse: rest.ownUse, reserve: rest.reserve, battery: { capacity, power }, strategy: best }).picture;
}

export const JOBS = new Map([['read', read], ['convert', convertTable], ['calculate', calculate], ['examine', examineBattery], ['exampleYear', exampleYear]]);

// Does one job and replies with its number and { result }, or { error } as plain data, since the details of an
// error are lost if it is sent as it is.
export async function answerJob({ number, job, input }, reply) {
  try {
    reply({ number, result: await JOBS.get(job)(input) });
  } catch (error) {
    reply({ number, error: { name: error.name, code: error.code ?? null, details: error.details ?? {} } });
  }
}
