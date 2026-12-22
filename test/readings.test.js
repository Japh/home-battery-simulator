import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleNem12 } from '../site/js/example.js';
import { parseNem12, writeNem12 } from '../site/js/nem12.js';
import { buildReadings, suggestRoles } from '../site/js/readings.js';
import { at, channelLine, dates, dayLine, dayOf, failure, issue, parse } from './nem12-data.js';

// Builds with the suggested roles unless `roles` maps suffixes to others.
function build(lines, { roles = {}, ...options } = {}) {
  const data = parse(...lines);
  const chosen = suggestRoles(data.channels);
  for (const { id, suffix } of data.channels) if (Object.hasOwn(roles, suffix)) chosen.set(id, roles[suffix]);
  return buildReadings(data, { roles: chosen, ...options });
}
const suggested = (...suffixes) => {
  const { channels } = parse(...suffixes.flatMap((suffix) => [channelLine(suffix), dayLine('20250301', 1)]));
  return [...suggestRoles(channels).values()].join(' ');
};
const noExport = 'none';
const days = (first, count, ...rest) => dates(first, count).map((date) => dayLine(date, ...rest));

test('roles start from the direction, without counting one flow twice', () => {
  assert.equal(suggested('E1', 'B1', 'Q1'), 'import export ignore');
  assert.equal(suggested('D1', 'E1', 'F1', 'A1', 'B1', 'C1'), 'ignore import ignore ignore export ignore');
  assert.equal(suggested('D1', 'A1'), 'import export');
  assert.equal(suggested('F1', 'D1', 'C1', 'A1'), 'ignore import ignore export');
  assert.equal(suggested('F1', 'C1'), 'import export');
  assert.equal(suggested('E1', 'E2', 'D2'), 'import import ignore');
  assert.equal(suggested('E1', 'D2'), 'import import');
  assert.equal(suggested('B1', 'D1'), 'export import');
  assert.equal(suggested('N1'), 'net');
  assert.equal(suggested('N1', 'E1'), 'ignore import');
  assert.equal(suggested('N1', 'Q1'), 'net ignore');
});

test('roles are suggested for each NMI on its own', () => {
  const { channels } = parse(channelLine('N1'), dayLine('20250301', 1),
    channelLine('E1', { nmi: 'HOME2' }), dayLine('20250301', 1), channelLine('D1', { nmi: 'HOME3' }), dayLine('20250301', 1));
  const roles = suggestRoles(channels);
  assert.deepEqual(channels.map(({ id }) => roles.get(id)), ['net', 'import', 'import']);
});

test('a master in another unit does not replace a usable channel', () => {
  const { channels } = parse(channelLine('E1', { unit: 'KVARH' }), dayLine('20250301', 1), channelLine('D1'), dayLine('20250301', 1));
  assert.deepEqual([...suggestRoles(channels).values()], ['ignore', 'import']);
});

test('channels without a known value count as absent when suggesting roles', () => {
  const unknown = dayLine('20250301', 0, { quality: 'N' });
  const roles = (...lines) => [...suggestRoles(parse(...lines).channels).values()];
  const day = dayLine('20250301', 1);
  assert.deepEqual(roles(channelLine('E1'), unknown, channelLine('D1'), day), ['ignore', 'import']);
  assert.deepEqual(roles(channelLine('E1'), unknown, channelLine('N1'), day), ['ignore', 'net']);
  assert.deepEqual(roles(channelLine('N1'), unknown, channelLine('E1'), day), ['ignore', 'import']);
  assert.deepEqual(roles(channelLine('N1'), unknown), ['ignore']);
});

test('readings are parallel typed arrays on the file clock, not netted', () => {
  const { readings, coverage, issues } = build([channelLine('E1'), ...days('20250301', 2, 0.5),
    channelLine('B1'), ...days('20250301', 2, 0.2)]);
  assert.equal(readings.start.length, 96);
  for (const name of ['minutes', 'import', 'export', 'estimated']) {
    assert.ok(ArrayBuffer.isView(readings[name]), name);
    assert.equal(readings[name].length, 96, name);
  }
  assert.ok(readings.estimated instanceof Uint8Array);
  assert.equal(readings.start[0], at('2025-02-28T14:00Z'));
  assert.equal(readings.start[95], at('2025-03-02T13:30Z'));
  assert.ok(readings.minutes.every((value) => value === 30));
  assert.ok(readings.import.every((value) => value === 0.5));
  assert.ok(readings.export.every((value) => value === 0.2));
  assert.deepEqual(issues, []);
  assert.deepEqual(coverage, {
    start: at('2025-02-28T14:00Z'), end: at('2025-03-02T14:00Z'), minutes: 2880, missingMinutes: 0, gaps: [],
    leftOut: { before: 0, after: 0 }, estimatedMinutes: 0, exportStartsLate: null
  });
});

test('one NMI is used at a time', () => {
  const lines = [channelLine('E1'), dayLine('20250301', 1), channelLine('E1', { nmi: 'HOME2' }), dayLine('20250301', 5)];
  assert.equal(build(lines, { nmi: 'HOME2', noExport }).readings.import[0], 5);
  assert.deepEqual(failure(() => build(lines, { noExport }), 'nmi-needed').nmis, ['HOME1', 'HOME2']);
});

test('channels with the same role are added, and a gap in one is unknown', () => {
  const { readings, coverage } = build([channelLine('E1'), ...days('20250301', 3, 1),
    channelLine('E2'), dayLine('20250301', 2), dayLine('20250303', [2, ''], { fill: 2 })], { noExport });
  // 2 March has no E2 record, though E2 appears before and after it.
  assert.deepEqual([...new Set(readings.import)], [3]);
  assert.equal(readings.start.length, 48 + 47);
  assert.deepEqual(coverage.gaps, [
    { start: at('2025-03-01T14:00Z'), end: at('2025-03-02T14:00Z') },
    { start: at('2025-03-02T14:30Z'), end: at('2025-03-02T15:00Z') }
  ]);
  assert.equal(coverage.missingMinutes, 1470);
  assert.equal(coverage.minutes, 4320);
});

test('a suffix is needed only between its first and last day', () => {
  const { readings, coverage } = build([channelLine('E1'), ...days('20250301', 3, 1),
    channelLine('E2'), dayLine('20250302', 2)], { noExport });
  assert.deepEqual([readings.import[0], readings.import[48], readings.import[96]], [1, 3, 1]);
  assert.equal(coverage.missingMinutes, 0);
});

test('days between two suffixes are missing, not zero', () => {
  const { readings, coverage } = build([channelLine('E1'), dayLine('20250301', 1), channelLine('E2'), dayLine('20250303', 1),
    channelLine('B1'), ...days('20250301', 3, 0)]);
  assert.equal(readings.start.length, 96);
  assert.equal(coverage.missingMinutes, 1440);
});

test('separate, ignored and other channels have no effect at all', () => {
  const base = [channelLine('E1'), dayLine('20250302', 1), channelLine('B1'), dayLine('20250302', 0.5)];
  const extra = [channelLine('E2', { length: 5 }), ...days('20250301', 5, 9, { length: 5, quality: 'E' }),
    channelLine('E3'), dayLine('20250302', '', { quality: 'N' }), channelLine('Q1', { unit: 'KVARH' }), dayLine('20250302', -4)];
  assert.deepEqual(build([...base, ...extra], { roles: { E2: 'separate', E3: 'ignore', Q1: 'import' } }), build(base));
});

test('missing readings on either side leave the interval out', () => {
  const { readings, coverage } = build([channelLine('E1'), dayLine('20250301', [1, '', 1, 1], { fill: 1 }),
    channelLine('B1'), dayLine('20250301', [0, 0, '', 0])]);
  assert.equal(readings.start.length, 46);
  assert.equal(coverage.missingMinutes, 60);
  assert.deepEqual(coverage.gaps, [{ start: at('2025-02-28T14:30Z'), end: at('2025-02-28T15:30Z') }]);
});

test('estimated is set by S, F and E on any channel in use', () => {
  for (const quality of ['S14', 'F14', 'E52']) {
    const { readings, coverage } = build([channelLine('E1'), dayLine('20250301', 1),
      channelLine('B1'), dayLine('20250301', 0, { quality: 'V' }), '400,1,2,A,,', `400,3,4,${quality},,`, '400,5,48,A,,']);
    assert.deepEqual([...readings.estimated.slice(0, 6)], [0, 0, 1, 1, 0, 0]);
    assert.equal(coverage.estimatedMinutes, 60);
  }
});

test('a meter change needs only the meters that have data on each day', () => {
  const { readings, coverage, issues } = build([channelLine('E1'), ...days('20250301', 2, 1),
    channelLine('E1', { serial: 'M2' }), ...days('20250303', 2, 2)], { noExport });
  assert.deepEqual([readings.start.length, readings.import[95], readings.import[96]], [192, 1, 2]);
  assert.equal(coverage.missingMinutes, 0);
  assert.deepEqual(issues, []);
});

test('days a meter lists without any known value do not count as its data', () => {
  const { coverage } = build([channelLine('E1'), dayLine('20250301', 1), dayLine('20250302', 0, { quality: 'N' }),
    channelLine('E1', { serial: 'M2' }), dayLine('20250302', 2)], { noExport });
  assert.equal(coverage.missingMinutes, 0);
});

test('two meters with data on one day are added and reported', () => {
  const { readings, issues } = build([channelLine('E1'), ...days('20250301', 3, 1),
    channelLine('E1', { serial: 'M2' }), ...days('20250302', 2, 2)], { noExport });
  assert.deepEqual([readings.import[0], readings.import[48], readings.import[96]], [1, 3, 3]);
  const { channels, ...rest } = issue(issues, 'meters-added');
  assert.deepEqual(rest, { code: 'meters-added', count: 2, day: dayOf('20250302') });
  assert.equal(channels.length, 2);
});

test('two meters with identical values make the day unknown, unless all zero', () => {
  const lines = (value) => [channelLine('E1'), dayLine('20250301', 1), dayLine('20250302', value), dayLine('20250303', 1),
    channelLine('E1', { serial: 'M2' }), dayLine('20250302', value)];
  const repeated = build(lines(0.5), { noExport });
  assert.equal(repeated.coverage.missingMinutes, 1440);
  assert.equal(issue(repeated.issues, 'identical-meters').count, 1);
  assert.equal(issue(repeated.issues, 'meters-added'), undefined);
  const zero = build(lines(0), { noExport });
  assert.equal(zero.coverage.missingMinutes, 0);
  assert.equal(zero.readings.import[48], 0);
});

test('unusable days at the start and end of the period are gaps', () => {
  const { coverage } = build([channelLine('E1'), ...days('20250301', 3, 1), channelLine('E1', { serial: 'M2' }),
    dayLine('20250301', 1), dayLine('20250303', 1)], { noExport });
  assert.deepEqual(coverage.gaps.map(({ start, end }) => [start - coverage.start, end - coverage.end]), [[0, -2880], [2880, 0]]);
  assert.equal(coverage.missingMinutes, 2880);
});

test('if two meters share a day and each knows only part of it, the sum is unknown', () => {
  const { coverage } = build([channelLine('E1'), dayLine('20250301', 1), dayLine('20250302', new Array(24).fill(1), { fill: '' }),
    channelLine('E1', { serial: 'M2' }), dayLine('20250302', new Array(24).fill(''), { fill: 1 }), dayLine('20250303', 1)], { noExport });
  assert.equal(coverage.missingMinutes, 1440);
});

test('identical days that are partly zero are still a repeat', () => {
  const day = dayLine('20250301', [0, 0.5, 0, 1]);
  const { coverage, issues } = build([channelLine('E1'), day, dayLine('20250302', 1),
    channelLine('E1', { serial: 'M2' }), day], { noExport });
  assert.equal(coverage.missingMinutes, 1440);
  assert.deepEqual(issues.map(({ code }) => code), ['identical-meters']);
});

test('meters that agree on only part of a day are added', () => {
  const { readings, issues } = build([channelLine('E1'), dayLine('20250301', new Array(47).fill(1), { fill: 1 }),
    channelLine('E1', { serial: 'M2' }), dayLine('20250301', new Array(47).fill(1), { fill: 2 })], { noExport });
  assert.deepEqual([readings.import[0], readings.import[47]], [2, 3]);
  assert.deepEqual(issues.map(({ code }) => code), ['meters-added']);
});

test('many meters on one day are compared quickly', () => {
  const list = Array.from({ length: 1000 }, (_, i) => [channelLine('E1', { serial: `S${i}` }), ...days('20250301', 10, 0)]).flat();
  const started = performance.now();
  build(list, { noExport });
  assert.ok(performance.now() - started < 3000);
});

test('identical days on different suffixes are simply added', () => {
  const { readings } = build([channelLine('E1'), dayLine('20250301', 1), channelLine('E2'), dayLine('20250301', 1)], { noExport });
  assert.equal(readings.import[0], 2);
});

test('mixed lengths on a day are added up to the longest, and may differ between days', () => {
  const { readings, coverage } = build([
    channelLine('E1', { length: 5 }), dayLine('20250301', [1, 2, 4, 8, 16, 32, ''], { length: 5, fill: 0.5 }),
    dayLine('20250302', 0.25, { length: 5 }),
    channelLine('B1'), dayLine('20250301', 3), channelLine('B1', { length: 5 }), dayLine('20250302', 0, { length: 5 })]);
  assert.equal(readings.start.length, 47 + 288);
  assert.deepEqual([readings.minutes[0], readings.import[0], readings.export[0]], [30, 63, 3]);
  assert.equal(readings.start[1], at('2025-02-28T15:00Z')); // the second half hour has an unknown part
  assert.deepEqual([readings.minutes[47], readings.import[47]], [5, 0.25]);
  assert.equal(coverage.missingMinutes, 30);
});

test('15 and 60 minute channels combine', () => {
  const { readings } = build([channelLine('E1', { length: 60 }), dayLine('20250301', 1, { length: 60 }),
    channelLine('B1', { length: 15 }), dayLine('20250301', 0.25, { length: 15 })]);
  assert.deepEqual([readings.start.length, readings.minutes[0], readings.export[23]], [24, 60, 1]);
});

test('a net channel is split at its own length before adding up', () => {
  const net = [channelLine('N1', { length: 5 }), dayLine('20250301', [1, -2, 3, -4, 0, 0, ''], { length: 5 })];
  const { readings } = build(net);
  assert.deepEqual([readings.import[0], readings.export[0], readings.import[1], readings.export[1]], [1, 0, 0, 2]);
  assert.equal(readings.start.length, 287);
  const wider = build([...net, channelLine('N2'), dayLine('20250301', -1)]);
  assert.deepEqual([wider.readings.import[0], wider.readings.export[0]], [4, 7]);
  const reversed = build(net, { roles: { N1: 'net-reversed' } });
  assert.deepEqual([reversed.readings.import[1], reversed.readings.export[1]], [2, 0]);
  assert.ok(readings.export.every((value) => !Object.is(value, -0)));
});

test('a day missing from a net channel is missing from both flows', () => {
  const { readings, coverage } = build([channelLine('N1'), dayLine('20250301', 1), dayLine('20250303', -1),
    channelLine('N2'), ...days('20250301', 3, -2)]);
  assert.equal(coverage.missingMinutes, 1440);
  assert.deepEqual([readings.start.length, readings.import[0], readings.export[0], readings.export[48]], [96, 1, 2, 3]);
});

test('net cannot be combined with import or export, or used as either', () => {
  const lines = [channelLine('N1'), dayLine('20250301', 1), channelLine('E1'), dayLine('20250301', 1)];
  assert.equal(failure(() => build(lines, { roles: { N1: 'net' } }), 'net-with-others').channels.length, 2);
  assert.equal(failure(() => build(lines, { roles: { N1: 'import' } }), 'role-not-allowed').role, 'import');
  failure(() => build(lines, { roles: { E1: 'net' } }), 'role-not-allowed');
});

test('without an export channel the user must say why', () => {
  const lines = [channelLine('E1'), dayLine('20250301', 1)];
  failure(() => build(lines), 'export-unknown');
  failure(() => build(lines, { noExport: 'missing' }), 'export-missing');
  const { readings, coverage } = build(lines, { noExport });
  assert.ok(readings.export.every((value) => value === 0));
  assert.equal(coverage.exportStartsLate, null);
  // An export channel the user set aside is no export channel.
  failure(() => build([...lines, channelLine('B1'), dayLine('20250301', 1)], { roles: { B1: 'ignore' } }), 'export-unknown');
});

test('channels in use without a known value count as absent', () => {
  const day = dayLine('20250301', 1);
  const unknown = dayLine('20250301', 0, { quality: 'N' });
  const lines = [channelLine('E1'), day, channelLine('B1'), unknown];
  const roles = { B1: 'export' };
  failure(() => build(lines, { roles }), 'export-unknown');
  assert.equal(build(lines, { roles, noExport }).readings.start.length, 48);
  failure(() => build([channelLine('E1'), unknown, channelLine('B1'), day], { roles: { E1: 'import' } }), 'no-import');
  assert.equal(build([...lines, channelLine('E2'), unknown], { roles: { E2: 'import' }, noExport }).readings.import[0], 1);
});

test('import is always needed', () => {
  failure(() => build([channelLine('B1'), dayLine('20250301', 1)]), 'no-import');
});

test('solar added later: the period starts when both flows are known', () => {
  const { coverage, readings } = build([channelLine('E1'), ...days('20250301', 10, 1), channelLine('B1'), ...days('20250304', 5, 1)]);
  assert.equal(coverage.start, at('2025-03-03T14:00Z'));
  assert.equal(coverage.end, at('2025-03-08T14:00Z'));
  assert.deepEqual([coverage.minutes, coverage.missingMinutes], [5 * 1440, 0]);
  assert.deepEqual(coverage.leftOut, { before: 3 * 1440, after: 2 * 1440 });
  assert.equal(readings.start[0], coverage.start);
});

test('the period starts and ends within a day, at known values', () => {
  const { coverage } = build([channelLine('E1'), dayLine('20250301', ['', '', 1], { fill: 1 }),
    channelLine('B1'), dayLine('20250301', new Array(47).fill(1), { fill: '' })]);
  assert.deepEqual([coverage.start, coverage.end], [at('2025-02-28T15:00Z'), at('2025-03-01T13:30Z')]);
  assert.equal(coverage.missingMinutes, 0);
  assert.deepEqual(coverage.leftOut, { before: 60, after: 30 });
});

test('an empty period, or one with nothing complete, has no result', () => {
  const apart = [channelLine('E1'), dayLine('20250301', 1), channelLine('B1'), dayLine('20250302', 1)];
  assert.deepEqual(failure(() => build(apart), 'empty-period'), { start: at('2025-03-01T14:00Z'), end: at('2025-03-01T14:00Z') });
  const twice = [channelLine('E1'), dayLine('20250301', 1), channelLine('E1', { serial: 'M2' }), dayLine('20250301', 1)];
  const details = failure(() => build(twice, { noExport }), 'no-complete-readings');
  assert.ok(issue(details.issues, 'identical-meters'));
  failure(() => build(twice.slice(0, 2), { noExport, startDate: at('2026-01-01T00:00Z') }), 'empty-period');
});

test('30 days or more of zero export at the start is offered as a later start', () => {
  const lines = (zeroDays) => [channelLine('E1'), ...days('20250301', 60, 1),
    channelLine('B1'), ...days('20250301', zeroDays, 0), ...dates('20250301', 60).slice(zeroDays).map((date) => dayLine(date, 1))];
  assert.equal(build(lines(29)).coverage.exportStartsLate, null);
  const { coverage } = build(lines(30));
  assert.equal(coverage.exportStartsLate, at('2025-03-30T14:00Z'));
  assert.equal(build(lines(60)).coverage.exportStartsLate, null);

  const later = build(lines(30), { startDate: coverage.exportStartsLate });
  assert.equal(later.coverage.start, coverage.exportStartsLate);
  assert.equal(later.coverage.missingMinutes, 0);
  assert.deepEqual(later.coverage.leftOut, { before: 30 * 1440, after: 0 });
  assert.equal(later.coverage.exportStartsLate, null);
  assert.equal(later.readings.start.length, 30 * 48);
});

test('missing time does not count as zero export', () => {
  const lines = (zeroDays) => [channelLine('E1'), ...days('20250301', 60, 1), channelLine('B1'), dayLine('20250301', 0),
    ...dates('20250301', 60).slice(60 - zeroDays, 59).map((date) => dayLine(date, 0)), dayLine('20250429', 1)];
  assert.equal(build(lines(29)).coverage.exportStartsLate, null);
  assert.equal(build(lines(30)).coverage.exportStartsLate, at('2025-04-28T14:00Z'));
});

test('writing a file and reading it back does not change results', () => {
  // E2 has a record with nothing known, so its days are unknown rather than not needed.
  const data = parse(channelLine('E1'), ...days('20250301', 4, 1), channelLine('E2'), dayLine('20250301', 2),
    ...days('20250302', 2, 0, { quality: 'N' }));
  const settings = { roles: suggestRoles(data.channels), noExport };
  const result = buildReadings(data, settings);
  assert.equal(result.coverage.missingMinutes, 2880);
  assert.deepEqual(buildReadings(parseNem12(writeNem12(data)), settings), result);
});

test('an earlier start date changes nothing', () => {
  const lines = [channelLine('E1'), dayLine('20250301', 1)];
  assert.deepEqual(build(lines, { noExport, startDate: 0 }), build(lines, { noExport }));
});

test('the file clock moves every reading', () => {
  const data = parseNem12([channelLine('E1'), dayLine('20250301', 1)].join('\n'), { offsetMinutes: 480 });
  const { readings } = buildReadings(data, { roles: suggestRoles(data.channels), noExport });
  assert.equal(readings.start[0], at('2025-02-28T16:00Z'));
});

test('the example gives a full year of readings', () => {
  const data = parseNem12(exampleNem12());
  const { readings, coverage, issues } = buildReadings(data, { nmi: 'EXAMPLE001', roles: suggestRoles(data.channels) });
  assert.equal(readings.start.length, 365 * 48);
  assert.equal(coverage.missingMinutes, 0);
  assert.deepEqual(issues, []);
  assert.equal(Math.round(readings.import.reduce((sum, value) => sum + value, 0)), 3980);
});
