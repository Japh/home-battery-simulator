import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONVERTER_CODES, DATA_CODES } from '../site/js/codes.js';
import { KIND_NAMES, WAYS } from '../site/js/page/verdict-words.js';
import { cannotSayText, converterErrorText, dataErrorText, dataIssueText, refusedText, severalFiles, WORDS } from '../site/js/page/words.js';

const read = (name) => readFileSync(new URL(`../site/js/${name}.js`, import.meta.url), 'utf8');
const found = (text, pattern) => [...new Set([...text.matchAll(pattern)].map(([, code]) => code))];
const PLAN = found(read('plan'), /(?:code: |report\()'([a-z-]+)'/g);
const THROWN = found(['plan', 'battery', 'results'].map(read).join(), /InputError\('([a-z-]+)'/g);
const REPORTED = found(read('results'), /code: '([a-z-]+)'/g);
const REASONS = found(read('verdict'), /code: '([a-z-]+)'/g);
const DOUBTS = found(read('page/convert-entry').split('fileDoubt(')[1].split('\n}')[0], /'(no-[a-z]+)'/g);

// Details that any code may carry.
const DETAILS = {
  line: 1200, otherLine: 1300, count: 2, value: '“x”', column: 3, reason: 'date', limit: 20, nmis: ['1', '2'], channels: ['a'], channel: 'a', suffix: 'E1',
  types: ['Peak', ''], type: 'Peak', minutes: 30, others: 15, flow: 'import', perDay: 200, share: 0.05, months: [6, 7], period: 'June', field: 'clock', start: 0, end: 1,
  problems: [{ code: 'rate-invalid' }], role: 'import', nmi: '1', day: 1
};

test('every code has wording, whole sentences without gaps', () => {
  const sets = [
    ['DATA_ERRORS', DATA_CODES.errors], ['DATA_REASONS', DATA_CODES.reasons], ['DATA_ISSUES', DATA_CODES.issues],
    ['CONVERTER_ERRORS', CONVERTER_CODES.errors], ['CONVERTER_REASONS', CONVERTER_CODES.reasons], ['CONVERTER_ISSUES', CONVERTER_CODES.issues],
    ['QUESTIONS', CONVERTER_CODES.questions], ['PLAN_PROBLEMS', PLAN], ['CALCULATION_ERRORS', THROWN], ['CALCULATION_ISSUES', REPORTED],
    ['FILE_DOUBTS', DOUBTS], ['CANNOT_SAY', REASONS], ['TREAT_WITH_CARE', REASONS]
  ];
  for (const [name, codes] of sets) {
    assert.ok(codes.length > 1, `no codes were found for ${name}`);
    assert.deepEqual(Object.keys(WORDS[name]).sort(), [...codes].sort(), name);
    for (const code of codes) {
      for (const count of [1, 2]) {
        const words = WORDS[name][code]({ ...DETAILS, count });
        const text = typeof words === 'string' ? words : `${words.title} ${words.text}`;
        assert.match(text, /^[A-Z0-9“].*\.$/s, `${name} ${code}`);
        assert.doesNotMatch(text, /undefined|null|NaN|\[object/, `${name} ${code}`);
        assert.doesNotMatch(text, /\b1 (lines|days|rows|readings|times)\b/, `${name} ${code}`);
      }
    }
  }
});

test('every way to run the battery and every verdict has a name', () => {
  assert.deepEqual(Object.keys(WAYS).sort(), found(read('plan') + read('battery'), /'(any|highest|above-lowest|grid|grid-above-lowest)'/g).sort());
  for (const { name, how, about } of Object.values(WAYS)) assert.ok(name && how && about);
  const kinds = found(read('verdict'), /'(cannot-say|too-close|pays-back|does-not-[a-z-]+)'/g).filter((kind) => kind !== 'cannot-say');
  assert.deepEqual(Object.keys(KIND_NAMES).sort(), kinds.sort());
});

test('names of built-in properties are not mistaken for codes', () => {
  assert.match(dataErrorText({ code: 'constructor', details: {} }).title, /Something went wrong/);
  assert.match(refusedText({ code: 'toString' }, 'a.csv').title, /Something went wrong/);
  assert.match(converterErrorText({ code: null }), /Something went wrong/);
  assert.equal(dataIssueText({ code: '__proto__' }), '');
});

test('zip files are told apart from spreadsheets by their names', () => {
  assert.match(refusedText({ code: 'spreadsheet' }, 'meter.XLSX').title, /spreadsheet/);
  assert.match(refusedText({ code: 'spreadsheet' }, 'meter.zip').text, /zip file/);
});

test('a share just over the limit is not shown as the limit', () => {
  assert.match(cannotSayText({ code: 'missing-data', share: 0.103 }, 'June'), /^Just over 10% of the readings from June/);
  assert.match(cannotSayText({ code: 'missing-data', share: 0.19 }, 'June'), /^19%/);
});

test('a file that cannot be used has its own words and a next step, and an unknown error a true one', () => {
  const refused = (code, name = 'usage.csv') => refusedText({ code, details: DETAILS }, name);
  assert.ok(refused('spreadsheet', 'usage.xlsx').isSpreadsheet);
  assert.ok(refused('not-text', 'usage.xls').isSpreadsheet);
  for (const words of [refused('spreadsheet', 'usage.zip'), refused('empty-file'), refused('not-interval-data'), refused('never-heard-of'), severalFiles()]) {
    assert.ok(!words.isSpreadsheet);
    assert.match(words.title, /\.$/);
    assert.match(words.text, /(Choose|Ask|Try|ask) /);
  }
});
