import test from 'node:test';
import assert from 'node:assert/strict';
import { readTable } from '../site/js/table.js';
import { refused } from './converter-data.js';

test('commas, semicolons and tabs are recognised', () => {
  for (const delimiter of [',', ';', '\t']) {
    const { delimiter: found, rows } = readTable(`a${delimiter}b\n1${delimiter}2\n`);
    assert.equal(found, delimiter);
    assert.deepEqual(rows, [['a', 'b'], ['1', '2']]);
  }
});

test('a decimal comma is not taken for the delimiter', () => {
  assert.deepEqual(readTable('01/07/2025 00:00;0,5;0,25\n01/07/2025 01:00;0,5;0,25').rows[0], ['01/07/2025 00:00', '0,5', '0,25']);
  assert.equal(readTable('01/07/2025;0,5').delimiter, ';');
});

test('quoted cells may contain delimiters, quotes and line breaks', () => {
  const { rows, lines } = readTable('"a, b", "say ""hi""" ,"x\r\ny\nz"\r\n""\n"","""",c\n1,5" pipe,2');
  assert.deepEqual(rows, [['a, b', 'say "hi"', 'x\r\ny\nz'], ['', '"', 'c'], ['1', '5" pipe', '2']]);
  assert.deepEqual(lines, [1, 5, 6]);
});

test('line numbers count blank lines, and every kind of line ending', () => {
  const { rows, lines } = readTable('\uFEFFa,b\r\n\r\n,\n1,2\r3,4\n');
  assert.deepEqual(rows, [['a', 'b'], ['1', '2'], ['3', '4']]);
  assert.deepEqual(lines, [1, 4, 5]);
});

test('empty cells at the end of a row are kept', () => {
  assert.deepEqual(readTable('a,b,\n"a",b,').rows, [['a', 'b', ''], ['a', 'b', '']]);
});

test('spreadsheets, binary files, empty files and open quotes are refused', () => {
  refused(() => readTable('PK\x03\x04\x14\x00\x06'), 'spreadsheet');
  const xls = Uint8Array.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0, 0]);
  refused(() => readTable(new TextDecoder().decode(xls)), 'spreadsheet');
  refused(() => readTable(String.fromCharCode(...xls)), 'spreadsheet');
  refused(() => readTable('a\x00,\x00b\x00'), 'not-text');
  for (const text of ['', '\uFEFF', ' \r\n,,\n""\n']) refused(() => readTable(text), 'empty-file');
  assert.deepEqual(refused(() => readTable('a,b\n\n1,"2\n3,4\n'), 'open-quote'), { line: 3 });
});

test('awkward text takes a reasonable time', () => {
  const started = performance.now();
  for (const text of ['"a"'.repeat(300000), '""'.repeat(300000), 'a"'.repeat(300000), ' '.repeat(600000) + 'a', '"\n1"\n'.repeat(100000)]) {
    readTable(text);
  }
  assert.ok(performance.now() - started < 4000);
});
