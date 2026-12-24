import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleNem12 } from '../site/js/example.js';
import { looksLikeNem12, parseNem12, writeNem12 } from '../site/js/nem12.js';
import { HEAD, at, badLine, channelLine, dates, dayLine, dayOf, failure, file, issue, parse } from './nem12-data.js';

const only = (result) => {
  assert.equal(result.channels.length, 1);
  return result.channels[0];
};
const onlyDay = (result) => {
  const { days } = only(result);
  assert.equal(days.size, 1);
  return [...days.values()][0];
};

test('5, 15, 30 and 60 minute days have the right number of values', () => {
  for (const length of [5, 15, 30, 60]) {
    const values = Array.from({ length: 1440 / length }, (_, i) => i / 8);
    const day = onlyDay(parse(channelLine('E1', { length }), dayLine('20250301', values, { length })));
    assert.equal(day.minutes, length);
    assert.ok(day.values instanceof Float64Array);
    assert.deepEqual([...day.values], values);
    assert.equal(day.quality, 'A'.repeat(1440 / length));
  }
});

test('channels carry their identity and a day number on the file clock', () => {
  const result = parse(channelLine('E1', { nmi: 'N9', serial: 'S7' }), dayLine('20250301', 1));
  const { id, days, ...rest } = only(result);
  assert.deepEqual(rest, { nmi: 'N9', suffix: 'E1', serial: 'S7', direction: 'import' });
  assert.equal(typeof id, 'string');
  assert.deepEqual([...days.keys()], [dayOf('20250301')]);
  assert.equal(result.offsetMinutes, 600);
  assert.equal(result.converted, false);
  assert.deepEqual(result.issues, []);
});

test('suffixes give the direction from the home\'s point of view', () => {
  const expected = { D1: 'import', E1: 'import', e2: 'import', F1: 'import', A1: 'export', B1: 'export', C1: 'export',
    N1: 'net', Q1: 'other', K1: 'other', 11: 'other', EXPORT: 'other', NET: 'other' };
  const lines = Object.keys(expected).flatMap((suffix) => [channelLine(suffix), dayLine('20250301', 1)]);
  const { channels } = parse(...lines);
  assert.equal(channels.length, 13);
  for (const [suffix, direction] of Object.entries(expected)) {
    assert.equal(channels.find((channel) => channel.suffix === suffix.toUpperCase()).direction, direction, suffix);
  }
});

test('Wh, kWh and MWh are read as kWh, in any case', () => {
  for (const [unit, value] of [['Wh', 1250], ['wh', 1250], ['kWh', 1.25], ['KWH', 1.25], ['MWh', 0.00125]]) {
    assert.equal(onlyDay(parse(channelLine('E1', { unit }), dayLine('20250301', value))).values[0], 1.25, unit);
  }
});

test('another unit makes the channel other, and is reported', () => {
  const result = parse(channelLine('E1', { unit: 'KVARH' }), dayLine('20250301', -1));
  assert.equal(only(result).direction, 'other');
  const { id } = result.channels[0];
  assert.deepEqual(issue(result.issues, 'unit-not-used'),
    { code: 'unit-not-used', line: 2, count: 1, value: 'KVARH', channel: id });
});

test('a channel whose unit changes to one that is not energy is not used', () => {
  const result = parse(channelLine('E1'), dayLine('20250301', 1), channelLine('E1', { unit: 'KW' }), dayLine('20250302', 1));
  assert.equal(only(result).direction, 'other');
});

test('NMI, suffix and meter each make a separate channel, and a repeated 200 record does not', () => {
  const { channels } = parse(
    channelLine('E1'), dayLine('20250301', 1),
    channelLine('B1'), dayLine('20250301', 2),
    channelLine('E1', { serial: 'M2' }), dayLine('20250302', 3),
    channelLine('E1', { nmi: 'HOME2' }), dayLine('20250301', 4),
    channelLine('E1'), dayLine('20250302', 5));
  assert.equal(channels.length, 4);
  assert.equal(new Set(channels.map(({ id }) => id)).size, 4);
  assert.equal(channels[0].days.size, 2);
});

test('the interval length may change within a file', () => {
  const { days } = only(parse(
    channelLine('E1'), dayLine('20250301', 1),
    channelLine('E1', { length: 5 }), dayLine('20250302', 0.1, { length: 5 })));
  assert.deepEqual([...days.values()].map((day) => [day.minutes, day.values.length]), [[30, 48], [5, 288]]);
});

test('quality letters are kept, with or without a method number', () => {
  for (const [quality, letter] of [['A', 'A'], ['S14', 'S'], ['F57', 'F'], ['E52', 'E'], ['e', 'E']]) {
    const day = onlyDay(parse(channelLine('E1'), dayLine('20250301', 2, { quality })));
    assert.equal(day.quality, letter.repeat(48));
    assert.equal(day.values[0], 2);
  }
});

test('N means unknown, whatever number is given', () => {
  for (const value of [0, 7, -9999, 'null']) {
    const day = onlyDay(parse(channelLine('E1'), dayLine('20250301', value, { quality: 'N' })));
    assert.equal(day.quality, 'N'.repeat(48));
    assert.ok(day.values.every(Number.isNaN));
  }
});

test('blank values are unknown, not zero', () => {
  const day = onlyDay(parse(channelLine('E1'), dayLine('20250301', [1, '', 0], { fill: 2 })));
  assert.deepEqual([...day.values.slice(0, 4)], [1, NaN, 0, 2]);
  assert.equal(day.quality.slice(0, 4), 'ANAA');
});

test('400 records set the quality under V, and what they do not cover is unknown', () => {
  const day = onlyDay(parse(channelLine('E1'), dayLine('20250301', 1, { quality: 'V' }),
    '400,1,10,A,,', '400,11,12,E52,,', '400,13,13,N,,', '400,14,40,S14,32,'));
  assert.equal(day.quality, 'A'.repeat(10) + 'EE' + 'N' + 'S'.repeat(27) + 'N'.repeat(8));
  assert.deepEqual([day.values[0], day.values[11], day.values[12], day.values[39], day.values[40]], [1, 1, NaN, 1, NaN]);
});

test('400 records after a record that is not V replace the quality they cover', () => {
  const day = onlyDay(parse(channelLine('E1'), dayLine('20250301', 1), '400,3,4,F14,,'));
  assert.equal(day.quality, 'AAFF' + 'A'.repeat(44));
  const recovered = onlyDay(parse(channelLine('E1'), dayLine('20250301', 1, { quality: 'N' }), '400,48,48,A,,'));
  assert.deepEqual([recovered.values[46], recovered.values[47]], [NaN, 1]);
});

test('a blank or unrecognised quality is unknown, and the unrecognised are reported once per channel', () => {
  const result = parse(channelLine('E1'), dayLine('20250301', 1, { quality: '' }), dayLine('20250302', 1, { quality: 'Z' }),
    dayLine('20250303', 1), '400,1,1,?,,');
  assert.deepEqual([...result.channels[0].days.values()].map(({ quality }) => quality), ['U'.repeat(48), 'U'.repeat(48), `U${'A'.repeat(47)}`]);
  assert.ok([...result.channels[0].days.values()].every(({ values }) => values.every((value) => value === 1)));
  const found = issue(result.issues, 'quality-unrecognised');
  assert.deepEqual([result.issues.length, found.line, found.count, found.value], [1, 4, 2, 'Z']);
});

test('net values may be negative, and minus zero is zero', () => {
  const day = onlyDay(parse(channelLine('N1'), dayLine('20250301', [-1.5, '-0'], { fill: 2 })));
  assert.deepEqual([...day.values.slice(0, 3)], [-1.5, 0, 2]);
});

test('negative and unreadable values are errors that name the line and column', () => {
  const run = (suffix, value) => () => parse(channelLine(suffix), dayLine('20250301', 1), dayLine('20250302', [1, value]));
  badLine(run('E1', -0.1), { line: 4, count: 1, record: '300', reason: 'negative-value', value: '-0.1', column: 4 });
  badLine(run('B1', -0.1), { line: 4, reason: 'negative-value' });
  for (const value of ['abc', '0x10', '1 2', 'Infinity', '1e999']) {
    badLine(run('E1', value), { line: 4, reason: 'value', value, column: 4 });
    badLine(run('N1', value), { line: 4, reason: 'value', value });
  }
});

test('values on other channels are not checked', () => {
  const day = onlyDay(parse(channelLine('Q1', { unit: 'KVARH' }), dayLine('20250301', [-3, 'abc', 'Infinity'])));
  assert.deepEqual([...day.values.slice(0, 4)], [-3, NaN, NaN, 0]);
});

test('bad lines are counted and the first is named', () => {
  const good = dayLine('20250301', 1);
  badLine(() => parse(channelLine('E1'), good, dayLine('20250230', 1), good, dayLine('2025-03-02', 1)),
    { line: 4, count: 2, record: '300', reason: 'date', value: '20250230' });
  // The values of a 300 record are checked after its 400 records, but it is still the first.
  badLine(() => parse(channelLine('E1'), dayLine('20250301', 'x'), '400,1,99,A,,'), { line: 3, count: 2, reason: 'value' });
  // Days that follow a bad 200 record are not bad themselves.
  badLine(() => parse(channelLine('E1', { length: 10 }), good, '400,1,1,A,,', good), { line: 2, count: 1, reason: 'interval-length' });
});

test('each kind of malformed record is refused', () => {
  const e1 = channelLine('E1');
  const good = dayLine('20250301', 1);
  for (const [reason, line, ...lines] of [
    ['nmi', 2, channelLine('E1', { nmi: '' }), good],
    ['suffix', 2, channelLine(''), good],
    ['interval-length', 2, channelLine('E1', { length: '' }), good],
    ['suffix', 2, '200,HOME1', good],
    ['no-200', 2, good],
    ['date', 3, e1, '300'],
    ['date', 3, e1, dayLine('00500101', 1)],
    ['too-few-values', 3, e1, '300,20250301,1,2,3'],
    ['too-few-values', 3, channelLine('E1', { length: 5 }), good],
    ['too-many-values', 3, e1, dayLine('20250301', 0.1, { length: 5 })],
    ['too-many-values', 3, e1, dayLine('20250301', new Array(48).fill(1).concat('', 1, 1, 1, 1, 1), { length: 15 })],
    ['no-300', 2, '400,1,48,A,,'],
    ['no-200', 5, e1, good, HEAD, good],
    ['no-300', 5, e1, good, channelLine('E2'), '400,1,48,A,,'],
    ['interval-range', 4, e1, good, '400,0,1,A,,'],
    ['interval-range', 4, e1, good, '400,5,4,A,,'],
    ['interval-range', 4, e1, good, '400,1,49,A,,'],
    ['interval-range', 4, e1, good, '400']
  ]) {
    badLine(() => parse(...lines), { reason, line, count: 1 });
  }
});

test('the latest update time wins when a day appears twice', () => {
  const day = (value, update) => dayLine('20250301', value, { update });
  const first = (...lines) => {
    const result = parse(channelLine('E1'), ...lines);
    return [onlyDay(result).values[0], issue(result.issues, 'duplicate-day')?.count];
  };
  assert.deepEqual(first(day(1, '20250401120000'), day(2, '20250402120000')), [2, 1]);
  assert.deepEqual(first(day(1, '20250402120000'), day(2, '20250401120000')), [1, 1]);
  assert.deepEqual(first(day(1, '20250402'), day(2, '20250401235959')), [1, 1]);
  assert.deepEqual(first(day(1, ''), day(2, '')), [2, 1]);
  assert.deepEqual(first(day(1, '20250401120000'), day(2, '')), [1, 1]);
  assert.deepEqual(first(day(1, ''), day(1, '')), [1, undefined]);
  assert.deepEqual(first(day(1, '20250402'), day(2, '20250403'), day(3, '20250401')), [2, 2]);
});

test('a duplicate day is reported with its line, channel and day', () => {
  const { issues, channels } = parse(channelLine('E1'), dayLine('20250301', 1), dayLine('20250301', 2));
  assert.deepEqual(issues, [{ code: 'duplicate-day', line: 4, count: 1, channel: channels[0].id, day: dayOf('20250301') }]);
});

test('400 records belong to the copy of the day they follow', () => {
  const day = onlyDay(parse(channelLine('E1'),
    dayLine('20250301', 1, { update: '20250402' }),
    dayLine('20250301', 1, { update: '20250401', quality: 'V' }), '400,1,48,E,,'));
  assert.equal(day.quality, 'A'.repeat(48));
});

test('portal quirks are accepted', () => {
  const channel = channelLine('E1');
  const values = new Array(48).fill(1).join(',');
  const row = `300,20250301,${values},A`;
  const texts = {
    'no 100 or 900': `${channel}\r\n${row}`,
    'blank first line': `\r\n${HEAD}\r\n${channel}\r\n\r\n${row}\r\n900\r\n`,
    'padded rows': `${HEAD},,,,\n${channel},,,,\n${row},,,,,,,,\n,,,,\n900,,,\n`,
    'only LF': `${HEAD}\n${channel}\n${row}\n900`,
    'only CR': `${HEAD}\r${channel}\r${row}\r900`,
    'missing trailing fields': `100,NEM12\r\n${channel.slice(0, -1)}\r\n${row}\r\n900`,
    'byte order mark': `\uFEFF${HEAD}\r\n${channel}\r\n${row}`,
    'spaces and quotes': `"100","NEM12"\r\n${channel.replaceAll(',', ' , ')}\r\n"300","20250301",${values},"A","7","storm, flood","20250401","20250401"`,
    '500 records': `${HEAD}\r\n${channel}\r\n${row}\r\n500,O,,20250301,\r\n900`
  };
  for (const [name, text] of Object.entries(texts)) {
    const result = parseNem12(text);
    assert.equal(looksLikeNem12(text), true, name);
    assert.equal(onlyDay(result).quality, 'A'.repeat(48), name);
    assert.deepEqual(result.issues, [], name);
  }
});

test('line numbers count blank lines', () => {
  badLine(() => parseNem12(`\n\n${channelLine('E1')}\n\n${dayLine('20250301', 'x')}`), { line: 5 });
});

test('unknown record types are ignored and reported', () => {
  const { issues } = parse('hello,1', channelLine('E1'), dayLine('20250301', 1), '__proto__,1');
  assert.deepEqual(issues, [{ code: 'unknown-record', line: 2, count: 2, value: 'hello' }]);
});

test('NEM13 files and files without readings are refused', () => {
  assert.equal(failure(() => parseNem12('\n100,NEM13,202501010000,A,B\r\n250,1\r\n900'), 'nem13').line, 2);
  assert.equal(failure(() => parseNem12('250,HOME1,11,1'), 'nem13').line, 1);
  failure(() => parseNem12(''), 'no-readings');
  failure(() => parse(channelLine('E1')), 'no-readings');
});

test('files covering more than 20 years are refused without slow work', () => {
  const span = (...days) => () => parse(channelLine('E1'), ...days.map((date) => dayLine(date, 1)));
  span('20050101', '20241231')();
  const details = failure(span('20050101', '20250102'), 'too-long');
  assert.deepEqual(details, { start: at('2004-12-31T14:00Z'), end: at('2025-01-02T14:00Z') });
  failure(span('20250101', '99990101'), 'too-long');
});

test('names from the file cannot reach object prototypes', () => {
  const { channels } = parse(channelLine('E1', { nmi: '__proto__', serial: 'constructor' }), dayLine('20250301', 1));
  assert.equal(channels[0].nmi, '__proto__');
  assert.equal({}.days, undefined);
  assert.equal(parse(channelLine('E1', { unit: 'constructor' }), dayLine('20250301', 1)).channels[0].direction, 'other');
});

test('long hostile fields are handled quickly and cut short in errors', () => {
  const started = performance.now();
  const details = failure(() => parse(channelLine('E1'), dayLine('20250301', '1'.repeat(200000) + 'z')), 'bad-line');
  assert.equal(details.value.length, 40);
  looksLikeNem12(' '.repeat(1000000));
  assert.ok(performance.now() - started < 2000);
});

test('the clock is the caller\'s unless the file states one', () => {
  const lines = [channelLine('E1'), dayLine('20250301', 1)];
  assert.equal(parseNem12(file(...lines), { offsetMinutes: 480 }).offsetMinutes, 480);
  for (const [marker, offset] of [['HBSIM+0930', 570], ['HBSIM+1000', 600], ['HBSIM-0330', -210], ['HBSIM+0000', 0]]) {
    const result = parseNem12([`100,NEM12,202501010000,${marker},HBSIM`, ...lines].join('\n'), { offsetMinutes: 480 });
    assert.deepEqual([result.offsetMinutes, result.converted], [offset, true]);
  }
  for (const marker of ['HBSIM', 'HBSIM+9900', 'HBSIM+0960', 'HBSIM10']) {
    badLine(() => parseNem12([`100,NEM12,202501010000,${marker},HBSIM`, ...lines].join('\n')), { line: 1, reason: 'clock-marker' });
  }
});

test('joined files must agree on the clock', () => {
  const part = (marker, date) => `100,NEM12,202501010000,${marker},X\n${channelLine('E1')}\n${dayLine(date, 1)}\n900\n`;
  assert.equal(only(parseNem12(part('A', '20250301') + part('B', '20250302'))).days.size, 2);
  assert.equal(failure(() => parseNem12(part('HBSIM+0930', '20250301') + part('B', '20250302')), 'clock-conflict').line, 5);
});

test('records before the first stated clock are a conflict', () => {
  const marked = '100,NEM12,202501010000,HBSIM+0930,HBSIM';
  const lines = [channelLine('E1'), dayLine('20250301', 1)];
  assert.equal(failure(() => parseNem12([...lines, marked, ...lines].join('\n')), 'clock-conflict').line, 3);
  assert.equal(parseNem12(['', 'notes', marked, ...lines].join('\n')).offsetMinutes, 570);
  assert.equal(parseNem12([...lines, HEAD, ...lines].join('\n')).converted, false);
});

test('a damaged 200 or 300 record ends the channel before it', () => {
  const e1 = channelLine('E1');
  const day = dayLine('20250301', 1);
  badLine(() => parse(e1, day, channelLine('B1').replace('200', '2OO'), dayLine('20250302', 5), dayLine('20250303', 5)),
    { line: 4, count: 1, record: null, reason: 'unknown-record', value: '2OO,HOME1,E1B1,1,B1,N1,M1,KWH,30,' });
  badLine(() => parse(e1, day, day.replace('300', '3OO'), '400,1,24,E,,', '400,25,48,E,,', day),
    { line: 4, count: 1, reason: 'unknown-record', value: day.replace('300', '3OO').slice(0, 40) });
  // The day before the damaged line is kept, and a good 200 record starts again.
  const { channels, issues } = parse(e1, day, 'damaged', channelLine('B1'), day);
  assert.deepEqual(channels.map(({ days }) => days.size), [1, 1]);
  assert.deepEqual([issues.length, issues[0].code, issues[0].line], [1, 'unknown-record', 4]);
});

test('an unknown line among the days is blamed once, not the days after it', () => {
  const list = dates('20250201', 56).map((date) => dayLine(date, 1));
  const pages = [channelLine('E1'), ...list.slice(0, 28), 'Page 2', ...list.slice(28)];
  badLine(() => parse(...pages), { line: 31, count: 1, record: null, reason: 'unknown-record', value: 'Page 2' });
  badLine(() => parse(...pages, 'Page 3', list[0], list[1]), { line: 31, count: 2 });
  badLine(() => parse(...pages.slice(0, 30), 'Footer', ...pages.slice(30)), { line: 31, count: 1, value: 'Page 2' });
  // A later 100 or 200 record starts afresh, so a missing 200 record is not blamed on the title.
  badLine(() => parseNem12(['Title', HEAD, list[0]].join('\n')), { line: 3, reason: 'no-200' });
  badLine(() => parse('Title', channelLine('E1'), '400,1,1,A,,'), { line: 4, reason: 'no-300' });
});

test('titles before the first channel and totals after the last reading are only reported', () => {
  const { channels, issues } = parse('Title', 'Subtitle', channelLine('E1'), dayLine('20250301', 1), 'Total,48', 'End');
  assert.equal(channels[0].days.size, 1);
  assert.deepEqual(issues, [{ code: 'unknown-record', line: 2, count: 4, value: 'Title' }]);
});

test('a channel without a known value is reported', () => {
  const unknown = dayLine('20250301', 0, { quality: 'N' });
  for (const suffix of ['E2', 'B1', 'N1']) {
    const { channels, issues } = parse(channelLine('E1'), unknown, dayLine('20250302', 1), channelLine(suffix), unknown);
    assert.equal(channels.length, 2);
    assert.deepEqual(issues,
      [{ code: 'channel-unknown', line: 5, count: 1, channel: `HOME1,${suffix},M1`, nmi: 'HOME1', suffix }]);
    assert.ok(issue(issues, 'channel-unknown'));
  }
  assert.deepEqual(parse(channelLine('Q1'), unknown).issues, []);
});

test('blank and padded lines do not end a day or a channel', () => {
  const day = onlyDay(parse(channelLine('E1'), '', dayLine('20250301', 1, { quality: 'V' }), '', ',,,', '" "', '400,1,48,E,,'));
  assert.equal(day.quality, 'E'.repeat(48));
});

test('values above 10,000 kWh are refused, as a misplaced date would be', () => {
  const run = (suffix, value, options) => () => parse(channelLine(suffix, options), dayLine('20250301', [1, value], options));
  badLine(run('E1', 10000.1), { line: 3, count: 1, record: '300', reason: 'too-large', value: '10000.1', column: 4 });
  badLine(run('B1', 20250401), { reason: 'too-large' });
  badLine(run('N1', -10001), { reason: 'too-large' });
  badLine(run('E1', 11, { unit: 'MWH' }), { reason: 'too-large' });
  run('E1', 10000)();
  run('E1', 9999999, { unit: 'WH' })();
  run('Q1', 20250401)();
  const short = `300,20250301,${new Array(47).fill(1).join(',')},20250401120000`;
  badLine(() => parse(channelLine('E1'), short), { reason: 'too-large', column: 50 });
});

test('overlapping 400 records are reported, and the later one is used', () => {
  const lines = [channelLine('E1'), dayLine('20250301', 1, { quality: 'V' })];
  const result = parse(...lines, '400,1,24,A,,', '400,24,30,E,,', '400,30,48,S,,');
  assert.equal(onlyDay(result).quality, 'A'.repeat(23) + 'E'.repeat(6) + 'S'.repeat(19));
  assert.deepEqual(result.issues, [{ code: 'quality-overlap', line: 5, count: 2, channel: result.channels[0].id }]);
  assert.equal(issue(result.issues, 'quality-overlap').count, 2);
  assert.deepEqual(parse(...lines, '400,1,24,A,,', '400,25,48,A,,', dayLine('20250302', 1), '400,1,1,E,,').issues, []);
});

test('a 200 record without 300 records is reported', () => {
  const { channels, issues } = parse(channelLine('B1'), channelLine('E1'), dayLine('20250301', 1));
  assert.deepEqual(channels.map(({ suffix }) => suffix), ['E1']);
  assert.deepEqual(issue(issues, 'channel-empty'),
    { code: 'channel-empty', line: 2, count: 1, channel: 'HOME1,B1,M1', nmi: 'HOME1', suffix: 'B1' });
});

test('a 300 row may end straight after its last value', () => {
  const result = parse(channelLine('E1'), `300,20250301,${new Array(48).fill(0.5).join(',')}`);
  assert.equal(onlyDay(result).quality, 'U'.repeat(48));
  assert.equal(onlyDay(result).values[47], 0.5);
});

test('a duplicate that differs in one interval is reported', () => {
  const last = new Array(47).fill(1);
  const { issues } = parse(channelLine('E1'), dayLine('20250301', last, { fill: 1 }), dayLine('20250301', last, { fill: 2 }));
  assert.equal(issue(issues, 'duplicate-day').count, 1);
});

test('files with more than 1,000 channels are refused', () => {
  const lines = (count) => Array.from({ length: count }, (_, i) =>
    [channelLine('E1', { serial: `S${i}`, length: 60 }), dayLine('20250301', 1, { length: 60 })]).flat();
  assert.equal(parse(...lines(1000), channelLine('E1', { serial: 'S0' }), dayLine('20250302', 1)).channels.length, 1000);
  assert.deepEqual(failure(() => parse(...lines(1001)), 'too-many-channels'), { line: 2002, limit: 1000 });
});

test('looksLikeNem12 tells NEM12 from other files', () => {
  const day = dayLine('20250301', 1);
  for (const text of [file(channelLine('E1'), day), channelLine('E1'), day, '100,nem12', '100,NEM13,1,A,B',
    '250,1,11,1,11,1,1,E,1,20250101,A,,,2,20250401,A,,,1,KWH,,,']) {
    assert.equal(looksLikeNem12(text), true, text.slice(0, 30));
  }
  for (const text of ['', '\n\n', 'Date,Time,kWh\n300,20250301,1', '20250301,1,2,3', '300,20250301,1.5',
    '200,300,400', '100,200,300', 'Date Read,00:00,00:30\n200,HOME1,E1B1,1,E1,N1,M1,KWH,30,']) {
    assert.equal(looksLikeNem12(text), false, text);
  }
});

test('writing and reading back gives identical days', () => {
  const awkward = [0.1 + 0.2, 1e-7, 1.2345e-9, 5e-324, 9999.123456789, 1 / 3, '', 0];
  const source = parse(
    channelLine('E1'),
    dayLine('20250302', awkward, { fill: 0.25 }), '400,1,2,E52,,', '400,48,48,S14,,',
    dayLine('20250301', 1, { quality: 'F14' }),
    dayLine('20250303', ''), // nothing known
    channelLine('E1', { length: 5 }), dayLine('20250304', 0.007, { length: 5 }),
    channelLine('E1', { length: 60 }), dayLine('20250305', 3, { length: 60 }),
    channelLine('N1', { nmi: 'HOME2', serial: '' }), dayLine('20250301', [-1e-8, -2]));
  for (const offsetMinutes of [600, 570, -210, 0]) {
    const text = writeNem12({ channels: source.channels, offsetMinutes });
    const again = parseNem12(text, { offsetMinutes: 1 });
    assert.equal(again.converted, true);
    assert.equal(again.offsetMinutes, offsetMinutes);
    assert.deepEqual(again.issues, []);
    const plain = (channels) => channels.map(({ days, ...rest }) => ({ ...rest, days: [...days].sort((a, b) => a[0] - b[0]) }));
    assert.deepEqual(plain(again.channels), plain(source.channels));
    assert.equal(writeNem12(again), text);
  }
});

test('the written file is marked, uses CRLF and has no exponents', () => {
  const { channels } = parse(channelLine('E1'), dayLine('20250301', [1e-7, ''], { fill: 1 }));
  const lines = writeNem12({ channels, offsetMinutes: 570 }).split('\r\n');
  assert.equal(lines[0], '100,NEM12,202503020000,HBSIM+0930,HBSIM');
  assert.equal(lines[1], '200,HOME1,E1,,E1,,M1,KWH,30,');
  assert.equal(lines[2], `300,20250301,0.0000001,0,${new Array(46).fill(1).join(',')},V,,,,`);
  assert.deepEqual(lines.slice(3), ['400,1,1,A,,', '400,2,2,N,,', '400,3,48,A,,', '900', '']);
});

test('very large numbers are written without an exponent', () => {
  const { channels } = parse(channelLine('E1'), dayLine('20250301', 1));
  const day = channels[0].days.get(dayOf('20250301'));
  day.values.set([1.5e22, 1e21]);
  assert.ok(writeNem12({ channels, offsetMinutes: 600 }).includes(`,15${'0'.repeat(21)},1${'0'.repeat(21)},1,`));
});

test('the writer leaves out other channels, and keeps days with nothing known', () => {
  const { channels } = parse(channelLine('Q1', { unit: 'KVARH' }), dayLine('20250301', 1),
    channelLine('E1'), dayLine('20250301', 1, { quality: 'N' }), dayLine('20250302', 1));
  const again = parseNem12(writeNem12({ channels, offsetMinutes: 600 }));
  assert.deepEqual([only(again).suffix, ...only(again).days.keys()], ['E1', dayOf('20250301'), dayOf('20250302')]);
});

test('the example file is read without issues and survives a round trip', () => {
  const result = parseNem12(exampleNem12());
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.channels.map(({ direction, days }) => [direction, days.size]), [['import', 365], ['export', 365]]);
  const again = parseNem12(writeNem12(result));
  assert.deepEqual(again.channels, result.channels);
});

test('two years of 5 minute data are not slow', () => {
  const rows = (length) => dates('20230101', 730).map((date) => dayLine(date, 0.123, { length }));
  const text = file(channelLine('E1', { length: 5 }), ...rows(5), channelLine('B1', { length: 5 }), ...rows(5));
  const started = performance.now();
  parseNem12(text);
  assert.ok(performance.now() - started < 3000); // far above the expected time, to suit slow machines
});
