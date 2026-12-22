// Time zone arithmetic. docs/METHOD.md, section 1.
// Instants are whole minutes since 1970-01-01 00:00 UTC. A "label" is a clock reading written as
// if it were UTC, in the same unit.

export const DAY = 1440;
const MINUTE_MS = 60000;
const BLOCK = 15; // Clocks change on a quarter hour, in every zone since 2012.

export function toLabel(year, month, day, minuteOfDay = 0) {
  return Date.UTC(year, month - 1, day) / MINUTE_MS + minuteOfDay;
}

// The calendar parts of a label. weekday 0 is Sunday; month is 1 to 12.
export function labelParts(label) {
  const date = new Date(label * MINUTE_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    weekday: date.getUTCDay(),
    minuteOfDay: date.getUTCHours() * 60 + date.getUTCMinutes()
  };
}

export function isTimeZone(name) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return typeof name === 'string' && name !== '';
  } catch {
    return false;
  }
}

const zones = new Map();

// { name, offsetAt, standardOffsetAt, toLocal, toStandard, fromLocal }. Offsets are minutes ahead of UTC.
export function timeZone(name) {
  if (!zones.has(name)) zones.set(name, createZone(name));
  return zones.get(name);
}

function createZone(name) {
  if (!isTimeZone(name)) throw new RangeError(`Unknown time zone: ${name}`);
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: name, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'
  });
  const blocks = new Map();
  const days = new Map(); // UTC day -> its offset, or null if the offset changes during it
  const standard = new Map();

  function lookUp(block) {
    let offset = blocks.get(block);
    if (offset === undefined) {
      const parts = {};
      for (const { type, value } of format.formatToParts(block * BLOCK * MINUTE_MS)) parts[type] = Number(value);
      offset = toLabel(parts.year, parts.month, parts.day, parts.hour * 60 + parts.minute) - block * BLOCK;
      blocks.set(block, offset);
    }
    return offset;
  }

  function offsetAt(instant) {
    const day = Math.floor(instant / DAY);
    let offset = days.get(day);
    if (offset === undefined) {
      const start = lookUp(day * DAY / BLOCK);
      offset = start === lookUp((day + 1) * DAY / BLOCK) ? start : null;
      days.set(day, offset);
    }
    return offset === null ? lookUp(Math.floor(instant / BLOCK)) : offset;
  }

  // Daylight saving always moves clocks ahead of standard time, so the smaller offset is standard.
  function standardOffsetAt(instant) {
    const { year } = labelParts(instant);
    if (!standard.has(year)) {
      standard.set(year, Math.min(offsetAt(toLabel(year, 1, 1)), offsetAt(toLabel(year, 7, 1))));
    }
    return standard.get(year);
  }

  return {
    name,
    offsetAt,
    standardOffsetAt,
    toLocal: (instant) => instant + offsetAt(instant),
    toStandard: (instant) => instant + standardOffsetAt(instant),
    // The instants at which local clocks show a label, earliest first: normally one, two when
    // clocks go back, none for a time skipped when they go forward.
    fromLocal(label) {
      const offsets = [offsetAt(label - DAY), offsetAt(label + DAY)];
      if (offsets[0] === offsets[1]) return [label - offsets[0]]; // no change nearby, the usual case
      return offsets
        .map((offset) => label - offset)
        .filter((instant) => instant + offsetAt(instant) === label)
        .sort((a, b) => a - b);
    }
  };
}
