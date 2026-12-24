// From channels to readings. docs/METHOD.md, section 4. Codes are listed in codes.js.

import { InputError } from './errors.js';
import { UNKNOWN } from './nem12.js';
import { DAY } from './time.js';

const LATE_EXPORT = 30 * DAY; // of readings with no export

// Master, average and check measurements of one flow, the most useful first.
const PREFERENCE = { import: 'EDF', export: 'BAC' };

// What `estimated` holds for each interval, or 0 if it is known not to be an estimate.
export const [ESTIMATED, NOT_SAID] = [1, 2];

const isKnown = (value) => !Number.isNaN(value);

// A channel without a single known value counts as absent.
const hasData = ({ days }) => [...days.values()].some(({ values }) => values.some(isKnown));

// Channel id -> 'import', 'export', 'net' or 'ignore', as a starting point for the user.
export function suggestRoles(channels) {
  const best = new Map(); // flow -> the rank of its most useful measurement
  const separateFlows = new Set(); // NMIs with an import or export channel
  // Measurements of the same flow have the same number, as D1, E1 and F1 do.
  const flowOf = ({ nmi, suffix, direction }) => `${nmi},${direction},${suffix.slice(1)}`;
  const rankOf = ({ suffix, direction }) => PREFERENCE[direction].indexOf(suffix[0]);
  for (const channel of channels) {
    if (!Object.hasOwn(PREFERENCE, channel.direction) || !hasData(channel)) continue;
    separateFlows.add(channel.nmi);
    best.set(flowOf(channel), Math.min(best.get(flowOf(channel)) ?? Infinity, rankOf(channel)));
  }
  return new Map(channels.map((channel) => {
    const { id, nmi, direction } = channel;
    const spare = direction === 'other' || !hasData(channel)
      || (direction === 'net' && separateFlows.has(nmi))
      || (direction !== 'net' && rankOf(channel) !== best.get(flowOf(channel)));
    return [id, spare ? 'ignore' : direction];
  }));
}

// The channels in use, as a Map: role -> [{ meters, first, last }], one entry for each suffix.
function groupByRole(channels, nmi, roles, noExport) {
  const nmis = [...new Set(channels.map((channel) => channel.nmi))];
  if (nmi == null && nmis.length > 1) throw new InputError('nmi-needed', { nmis });

  const inUse = [];
  for (const channel of channels) {
    const role = roles.get(channel.id);
    if ((nmi != null && channel.nmi !== nmi) || channel.direction === 'other') continue;
    if (!['import', 'export', 'net', 'net-reversed'].includes(role)) continue;
    if (!hasData(channel)) continue;
    // Only net values have a sign that says which way the power went.
    if (role.startsWith('net') !== (channel.direction === 'net')) {
      throw new InputError('role-not-allowed', { channel: channel.id, role });
    }
    inUse.push({ channel, role });
  }

  const net = inUse.some(({ role }) => role.startsWith('net'));
  if (net && inUse.some(({ role }) => !role.startsWith('net'))) {
    throw new InputError('net-with-others', { channels: inUse.map(({ channel }) => channel.id) });
  }
  if (!net && !inUse.some(({ role }) => role === 'import')) throw new InputError('no-import');
  if (!net && !inUse.some(({ role }) => role === 'export')) {
    if (noExport === 'missing') throw new InputError('export-missing');
    if (noExport !== 'none') throw new InputError('export-unknown');
  }

  const groups = new Map();
  for (const { channel, role } of inUse) {
    const kind = net ? 'net' : role;
    if (!groups.has(kind)) groups.set(kind, new Map());
    const suffixes = groups.get(kind);
    if (!suffixes.has(channel.suffix)) suffixes.set(channel.suffix, { meters: [], first: Infinity, last: -Infinity });
    const group = suffixes.get(channel.suffix);
    group.meters.push({ id: channel.id, days: channel.days, reversed: role === 'net-reversed' });
    for (const day of channel.days.keys()) {
      group.first = Math.min(group.first, day);
      group.last = Math.max(group.last, day);
    }
  }
  return new Map([...groups].map(([kind, suffixes]) => [kind, [...suffixes.values()]]));
}

// First and last instant with a known value on any channel of one role.
function knownSpan(groups, offsetMinutes) {
  let start = Infinity;
  let end = -Infinity;
  for (const { days } of groups.flatMap((group) => group.meters)) {
    for (const [day, { minutes, values }] of days) {
      const first = values.findIndex(isKnown);
      if (first < 0) continue;
      const midnight = day * DAY - offsetMinutes;
      start = Math.min(start, midnight + first * minutes);
      end = Math.max(end, midnight + (values.findLastIndex(isKnown) + 1) * minutes);
    }
  }
  return { start, end };
}

// Do any of these meters have exactly the same values? All zero does not count.
function anyIdentical(meters) {
  const used = meters.filter(({ values }) => values.some((value) => isKnown(value) && value !== 0));
  return new Set(used.map(({ values }) => values.join())).size < used.length;
}

// `startDate` and `endDate` are instants that the period may not go beyond, or null.
export function buildReadings({ channels, offsetMinutes }, { nmi, roles, noExport = null, startDate = null, endDate = null }) {
  const byRole = groupByRole(channels, nmi, roles, noExport);
  const spans = [...byRole.values()].map((groups) => knownSpan(groups, offsetMinutes));
  const start = Math.max(startDate ?? -Infinity, ...spans.map((span) => span.start));
  const end = Math.min(endDate ?? Infinity, ...spans.map((span) => span.end));
  if (start >= end) throw new InputError('empty-period', { start, end });

  const issues = new Map();
  function report(code, day, meters) {
    const ids = meters.map(({ id }) => id);
    const key = `${code},${ids.join()}`;
    if (issues.has(key)) issues.get(key).count++;
    else issues.set(key, { code, count: 1, day, channels: ids });
  }

  const found = { start: [], minutes: [], import: [], export: [], estimated: [] };
  const allGroups = [...byRole.values()].flat();
  const days = new Set(allGroups.flatMap((group) => group.meters.flatMap((meter) => [...meter.days.keys()])));
  for (const day of [...days].sort((a, b) => a - b)) {
    const midnight = day * DAY - offsetMinutes;
    if (midnight + DAY <= (startDate ?? -Infinity) || midnight >= (endDate ?? Infinity)) continue;
    // The meters with data on this day, for each suffix.
    const present = new Map(allGroups.map((group) => [group, group.meters
      .filter((meter) => meter.days.get(day)?.values.some(isKnown))
      .map((meter) => ({ ...meter, ...meter.days.get(day) }))]));
    const minutes = Math.max(0, ...[...present.values()].flat().map((meter) => meter.minutes));
    if (minutes === 0) continue;

    const flows = { import: new Float64Array(DAY / minutes), export: new Float64Array(DAY / minutes) };
    const estimated = new Uint8Array(DAY / minutes);
    for (const [role, groups] of byRole) {
      const unknown = () => (role === 'net' ? ['import', 'export'] : [role]).forEach((flow) => flows[flow].fill(NaN));
      const needed = groups.filter((group) => day >= group.first && day <= group.last);
      if (needed.length === 0) unknown();
      for (const group of needed) {
        const meters = present.get(group);
        const repeated = meters.length > 1 && anyIdentical(meters);
        if (meters.length > 1) report(repeated ? 'identical-meters' : 'meters-added', day, meters);
        if (meters.length === 0 || repeated) unknown();
        else for (const meter of meters) addMeter(meter, role, minutes, flows, estimated);
      }
    }
    for (let i = 0; i < estimated.length; i++) {
      const instant = midnight + i * minutes;
      // An unknown part makes a sum NaN.
      if (instant < start || instant + minutes > end || Number.isNaN(flows.import[i] + flows.export[i])) continue;
      found.start.push(instant);
      found.minutes.push(minutes);
      found.import.push(flows.import[i]);
      found.export.push(flows.export[i]);
      found.estimated.push(estimated[i]);
    }
  }
  if (found.start.length === 0) {
    throw new InputError('no-complete-readings', { start, end, issues: [...issues.values()] });
  }

  const readings = {
    start: Float64Array.from(found.start),
    minutes: Uint8Array.from(found.minutes),
    import: Float64Array.from(found.import),
    export: Float64Array.from(found.export),
    estimated: Uint8Array.from(found.estimated)
  };
  const coverage = {
    ...findGaps(readings, start, end),
    leftOut: {
      before: start - Math.min(...spans.map((span) => span.start)),
      after: Math.max(...spans.map((span) => span.end)) - end
    }
  };
  return { readings, coverage, issues: [...issues.values()] };
}

// Adds one meter's day to the day's totals, a net meter to both flows.
function addMeter({ minutes: length, values, quality, reversed }, role, minutes, flows, estimated) {
  for (let i = 0; i < values.length; i++) {
    const slot = Math.floor(i * length / minutes);
    if (role === 'net') {
      const value = reversed ? -values[i] : values[i];
      flows.import[slot] += Math.max(value, 0);
      flows.export[slot] += Math.max(-value, 0);
    } else {
      flows[role][slot] += values[i];
    }
    if ('SFE'.includes(quality[i])) estimated[slot] = ESTIMATED;
    else if (quality[i] === UNKNOWN && estimated[slot] !== ESTIMATED) estimated[slot] = NOT_SAID;
  }
}

function findGaps(readings, start, end) {
  const gaps = [];
  let missingMinutes = 0;
  let estimatedMinutes = 0;
  let covered = start;
  const addGap = (until) => {
    if (until <= covered) return;
    gaps.push({ start: covered, end: until });
    missingMinutes += until - covered;
  };
  for (let i = 0; i < readings.start.length; i++) {
    addGap(readings.start[i]);
    covered = readings.start[i] + readings.minutes[i];
    if (readings.estimated[i] === ESTIMATED) estimatedMinutes += readings.minutes[i];
  }
  addGap(end);
  const first = readings.export.findIndex((value) => value > 0);
  const zeroMinutes = readings.minutes.subarray(0, Math.max(first, 0)).reduce((sum, minutes) => sum + minutes, 0);
  return {
    start, end, minutes: end - start, missingMinutes, gaps, estimatedMinutes,
    exportStartsLate: zeroMinutes >= LATE_EXPORT ? readings.start[first] : null
  };
}
