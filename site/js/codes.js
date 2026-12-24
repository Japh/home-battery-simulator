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
    'quality-unrecognised', // { line, count, value, channel }: whether they are estimates is not known
    'quality-overlap', // { line, count, channel }: 400 records that overlap; the later is used
    'channel-empty', // { line, count, channel, nmi, suffix }: a 200 record with no 300 records
    'channel-unknown', // { line, count, channel, nmi, suffix }: no known value, so it counts as absent
    'duplicate-day', // { line, count, channel, day }: records for one day that differ
    'meters-added', // { count (of days), day, channels }: two meters with data on one day
    'identical-meters' // { count (of days), day, channels }: the same values twice, days not used
  ]
};

// Every code that table.js, convert.js and aurora.js can produce. `line` is the first line of the
// user's file concerned, right even if cells contain line breaks. `column` is counted from 1.
export const CONVERTER_CODES = {
  // InputError codes.
  errors: [
    'spreadsheet', // {}: xlsx, xls or ods; it can be saved as CSV
    'not-text', // {}: other binary content
    'empty-file', // {}
    'open-quote', // { line }: a quoted cell that never ends
    'mapping-incomplete', // { field }: a part of the mapping is not chosen yet
    'bad-heading', // { line, column, value }: a wide column whose heading is not a time
    'types-unassigned', // { types }: texts in the type column without a role
    'bad-row', // { line, count (of bad rows), reason, value, column (or null) }
    'no-rows', // {}: only headings, or no row is a reading that is in use
    'no-times', // { line }: the rows have dates without times, as with daily totals
    'too-many-types', // { count, limit }: in use at once
    'interval-length', // { line, minutes (the shortest step found, or null) }: not 5, 15, 30 or 60
    'type-lengths', // { line, type, minutes, others }: a type with longer intervals than the others in its flow
    'duplicate-differs', // { line, otherLine, count }: two rows for one time and type, with different values
    'misaligned', // { line, count, minutes }: readings that do not start on a whole interval
    'too-long' // { start, end }: more than 20 years
  ],
  // `reason` of a bad-row error.
  reasons: [
    'date',
    'time',
    'value', // not a number
    'negative-value', // in an import or export column
    'too-large' // more than 10,000 kWh in one interval
  ],
  // `code` of an entry in `issues`. All have { line, count (of rows) }, except the last.
  issues: [
    'extra-cells', // values beyond the last column in some rows, so a number may have been split at a comma
    'quality-unrecognised', // { value }: whether they are estimates is not known
    'duplicate', // the same row again, dropped
    'repeated-hour', // the hour when clocks go back, without one row for each time it happens: unknown
    'skipped-hour', // a value for the hour that clocks skip: ignored
    'negative-export', // { column }: an export column with only negative numbers, read without the sign
    'length-changed', // readings that may be of either of two interval lengths: unknown
    'type-missing', // readings of a flow with one of its types or columns missing: unknown
    'partial-types', // { types }: intervals counted without any of these, as they do not cover the whole flow
    'date-unclear', // Aurora files with UTC dates: rows that may be for either of two days: unknown
    'implausible-energy' // { flow, perDay }: more than 150 kWh a day on average over the known readings
  ],
  // Names in `questions` from suggestMapping: what the user must choose or confirm.
  questions: [
    'dateColumn', // not found
    'timeColumn', // not found
    'dateOrder', // day first and month first both fit
    'timeMarks', // start or end of the interval
    'clock',
    'energy', // which column is what, or which way a single column of numbers goes
    'runningTotal', // with 'energy': a chosen column looks like a running total, of a meter or of each day
    'roles', // some types have no role yet, or the guess may be wrong
    'decimal', // whether a comma, as in 1,234, separates thousands or decimals
    'unit',
    'quality' // a column may hold it, but its values are not known
  ]
};
