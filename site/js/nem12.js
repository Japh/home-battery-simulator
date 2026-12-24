// NEM12 reader and writer. docs/METHOD.md, sections 2, 3 and 10. Codes are listed in codes.js.

import { InputError } from './errors.js';
import { readTimes, writeTimes } from './label-times.js';
import { DAY, labelParts, toLabel } from './time.js';

export const LENGTHS = [5, 15, 30, 60];
export const MAX_DAYS = 20 * 365.25;
const MAX_CHANNELS = 1000;
export const MAX_KWH = 10000; // in one interval
export const UNKNOWN = 'U'; // the quality of a reading that the file says nothing about. No letter of NEM12 means that, so it is left blank there
const MARKER = 'HBSIM';
const FREE_TEXT = '0'; // the reason code that lets a reason description say anything
const TO_KWH = new Map([['WH', (value) => value / 1000], ['KWH', (value) => value], ['MWH', (value) => value * 1000]]);

// Fields without surrounding spaces or quotes. A comma inside quotes becomes a space.
function splitLine(line) {
  const plain = line.includes('"')
    ? line.split('"').map((part, i) => (i % 2 ? part.replaceAll(',', ' ') : part)).join('')
    : line;
  return plain.split(',').map((field) => field.trim());
}

// Is this worth giving to parseNem12? True for NEM13 too, which parseNem12 refuses by name.
export function looksLikeNem12(text) {
  const rows = text.slice(0, 20000).split(/[\r\n]+/).map(splitLine).filter((row) => row.some(Boolean));
  if (rows.some(([type, version]) => type === '100' && /^NEM1[23]$/i.test(version))) return true;
  // Without a 100 record only the first row counts, as numbers further down could be anything.
  const [type, ...rest] = rows[0] ?? [];
  return (type === '200' && /^[a-z]\w?$/i.test(rest[3]) && /^\d{1,2}$/.test(rest[7]))
    || (type === '250' && rest.length > 12)
    || (type === '300' && dayNumber(rest[0]) !== null && rest.length > 24);
}

function dayNumber(text) {
  if (!/^\d{8}$/.test(text)) return null;
  const label = toLabel(Number(text.slice(0, 4)), Number(text.slice(4, 6)), Number(text.slice(6)));
  return dateText(label / DAY) === text ? label / DAY : null;
}

function dateText(day) {
  const { year, month, day: dayOfMonth } = labelParts(day * DAY);
  return `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(dayOfMonth).padStart(2, '0')}`;
}

// From the home's point of view, the reverse of the NEM12 documents.
function directionOf(suffix) {
  if (suffix.length > 2) return 'other';
  if ('DEF'.includes(suffix[0])) return 'import';
  if ('ABC'.includes(suffix[0])) return 'export';
  return suffix[0] === 'N' ? 'net' : 'other';
}

// NaN if unreadable. Number alone would also take 0x10.
function toNumber(field) {
  return /[xob]/i.test(field) ? NaN : Number(field) + 0; // + 0 turns -0 into 0
}

function clockOffset(marker) {
  const [, sign, hours, minutes] = /^([+-])(\d\d)([0-5]\d)$/.exec(marker.slice(MARKER.length)) ?? [];
  const offset = Number(hours) * 60 + Number(minutes);
  if (!(offset <= 14 * 60)) return null;
  return sign === '-' ? 0 - offset : offset;
}

// Update times may have 8, 12 or 14 digits. Anything else counts as no update time.
function updateTime(field = '') {
  return /^\d{8,14}$/.test(field) ? field.padEnd(14, '0') : '';
}

function sameValues(a, b) {
  return a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
}

export function parseNem12(text, { offsetMinutes = 600 } = {}) {
  const channels = new Map();
  const issues = new Map();
  const streams = []; // every usable 200 record
  const updated = new Map(); // day object -> its update time
  let clock; // undefined until a 100, 200 or 300 record is read, then null if no clock was stated
  let stream; // the current 200 record: undefined if there is none, null if it was bad
  let open; // the current 300 record, likewise. It stays open for the 400 records after it.
  let suspect = null; // the first unknown line since the last 100 or 200 record
  let bad = null;
  let firstDay = Infinity;
  let lastDay = -Infinity;
  const reasons = new Set(); // free text of the days that are all actual

  function reject(line, record, reason, value = '', column = null) {
    const count = (bad?.count ?? 0) + 1;
    // A 300 record is checked after its 400 records, so lines can arrive out of order.
    if (!bad || line < bad.line) bad = { line, record, reason, value: value.slice(0, 40), column };
    bad.count = count;
    return null;
  }

  function report(code, line, details) {
    const key = `${code},${details.channel ?? ''}`;
    const issue = issues.get(key);
    if (issue) issue.count++;
    else issues.set(key, { code, line, count: 1, ...details });
  }

  // A 300 or 400 record after an unknown line: that line is at fault, not the records after it.
  function blameSuspect() {
    if (!suspect) return;
    reject(suspect.line, null, 'unknown-record', suspect.text);
    suspect = null;
    stream = null;
    open = null;
  }

  function readClock(row, line) {
    if (/^NEM13$/i.test(row[1])) throw new InputError('nem13', { line });
    const marker = (row[3] ?? '').toUpperCase();
    const marked = marker.startsWith(MARKER);
    const stated = marked ? clockOffset(marker) : null;
    if (marked && stated === null) return reject(line, '100', 'clock-marker', row[3], 4);
    if (clock !== undefined && clock !== stated) throw new InputError('clock-conflict', { line });
    clock = stated;
  }

  function readChannel(row, line) {
    const [, nmi, , , suffixField = '', , serial = '', unit = '', length = ''] = row;
    const suffix = suffixField.toUpperCase();
    const minutes = /^\d{1,2}$/.test(length) ? Number(length) : 0;
    if (!nmi) return reject(line, '200', 'nmi', '', 2);
    if (!suffix) return reject(line, '200', 'suffix', '', 5);
    if (!LENGTHS.includes(minutes)) return reject(line, '200', 'interval-length', length, 9);
    const id = `${nmi},${suffix},${serial}`; // unique, as no field can contain a comma
    const toKwh = TO_KWH.get(unit.toUpperCase());
    let direction = directionOf(suffix);
    if (!toKwh && direction !== 'other') {
      report('unit-not-used', line, { value: unit.slice(0, 40), channel: id });
      direction = 'other';
    }
    if (!channels.has(id) && channels.size === MAX_CHANNELS) {
      throw new InputError('too-many-channels', { line, limit: MAX_CHANNELS });
    }
    if (!channels.has(id)) channels.set(id, { id, nmi, suffix, serial, direction, days: new Map() });
    const channel = channels.get(id);
    if (channel.direction !== direction) channel.direction = 'other'; // the unit changed
    const record = { line, channel, direction, minutes, toKwh: toKwh ?? TO_KWH.get('KWH'), empty: true };
    streams.push(record);
    return record;
  }

  // A blank quality says nothing, and neither does one that is not known.
  function readQuality(field = '', letters, line) {
    const letter = field.charAt(0).toUpperCase();
    if (letter && letters.includes(letter)) return letter;
    if (letter) report('quality-unrecognised', line, { value: field.slice(0, 40), channel: stream.channel.id });
    return UNKNOWN;
  }

  function readDay(row, line) {
    if (stream === undefined) return reject(line, '300', 'no-200');
    if (stream === null) return null;
    stream.empty = false;
    const count = DAY / stream.minutes;
    const day = dayNumber(row[1] ?? '');
    if (day === null) return reject(line, '300', 'date', row[1], 2);
    if (row.length < 2 + count) return reject(line, '300', 'too-few-values');
    const end = 2 + count; // where the quality is
    const more = row[end] ?? '';
    if (/^[-+]?\.?\d/.test(more) || (!more && row.slice(end + 5).some(Boolean))) {
      return reject(line, '300', 'too-many-values', more, end + 1);
    }
    firstDay = Math.min(firstDay, day);
    lastDay = Math.max(lastDay, day);
    const quality = readQuality(more, 'ASFENV', line);
    if (['A', ''].includes(more) && row[end + 1] === FREE_TEXT) reasons.add(row[end + 2] ?? '');
    return {
      line, day, stream, fields: row.slice(2, end), updated: updateTime(row[end + 3]),
      // Under V, whatever no 400 record covers is unknown.
      quality: new Array(count).fill(quality === 'V' ? 'N' : quality),
      covered: new Uint8Array(count) // 1 where a 400 record has set the quality
    };
  }

  function readQualityRange(row, line) {
    if (open === undefined) return reject(line, '400', 'no-300');
    if (open === null) return;
    const [, first = '', last = ''] = row;
    const valid = /^\d{1,3}$/.test(first) && /^\d{1,3}$/.test(last)
      && Number(first) >= 1 && Number(first) <= Number(last) && Number(last) <= open.quality.length;
    if (!valid) return reject(line, '400', 'interval-range', `${first}-${last}`, 2);
    const range = [Number(first) - 1, Number(last)];
    if (open.covered.subarray(...range).includes(1)) report('quality-overlap', line, { channel: stream.channel.id });
    open.covered.fill(1, ...range);
    open.quality.fill(readQuality(row[3], 'ASFEN', line), ...range);
  }

  function closeDay() {
    if (!open) return;
    const { line, day, stream: { channel, direction, minutes, toKwh }, fields, quality } = open;
    const values = new Float64Array(fields.length).fill(NaN);
    for (let i = 0; i < fields.length; i++) {
      if (quality[i] !== 'N' && fields[i] !== '') {
        values[i] = toKwh(toNumber(fields[i]));
        if (direction === 'other') {
          if (!Number.isFinite(values[i])) values[i] = NaN;
        } else {
          if (!Number.isFinite(values[i])) return reject(line, '300', 'value', fields[i], i + 3);
          if (values[i] < 0 && direction !== 'net') return reject(line, '300', 'negative-value', fields[i], i + 3);
          if (Math.abs(values[i]) > MAX_KWH) return reject(line, '300', 'too-large', fields[i], i + 3);
        }
      }
      if (Number.isNaN(values[i])) quality[i] = 'N';
    }
    const record = { minutes, values, quality: quality.join('') };
    const earlier = channel.days.get(day);
    if (earlier && !sameValues(earlier.values, values)) report('duplicate-day', line, { channel: channel.id, day });
    if (!earlier || open.updated >= updated.get(earlier)) {
      channel.days.set(day, record);
      updated.set(record, open.updated);
    }
  }

  const lines = text.split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    const row = splitLine(lines[i]);
    const line = i + 1;
    if (['400', '500', '900'].includes(row[0]) || !row.some(Boolean)) {
      if (row[0] === '400') {
        blameSuspect();
        readQualityRange(row, line);
      }
      continue;
    }
    closeDay();
    open = undefined;
    if (['200', '300'].includes(row[0])) clock ??= null;
    if (row[0] === '100') {
      readClock(row, line);
      stream = undefined;
      suspect = null;
    } else if (row[0] === '200') {
      stream = readChannel(row, line);
      suspect = null;
    } else if (row[0] === '250') {
      throw new InputError('nem13', { line });
    } else if (row[0] === '300') {
      blameSuspect();
      open = readDay(row, line);
    } else {
      // This may be a damaged 200 or 300 record. blameSuspect deals with what follows.
      report('unknown-record', line, { value: row[0].slice(0, 40) });
      suspect ??= { line, text: lines[i].trim() };
    }
  }
  closeDay();

  if (bad) throw new InputError('bad-line', bad);
  const found = [...channels.values()].filter((channel) => channel.days.size > 0);
  if (found.length === 0) throw new InputError('no-readings');
  const unknown = new Set(found.filter(({ direction, days }) =>
    direction !== 'other' && [...days.values()].every(({ quality }) => /^N*$/.test(quality))));
  for (const { line, empty, channel } of streams) {
    const details = { channel: channel.id, nmi: channel.nmi, suffix: channel.suffix };
    if (empty) report('channel-empty', line, details);
    else if (unknown.has(channel)) report('channel-unknown', line, details);
  }
  const converted = Number.isInteger(clock);
  const offset = converted ? clock : offsetMinutes;
  if (lastDay - firstDay + 1 > MAX_DAYS) {
    throw new InputError('too-long', { start: firstDay * DAY - offset, end: (lastDay + 1) * DAY - offset });
  }
  // Only a file from the converter has these, and in only one version.
  const times = converted ? [...reasons].filter((text) => text.startsWith(MARKER)) : [];
  const suggestedTimes = times.length === 1 ? readTimes(times[0]) : null;
  return { channels: found, offsetMinutes: offset, converted, issues: [...issues.values()], suggestedTimes };
}

// Every digit of a number, without an exponent.
function fullNumber(value) {
  const [digits, exponent] = String(value).split('e');
  if (exponent === undefined) return digits;
  const sign = digits.startsWith('-') ? '-' : '';
  const [whole, fraction = ''] = digits.replace('-', '').split('.');
  return exponent < 0
    ? `${sign}0.${'0'.repeat(-exponent - 1)}${whole}${fraction}`
    : `${sign}${whole}${fraction.padEnd(Number(exponent), '0')}`;
}

function clockMarker(offsetMinutes) {
  const size = Math.abs(offsetMinutes);
  const pad = (number) => String(number).padStart(2, '0');
  return `${MARKER}${offsetMinutes < 0 ? '-' : '+'}${pad(Math.floor(size / 60))}${pad(size % 60)}`;
}

const fieldOf = (letter) => (letter === UNKNOWN ? '' : letter); // as no letter of NEM12 stands for it

// Without any that are missing, estimated or substituted.
const isPlain = ({ values, quality }) => /^(A+|U+)$/.test(quality) && !values.some(Number.isNaN);

// `reason` is free text, or ''.
function writeDay(day, { values, quality }, reason) {
  const letters = [...quality].map((letter, i) => (Number.isNaN(values[i]) ? 'N' : letter));
  const numbers = letters.map((letter, i) => (letter === 'N' ? '0' : fullNumber(values[i])));
  const uniform = letters.every((letter) => letter === letters[0]);
  const lines = [`300,${dateText(day)},${numbers.join(',')},${uniform ? fieldOf(letters[0]) : 'V'},${reason && FREE_TEXT},${reason},,`];
  for (let first = 0; !uniform && first < letters.length;) {
    let next = first + 1;
    while (letters[next] === letters[first]) next++;
    lines.push(`400,${first + 1},${next},${fieldOf(letters[first])},,`);
    first = next;
  }
  return lines;
}

// `other` channels are left out: their unit is not known here, and nothing uses them. Days with
// nothing known are kept, because a day without a record can mean something else (section 4).
// suggestedTimes (label-times.js) goes with the first day that is all actual or all of unknown quality, if it fits.
export function writeNem12({ channels, offsetMinutes, suggestedTimes = null }) {
  const clean = (field) => field.replace(/[",\r\n]/g, ' ').trim();
  const written = channels.filter((channel) => channel.direction !== 'other');
  const suffixes = new Map(written.map(({ nmi }) => [nmi, new Set()]));
  for (const { nmi, suffix } of written) suffixes.get(nmi).add(suffix);
  const lines = [];
  let lastDay = 0;
  let reason = (suggestedTimes && writeTimes(suggestedTimes)) ?? '';
  for (const { nmi, suffix, serial, days } of written) {
    let length = null;
    for (const day of [...days.keys()].sort((a, b) => a - b)) {
      const record = days.get(day);
      if (record.minutes !== length) {
        length = record.minutes;
        lines.push(`200,${clean(nmi)},${clean([...suffixes.get(nmi)].join(''))},,${clean(suffix)},,${clean(serial)},KWH,${length},`);
      }
      const hasReason = reason !== '' && isPlain(record);
      lines.push(...writeDay(day, record, hasReason ? reason : ''));
      if (hasReason) reason = '';
      lastDay = Math.max(lastDay, day);
    }
  }
  // The file's creation time is the end of its data, so the same data always gives the same file.
  const header = `100,NEM12,${dateText(lastDay + 1)}0000,${clockMarker(offsetMinutes)},${MARKER}`;
  return [header, ...lines, '900', ''].join('\r\n');
}
