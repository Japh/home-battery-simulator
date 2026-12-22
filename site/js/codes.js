// Every code that nem12.js and readings.js can produce, with the details each one carries.
// The page needs wording for each. `line` is always the first line concerned, counted from 1.
// `channel` is a channel id. `day` is a day number (docs/METHOD.md, section 2).

export const DATA_CODES = {
  // InputError codes.
  errors: [
    'bad-line', // { line, count (of bad lines), record (or null), reason, value, column (from 1, or null) }
    'clock-conflict', // { line }: joined files on different clocks, or records before the clock is stated
    'nem13', // { line }
    'no-readings', // {}: no 300 records
    'too-many-channels', // { line, limit }
    'too-long', // { start, end }: more than 20 years
    'nmi-needed', // { nmis }: the file has several and none was chosen
    'no-import', // {}: no import or net channel in use has a known value
    'export-unknown', // {}: no known export, and the user has not said why
    'export-missing', // {}: no known export, and the user says data is missing
    'net-with-others', // { channels }: net used together with import or export
    'role-not-allowed', // { channel, role }: such as import for a net channel
    'empty-period', // { start, end }: instants, with end at or before start
    'no-complete-readings' // { start, end, issues }
  ],
  // `reason` of a bad-line error.
  reasons: [
    'unknown-record', // not a known record, with a 300 or 400 record after it; value is the line's text
    'clock-marker', // 100: starts with HBSIM but the offset cannot be read
    'nmi', // 200: blank
    'suffix', // 200: blank
    'interval-length', // 200: not 5, 15, 30 or 60
    'no-200', // 300: nothing says which channel it belongs to
    'date', // 300
    'too-few-values', // 300: the row is shorter than the interval length requires
    'too-many-values', // 300: more numbers than the interval length allows
    'value', // 300: not a number
    'negative-value', // 300: on an import or export channel
    'too-large', // 300: more than 10,000 kWh in one interval, often a misplaced date
    'no-300', // 400: no day to apply it to
    'interval-range' // 400: first or last interval
  ],
  // `code` of an entry in `issues`.
  issues: [
    'unknown-record', // { line, count, value }: ignored, and ends the channel before it
    'unit-not-used', // { line, count, value, channel }: not an energy unit, so the channel is `other`
    'quality-unrecognised', // { line, count, value, channel }: treated as actual
    'quality-overlap', // { line, count, channel }: 400 records that overlap; the later is used
    'channel-empty', // { line, count, channel, nmi, suffix }: a 200 record with no 300 records
    'channel-unknown', // { line, count, channel, nmi, suffix }: no known value, so it counts as absent
    'duplicate-day', // { line, count, channel, day }: records for one day that differ
    'meters-added', // { count (of days), day, channels }: two meters with data on one day
    'identical-meters' // { count (of days), day, channels }: the same values twice, days not used
  ]
};
