// What a file lacks, where that is too much for an answer.

import { drawnDays } from '../detail.js';
import { DAY, labelParts, timeZone, toLabel } from '../time.js';
import { el, svg, unbroken } from './dom.js';
import { rect } from './draw.js';
import { clockTime, dateRange, dateTime, duration, groupDigits, list, MONTHS, percent, shortMonth } from './format.js';
import { section } from './forms.js';
import { longestGaps, monthShares, periodLabels, sourceName } from './meter-entry.js';
import { gapLength } from './report-data.js';
import { hasGaps, yearPicture } from './year-picture.js';

const NAMED = 4; // gaps

const WHY = {
  'missing-data': 'A missing reading could be a day of heavy use or a day away from home. With this many missing, any figure here could be badly wrong.',
  'thin-months': 'What a home uses and what its solar makes change with the seasons. A year worked out without some of its months could be badly wrong.',
  'export-missing': 'Storing the solar power that a home would send to the grid is most of what a battery does. Without it in the file, any figure here would be a guess.'
};
export const whyNothingShown = (reasons) => reasons.map(({ code }) => WHY[code]).filter(Boolean);

// When a gap was. Whole days on the file's own clock or the home's are named as days, and anything else with its times.
export function gapDates({ start, end }, { offsetMinutes, zone }) {
  const { toLocal } = timeZone(zone);
  const local = [toLocal(start), toLocal(end)];
  const days = [[start + offsetMinutes, end + offsetMinutes], local].find((labels) => labels.every((label) => label % DAY === 0));
  if (days) return dateRange(...days);
  const isOneDay = Math.floor(local[0] / DAY) === Math.floor(local[1] / DAY);
  return `${dateTime(local[0])} to ${isOneDay ? clockTime(local[1] % DAY) : dateTime(local[1])}`;
}

// The longest gaps in words: { gaps, others }, with [when, how long] in `gaps`, and a sentence about all the rest or null.
export function describeGaps(exam) {
  const { gaps: all } = exam.coverage;
  const long = longestGaps(exam, NAMED);
  const minutes = ({ start, end }) => end - start;
  const longest = all.length === 1 ? ', the only gap' : all.length > 1 && minutes(long[0]) > minutes(long[1]) ? ', the longest gap' : '';
  const rest = all.length - long.length;
  return {
    gaps: long.map((gap, i) => [gapDates(gap, exam), `${gapLength(gap, exam.zone)}${i === 0 ? longest : ''}.`]),
    others: rest > 0 ? `There ${rest === 1 ? 'is 1 other gap' : `are ${groupDigits(rest)} other gaps`}, ${rest === 1 ? '' : 'each '}no longer than ${duration(minutes(long.at(-1)))}.` : null
  };
}

function monthList(shares) {
  return el('ul', { class: 'month-shares', 'aria-label': 'Share of the readings present in each month' }, shares.map((share, m) => {
    const isPoor = share < 0.9;
    return el('li', { class: isPoor ? 'poor-month' : null },
      el('span', { 'aria-hidden': 'true' }, shortMonth(m + 1)), el('span', { class: 'hidden-visually' }, `${MONTHS[m]}: `),
      svg('svg', { class: 'share', viewBox: '0 0 100 10', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' }, rect(0, 0, share * 100, 10, null)),
      el('strong', null, share > 0 && share < 0.01 ? '<1%' : percent(share)));
  }));
}

const pictures = new WeakMap(); // readings -> { zone, picture }

function pictureOf({ readings, coverage, zone }) {
  if (pictures.get(readings)?.zone !== zone) pictures.set(readings, { zone, picture: drawnDays(readings, { import: readings.import, export: readings.export }, coverage, zone) });
  return pictures.get(readings).picture;
}

// What to say under the heading. A month counts as poor below, with more than 10% missing.
export function describeCoverage(exam, isStriped) {
  const { gaps } = exam.coverage;
  const [start, end] = periodLabels(exam);
  const period = dateRange(start, end);
  // The months that the file starts or ends inside, but for those with so little that they are measured as whole ones.
  const isInside = (label) => { const { year, month } = labelParts(label); return label !== toLabel(year, month, 1); };
  const edges = [isInside(start) && start, isInside(end) && end - 1].filter((label) => label !== false).map((label) => labelParts(label).month)
    .filter((month, i, all) => !exam.quality.thinMonths.includes(month) && all.indexOf(month) === i);
  const isYears = labelParts(start).year !== labelParts(end - 1).year;
  return {
    title: gaps.length > 0 ? 'What is missing' : `What ${sourceName(exam)} has`,
    about: gaps.length > 0 ? `Each column is a day.${isStriped ? ' The striped parts have no readings.' : ''}`
      : `Each column is a day. Every reading from ${period} is there, but that is not enough of the year.`,
    months: `The share of readings present in each month${isYears ? ', with the same month of every year taken together' : ''}.${edges.length > 0 ? ` Of ${list(edges.map((month) => MONTHS[month - 1]))}, only the days in ${exam.isCut ? 'this period' : 'the file'} are counted.` : ''}`
  };
}

export function missingReport(exam) {
  if (exam.exportMissing) return null;
  const picture = pictureOf(exam);
  const isStriped = hasGaps(picture);
  const words = describeCoverage(exam, isStriped);
  const { gaps, others } = describeGaps(exam);
  const { toLocal } = timeZone(exam.zone);
  const labelled = longestGaps(exam, 20).map(({ start, end }) => ({ from: toLocal(start) / DAY - picture.first, to: toLocal(end) / DAY - picture.first, words: duration(end - start) }));
  const swatch = (name, text) => el('span', null, el('i', { class: `swatch ${name}` }), text);
  return section('missing', words.title, {},
    el('p', null, words.about),
    el('div', { class: 'card whole' },
      yearPicture({ picture, gaps: labelled, label: `Power bought and sent at every time of every day from ${dateRange(...periodLabels(exam))}. What is there of each month${gaps.length > 0 ? ' and the longest gaps are' : ' is'} listed below.` }),
      el('p', { class: 'key', 'aria-hidden': 'true' }, swatch('bought', 'Bought'), exam.perDay.export > 0 && swatch('sent', 'Sent'), isStriped && swatch('striped', 'No readings')),
      el('p', { class: 'small muted' }, words.months), monthList(monthShares(exam))),
    gaps.length > 0 && el('ul', { class: 'long-gaps', 'aria-label': 'The longest gaps' }, gaps.map(([when, length]) => el('li', null, el('strong', null, unbroken(when)), length))),
    others && el('p', { class: 'muted' }, others));
}
