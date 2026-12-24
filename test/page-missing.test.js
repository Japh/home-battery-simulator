import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate } from '../site/js/results.js';
import { judge } from '../site/js/verdict.js';
import { describeCoverage, describeGaps, gapDates, whyNothingShown } from '../site/js/page/missing.js';
import { monthShares } from '../site/js/page/meter-entry.js';
import { placeGaps } from '../site/js/page/year-picture.js';
import { fullCoverage, hourlyReadings, keep, PLAIN, planOf, utc } from './helpers.js';

const plain = (text) => text?.replaceAll('\u00A0', ' ') ?? null;
const HOUR = 60;

// What is known of a file with hourly readings, but for those that `test` leaves out.
function examOf(from, to, test = () => true, zone = 'UTC', offsetMinutes = 0) {
  const readings = keep(hourlyReadings(from, to, () => ({ 8: 1, 18: 1 }), () => ({ 12: 1 })), test);
  const coverage = fullCoverage(readings);
  Object.assign(coverage, { start: utc(from), end: utc(to), missingMinutes: 0 });
  let last = coverage.start;
  for (const start of [...readings.start, coverage.end]) {
    if (start > last) coverage.gaps.push({ start: last, end: start });
    coverage.missingMinutes += Math.max(start - last, 0);
    last = start + HOUR;
  }
  const { dataQuality } = calculate({ readings, coverage, plan: planOf(0.3), zone, quotes: [], efficiency: 1, ...PLAIN, wear: 0 });
  return { readings, coverage, quality: dataQuality, zone, offsetMinutes };
}
const between = (from, to) => (date) => date < new Date(from) || date >= new Date(to);

test('gaps are named by their days, with the longest marked only if it is', () => {
  const exam = examOf('2025-01-01', '2026-01-01', (date) => between('2025-03-03', '2025-05-15')(date) && between('2025-06-12', '2025-07-10')(date));
  assert.deepEqual(describeGaps(exam), { gaps: [['3 March to 14 May 2025', '73 days, the longest gap.'], ['12 June to 9 July 2025', '28 days.']], others: null });
  const same = examOf('2025-01-01', '2026-01-01', (date) => between('2025-03-03', '2025-05-15')(date) && between('2025-08-03', '2025-10-15')(date));
  assert.deepEqual(describeGaps(same).gaps.map(([, length]) => length), ['73 days.', '73 days.']);
  assert.deepEqual(describeGaps(examOf('2025-01-01', '2026-01-01', between('2025-03-03T05:00Z', '2025-03-03T09:00Z'))).gaps.map((texts) => texts.map(plain)), [['3 Mar 2025, 5 am to 9 am', '4 hours, the only gap.']]);
  const daily = describeGaps(examOf('2025-01-01', '2026-01-01', (date) => date.getUTCDate() % 7 !== 0));
  assert.equal(daily.gaps.length, 4);
  assert.equal(daily.others, 'There are 44 other gaps, each no longer than 1 day.');
});

test('a gap of whole days is named so on the clock of the file or of the home', () => {
  const start = utc('2025-01-09T14:00Z'); // midnight on UTC+10, and 1 am in Hobart
  const home = { offsetMinutes: 600, zone: 'Australia/Hobart' };
  assert.equal(gapDates({ start, end: start + 3 * 1440 }, home), '10 January to 12 January 2025');
  assert.equal(gapDates({ start: start - 60, end: start - 60 + 1440 }, home), '10 January 2025');
  assert.match(plain(gapDates({ start, end: start + 90 }, home)), /^10 Jan 2025, 1 am to 2:30 am$/);
});

test('what is said over the picture fits a file with gaps, a short one and one of several years', () => {
  const gaps = examOf('2025-01-01', '2026-01-01', between('2025-03-03', '2025-05-15'));
  assert.deepEqual(describeCoverage(gaps, true), { title: 'What is missing', about: 'Each column is a day. The striped parts have no readings.', months: 'The share of readings present in each month.' });
  const short = examOf('2025-01-01', '2025-03-01');
  assert.deepEqual(describeCoverage(short, false), {
    title: 'What your file has', about: 'Each column is a day. Every reading from 1 January to 28 February 2025 is there, but that is not enough of the year.', months: 'The share of readings present in each month.'
  });
  assert.deepEqual(monthShares(short), [1, 1, ...new Array(10).fill(0)]);
  assert.match(describeCoverage(examOf('2025-01-20', '2025-03-21'), false).months, /month\. Of January and March, only the days in the file are counted\.$/);
  assert.match(describeCoverage(examOf('2025-01-28', '2025-04-10'), false).months, /month\. Of April, only the days/); // four days of January are measured against all of it
  assert.doesNotMatch(describeCoverage(examOf('2025-01-28', '2025-04-01'), false).months, /only the days/);
  assert.match(describeCoverage(examOf('2023-01-01', '2026-01-01', between('2023-03-03', '2023-12-15')), true).months, /, with the same month of every year taken together\.$/);
});

test('every reason for having no answer says why no savings are shown', () => {
  const reasons = (exam) => whyNothingShown(judge(null, exam).reasons).map((text) => text.slice(0, 20));
  const quality = { periodMinutes: 1000, missingMinutes: 0, intervals: 10, estimatedIntervals: 0, thinMonths: [] };
  assert.deepEqual(reasons({ exportMissing: true }), ['Storing the solar po']);
  assert.deepEqual(reasons({ ...quality, missingMinutes: 200 }), ['A missing reading co']);
  assert.deepEqual(reasons({ ...quality, thinMonths: [1, 2] }), ['What a home uses and']); // nothing is said about missing readings
  assert.equal(reasons({ ...quality, missingMinutes: 200, thinMonths: [1, 2] }).length, 2);
});

test('only gaps with room for it have a label', () => {
  const gaps = [{ from: 61, to: 134, words: '73 days' }, { from: 162, to: 190, words: '28 days' }, { from: 200, to: 203, words: '3 days' }, { from: -5, to: 40, words: '45 days' }];
  assert.deepEqual(placeGaps(gaps, 365, 1100).map(({ words }) => words), ['73 days', '28 days', '45 days']);
  assert.deepEqual(placeGaps(gaps, 365, 260).map(({ words }) => words), []);
  for (const { start, end, size } of placeGaps(gaps, 365, 700)) assert.ok(start >= 0 && end <= 700 && end - start > size);
});

test('the hour after the last day of the file, on the clock of the home, is not another month', () => {
  // From midnight in Hobart, when solar was installed, to midnight on the clock of the file, UTC+10.
  const [from, to] = ['2025-10-14T13:00Z', '2025-12-31T14:00Z'];
  const exam = examOf('2025-10-14', '2026-01-01', (date) => date >= new Date(from) && date < new Date(to), 'Australia/Hobart', 600);
  Object.assign(exam.coverage, { start: utc(from), end: utc(to), gaps: [], missingMinutes: 0 });
  assert.equal(describeCoverage(exam, false).about, 'Each column is a day. Every reading from 15 October to 31 December 2025 is there, but that is not enough of the year.');
  assert.equal(describeCoverage(exam, false).months, 'The share of readings present in each month. Of October, only the days in the file are counted.');
  assert.deepEqual(monthShares(exam), [...new Array(9).fill(0), 1, 1, 1]);
});
