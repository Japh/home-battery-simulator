// The meter data and what the person says about it: what still has to be asked, and what the file amounts to.
// docs/METHOD.md, sections 3, 4 and 9. Every problem is { id, text, link }, where id is the field's.

import { buildReadings, suggestRoles } from '../readings.js';
import { compareRecent, lastMonths } from '../recent.js';
import { calculate } from '../results.js';
import { DAY, labelParts, timeZone, toLabel } from '../time.js';
import { judge } from '../verdict.js';
import { clockTime, date, dateRange, kwh, lengths, middleCut, monthRange, percent } from './format.js';
import { ownClock } from './places.js';
import { dataErrorText } from './words.js';

const MOST_OF = 0.7; // of a channel's energy
export const PLAUSIBLE = 150; // kWh a day, as in docs/METHOD.md, section 10

export const WHOLE = 'all'; // the period that is all of the file
const PERIODS = [24, 12]; // the others, in months

// solarDate is the date that the answer about solar was given for. period is WHOLE, or the number of months chosen.
export const newChoices = () => ({ nmi: null, clock: null, roles: new Map(), noExport: null, solar: null, solarDate: null, period: WHOLE });

// An answer about one meter says nothing about another, and one about solar only fits the channels it was asked for.
export function chooseNmi(meter, nmi) {
  if (meter.nmi !== nmi) Object.assign(meter, { nmi, noExport: null, solar: null, period: WHOLE });
}

export function chooseRole(meter, channel, role) {
  meter.roles.set(channel, role);
  meter.solar = null;
}

// The shortest run of whole hours with most of the energy, as { from, to } in hours, or null if there is
// none. `hourly` has 24 totals. The run may go past midnight.
export function busiestHours(hourly, share = MOST_OF) {
  const total = hourly.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return null;
  for (let length = 1; length <= 24; length++) {
    let best = null;
    for (let from = 0; from < 24; from++) {
      let sum = 0;
      for (let i = 0; i < length; i++) sum += hourly[(from + i) % 24];
      if (sum >= total * share && (!best || sum > best.sum)) best = { from, sum };
    }
    if (best) return { from: best.from, to: (best.from + length) % 24, length };
  }
  return null;
}

const TRACE = 1e-6; // of the energy in a day; an hour with less has none

// The fewest hours with most of the energy, as a list like that of busiestHours(). Where hours without any come between those
// with some, each stretch of hours can have a run of its own, so that the hours between are not counted in.
export function busiestStretches(hourly, share = MOST_OF) {
  const total = hourly.reduce((sum, value) => sum + value, 0);
  const isOn = (hour) => hourly[hour % 24] > total * TRACE;
  const starts = hourly.flatMap((_, hour) => (isOn(hour) && !isOn(hour + 23) ? [hour] : []));
  if (starts.length < 2) return [busiestHours(hourly, share)].filter(Boolean);
  let most = [{ sum: 0, runs: [] }]; // the most that each number of hours holds, in the stretches so far
  for (const start of starts) {
    let size = 1;
    while (isOn(start + size)) size++;
    const next = [];
    most.forEach((before, count) => {
      for (let length = 0; length <= size; length++) {
        for (let from = start; from + length <= start + size; from++) {
          const sum = before.sum + Array.from({ length }, (_, i) => hourly[(from + i) % 24]).reduce((a, b) => a + b, 0);
          const run = { from: from % 24, to: (from + length) % 24, length };
          if (!next[count + length] || sum > next[count + length].sum) next[count + length] = { sum, runs: length > 0 ? [...before.runs, run] : before.runs };
        }
      }
    });
    most = next;
  }
  return most.find(({ sum }) => sum >= total * share).runs;
}

// "between 4 am and 6 am, and between 1 pm and 3 pm"
export function stretchesText(stretches) {
  const texts = stretches.map((one) => `between ${hoursText(one)}`);
  return texts.length < 2 ? texts.join('') : `${texts.slice(0, -1).join(', ')}, and ${texts.at(-1)}`;
}

export const hoursText = ({ from, to }) => `${clockTime(from * 60)} and ${clockTime(to * 60)}`;

const isNight = ({ from, length }) => Array.from({ length }, (_, i) => (from + i) % 24).every((hour) => hour >= 22 || hour < 7);

// What one channel recorded: { perDay, hourly, days }, with local hours. days has the days with data.
export function measureChannel({ days }, offsetMinutes, zoneName) {
  const { toLocal } = timeZone(zoneName);
  const hourly = new Array(24).fill(0);
  const withData = new Set();
  let total = 0;
  let known = 0; // minutes
  for (const [day, { minutes, values }] of days) {
    for (let i = 0; i < values.length; i++) {
      if (Number.isNaN(values[i])) continue;
      const size = Math.abs(values[i]);
      hourly[Math.floor(labelParts(toLocal(day * DAY - offsetMinutes + i * minutes)).minuteOfDay / 60)] += size;
      total += size;
      known += minutes;
      withData.add(day);
    }
  }
  return { perDay: known > 0 ? (total * DAY) / known : 0, hourly, days: withData };
}

const measured = new WeakMap(); // data -> { key, channels }

function measureAll(data, offsetMinutes, zone) {
  const key = `${offsetMinutes} ${zone}`;
  if (measured.get(data)?.key !== key) {
    const channels = new Map(data.channels.map((channel) => [channel.id, measureChannel(channel, offsetMinutes, zone)]));
    measured.set(data, { key, channels });
  }
  return measured.get(data).channels;
}

const isUsable = (channel, facts) => channel.direction !== 'other' && facts.get(channel.id).days.size > 0;

// Does the file have anything the simulator can use?
export const hasEnergy = (data) => data.channels.some(({ direction, days }) =>
  direction !== 'other' && [...days.values()].some(({ values }) => values.some((value) => !Number.isNaN(value))));

const bySuffix = (a, b) => a.suffix.slice(1).localeCompare(b.suffix.slice(1), 'en', { numeric: true }) || (a.suffix < b.suffix ? -1 : Number(a.suffix > b.suffix));

// Channel id -> role to start from, or null if the person has to say.
function startingRoles(data, channels, facts) {
  const suggested = suggestRoles(channels);
  const roles = new Map();
  for (const channel of [...channels].sort(bySuffix)) {
    const role = suggested.get(channel.id);
    const earlier = channels.filter(({ id }) => roles.has(id) && suggested.get(id) === role);
    // A new meter carries on from the one before it. Two in use together need explaining, as does a second flow.
    const together = (other) => [...facts.get(channel.id).days].filter((day) => facts.get(other.id).days.has(day)).length > 1;
    const unclear = !data.converted && role !== 'ignore' && earlier.some((other) => other.suffix !== channel.suffix || together(other));
    roles.set(channel.id, unclear ? null : role);
  }
  return roles;
}

export const ROLE_NAMES = new Map([
  ['import', 'Power bought from the grid'],
  ['export', 'Solar sent to the grid'],
  ['net', 'Both, with solar as minus'],
  ['net-reversed', 'Both, with solar as plus'],
  ['separate', 'Separate circuit, such as hot water'],
  ['ignore', 'Do not use']
]);

// Only the values of a net channel have a sign that can say which way the power went.
export const rolesFor = ({ direction }) => (direction === 'net' ? ['net', 'net-reversed', 'separate', 'ignore'] : ['import', 'export', 'separate', 'ignore']);

function describeChannels(data, meter, nmi, facts) {
  const channels = data.channels.filter((channel) => channel.nmi === nmi && isUsable(channel, facts));
  const start = startingRoles(data, channels, facts);
  const order = ({ direction }) => ['import', 'net', 'export'].indexOf(direction);
  return channels.sort((a, b) => order(a) - order(b) || bySuffix(a, b)).map((channel) => {
    const { perDay, hourly } = facts.get(channel.id);
    const twice = channels.filter(({ suffix }) => suffix === channel.suffix).length > 1;
    const name = channel.suffix + (twice ? `, meter ${channel.serial || 'without a number'}` : '');
    const hours = busiestHours(hourly);
    const night = channel.direction === 'import' && hours && isNight(hours)
      ? ` Mostly between ${hoursText(hours)}, which is common for hot water.` : '';
    return {
      id: channel.id, field: `channel-${data.channels.indexOf(channel)}`, name, hint: `${kwh(perDay)} a day.${night}`,
      options: rolesFor(channel), role: meter.roles.get(channel.id) ?? start.get(channel.id), isAsked: start.get(channel.id) === null || channel.direction === 'net'
    };
  });
}

const NO_PLAN = { clock: 'local', baseRate: 0, periods: [], exportRate: 0, supplyPerDay: 0 };
// judge() needs a quote before it can say that the data is good enough.
const NO_QUOTE = { price: 1, best: 'any', strategies: { any: { annualSavings: 0, gain: 0 } } };

function examine(data, { offsetMinutes, zone, ...choices }) {
  try {
    const { readings, coverage, issues } = buildReadings({ ...data, offsetMinutes }, choices);
    const { dataQuality, months } = calculate({ readings, coverage, plan: NO_PLAN, zone, quotes: [], efficiency: 1, ownUse: 0, reserve: 0, wear: 0 });
    const { kind, reasons } = judge(NO_QUOTE, dataQuality);
    const total = (list) => list.reduce((sum, value) => sum + value, 0);
    const days = total(readings.minutes) / DAY;
    return {
      readings, coverage, issues, quality: dataQuality, months, zone, offsetMinutes, isCut: Boolean(choices.endDate),
      perDay: { import: total(readings.import) / days, export: total(readings.export) / days },
      cannot: kind === 'cannot-say' ? reasons : null
    };
  } catch (error) {
    if (error.code === 'export-missing') return { cannot: judge(null, { exportMissing: true }).reasons, exportMissing: true };
    if (error.name !== 'InputError') throw error;
    return { error };
  }
}

const examined = new WeakMap(); // data -> [{ key, exam }], the latest first

function examineOnce(data, choices) {
  const key = JSON.stringify({ ...choices, roles: [...choices.roles] });
  const known = examined.get(data) ?? [];
  const found = known.find((one) => one.key === key) ?? { key, exam: { ...examine(data, choices), key } };
  examined.set(data, [found, ...known.filter((one) => one !== found)].slice(0, 6));
  return found.exam;
}

// The local midnight before an instant.
function midnightBefore(instant, zoneName) {
  const zone = timeZone(zoneName);
  const label = Math.floor(zone.toLocal(instant) / DAY) * DAY;
  return { label, instant: zone.fromLocal(label)[0] ?? instant };
}

// What the readings of an exam are taken from, for a sentence about them.
export const sourceName = ({ isCut = false }) => (isCut ? 'this period' : 'your file');

const recent = new WeakMap(); // an exam -> { periods, change }

// The periods to choose from, a Map of months to { start, end }, and how the last 12 months differ from those before.
function recentOf(exam) {
  if (!recent.has(exam)) {
    const periods = new Map(PERIODS.map((months) => [months, lastMonths(exam, exam.zone, months)]).filter(([, period]) => period !== null));
    recent.set(exam, { periods, change: periods.has(12) ? compareRecent(exam.readings, periods.get(12), exam.zone) : null });
  }
  return recent.get(exam);
}

// Everything about step 1 that follows from the file and the answers so far:
// { problems, nmis, askNmi, askClock, askChannels, channels, askExport, solar, solarAnswer, usesSolarStart,
//   solarRefused, exam, periods, period, used, change, sendsPower, separate }.
// exam is null until every question about the file has an answer. solar is the date asked about, and solarRefused
// whether there is no answer only because of what the person said about it. exam is about all of the file, and used about the
// period that everything after this step is worked out from: `period`, one of `periods` or WHOLE. change is from compareRecent().
export function checkMeterEntry(file, meter) {
  const nothing = {
    problems: [], nmis: [], askNmi: false, askClock: false, askChannels: false, channels: [], askExport: false,
    solar: null, solarAnswer: null, usesSolarStart: false, solarRefused: false, exam: null, periods: [], period: WHOLE, used: null, change: null, sendsPower: true, separate: 0
  };
  if (!file) return { ...nothing, problems: [{ id: 'choose-file', text: 'Choose a meter file.', link: 'Choose a meter file' }] };

  const { data } = file;
  const problems = [];
  const askClock = !data.converted && ownClock(meter.zone) !== null;
  const localOffset = timeZone(meter.zone).standardOffsetAt(0);
  const offsetMinutes = askClock && meter.clock === 'local' ? localOffset : data.offsetMinutes;
  const facts = measureAll(data, offsetMinutes, meter.zone);
  const usable = data.channels.filter((channel) => isUsable(channel, facts));
  const suggested = suggestRoles(usable);
  const nmis = [...new Set(usable.map(({ nmi }) => nmi))].map((nmi) => ({
    nmi, perDay: usable.reduce((sum, one) => (one.nmi === nmi && ['import', 'net'].includes(suggested.get(one.id)) ? sum + facts.get(one.id).perDay : sum), 0)
  }));
  const askNmi = nmis.length > 1;
  const nmi = askNmi ? meter.nmi : nmis[0].nmi;
  if (nmi === null) problems.push({ id: 'meter-nmi', text: 'Choose your meter.', link: 'Choose your meter' });
  if (askClock && meter.clock === null) problems.push({ id: 'meter-clock', text: 'Say which clock the file uses.', link: 'Say which clock the file uses' });

  const channels = nmi === null ? [] : describeChannels(data, meter, nmi, facts);
  for (const { field, name, role } of channels) {
    if (!role) problems.push({ id: field, text: `Say what channel ${name} measures.`, link: `Say what channel ${name} measures` });
  }
  const has = (...roles) => channels.some(({ role }) => roles.includes(role));
  const allSaid = nmi !== null && channels.every(({ role }) => role);
  if (allSaid && !has('import', 'net', 'net-reversed')) {
    const text = 'Choose at least one channel for power bought from the grid.';
    problems.push({ id: channels[0].field, text, link: 'Choose a channel for power bought' });
  }
  const askExport = allSaid && !has('export', 'net', 'net-reversed');
  if (askExport && meter.noExport === null) {
    problems.push({ id: 'meter-export', text: 'Say whether this home sends solar to the grid.', link: 'Say whether this home sends solar to the grid' });
  }

  const found = {
    ...nothing, problems, nmis, askNmi, askClock, channels, askExport, separate: channels.filter(({ role }) => role === 'separate').length,
    askChannels: !data.converted && channels.some(({ isAsked }) => isAsked)
  };
  if (askExport && meter.noExport === 'none') found.sendsPower = false;
  if (problems.length > 0) return found;

  const choices = {
    offsetMinutes, zone: meter.zone, nmi, roles: new Map(channels.map(({ id, role }) => [id, role])),
    noExport: askExport ? meter.noExport : null, startDate: null
  };
  let exam = examineOnce(data, choices);
  const late = exam.coverage?.exportStartsLate ?? null;
  if (late !== null) {
    const { label, instant } = midnightBefore(late, meter.zone);
    found.solar = date(label);
    found.solarAnswer = meter.solarDate === found.solar ? meter.solar : null;
    if (found.solarAnswer === null) {
      const text = `Say whether solar was installed around ${found.solar}.`;
      problems.push({ id: 'meter-solar', text, link: text.slice(0, -1) });
      return found;
    }
    if (found.solarAnswer === 'yes') {
      const whole = exam;
      exam = examineOnce(data, { ...choices, startDate: instant });
      found.usesSolarStart = true;
      found.solarRefused = !whole.cannot && Boolean(exam.cannot);
    }
  }
  if (exam.error) {
    const { title, text } = dataErrorText(exam.error);
    problems.push({ id: 'meter-message', text: `${title} ${text}`.trim(), link: title.replace(/\.$/, '') });
    return found;
  }
  Object.assign(found, { exam, used: exam });
  if (exam.readings) {
    const { periods, change } = recentOf(exam);
    Object.assign(found, { periods: [...periods.keys()], change });
    const months = periods.get(meter.period);
    if (months) Object.assign(found, { period: meter.period, used: examineOnce(data, { ...choices, startDate: months.start, endDate: months.end }) });
  }
  if (!exam.exportMissing) found.sendsPower = exam.perDay.export > 0;
  return found;
}

// The start and end of the period as labels to show, each on the file's own clock if one of its days begins then, or else on
// the home's if one of those does. Only the start is on the home's day after choosing when solar was installed.
export function periodLabels({ coverage: { start, end }, offsetMinutes, zone }) {
  const { toLocal } = timeZone(zone);
  const clocks = [(at) => at + offsetMinutes, toLocal];
  const usual = clocks.find((clock) => clock(start) % DAY === 0) ?? toLocal;
  return [start, end].map((at) => (clocks.find((clock) => clock(at) % DAY === 0) ?? usual)(at));
}

export const lengthsOf = ({ minutes }) => [...new Set(minutes)].sort((a, b) => a - b);

export function describeReadings(exam) {
  return `${dateRange(...periodLabels(exam), { short: true })}, every ${lengths(lengthsOf(exam.readings))}`;
}

// For the button at the top of the answer.
export const meterInShort = (name, exam) => [middleCut(name, 20), exam?.readings && monthRange(...periodLabels(exam))].filter(Boolean).join(', ');

export function missingText({ quality: { missingMinutes, periodMinutes } }) {
  return missingMinutes === 0 ? 'None' : percent(missingMinutes / periodMinutes);
}

// The parts of a stretch of time in each local month, as { month, minutes }. An hour before the `first` label or after the `last`,
// where the days of the file are on another clock, belongs to the month next to it.
function splitByMonth(start, end, zone, [first, last]) {
  const parts = [];
  for (let at = start; at < end;) {
    const label = zone.toLocal(at);
    const { year, month } = labelParts(label);
    const next = toLabel(year, month + 1, 1);
    const until = Math.min(end, Math.max(at + 1, zone.fromLocal(next)[0] ?? next - zone.offsetAt(at)));
    parts.push({ month: labelParts(Math.min(Math.max(label, first), last - 1)).month, minutes: until - at });
    at = until;
  }
  return parts;
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// For each calendar month, the share of its readings that are there. A month with too little data to use
// is measured against the whole month, so that one good day does not look like a complete month.
export function monthShares(exam) {
  const { coverage, quality } = exam;
  const zone = timeZone(exam.zone);
  const period = periodLabels(exam);
  const expected = new Array(12).fill(0);
  const missing = new Array(12).fill(0);
  for (const { month, minutes } of splitByMonth(coverage.start, coverage.end, zone, period)) expected[month - 1] += minutes;
  for (const gap of coverage.gaps) for (const { month, minutes } of splitByMonth(gap.start, gap.end, zone, period)) missing[month - 1] += minutes;
  return expected.map((minutes, m) => {
    const whole = quality.thinMonths.includes(m + 1) ? Math.max(minutes, MONTH_DAYS[m] * DAY) : minutes;
    return (minutes - missing[m]) / whole;
  });
}

export const longestGaps = ({ coverage }, most = 5) => [...coverage.gaps].sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start).slice(0, most);
