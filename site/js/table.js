// Delimited text to rows of cells. docs/METHOD.md, section 10. Codes are listed in codes.js.

import { InputError } from './errors.js';

const SAMPLE = 20000; // characters, enough to tell what a file is
// The first bytes of zip files (xlsx, ods) and of xls files, the latter read as UTF-8 or as Latin-1.
const SPREADSHEET = /^(PK\x03\x04|\uFFFD\uFFFD\x11|\xD0\xCF\x11\xE0)/;
const LINE_END = /\r\n|\n|\r/g;

// Commas can also be decimal commas, at most one in each semicolon separated value. So on a tie
// the comma is not the delimiter.
function findDelimiter(text) {
  const plain = text.slice(0, SAMPLE).split('"').filter((_, i) => i % 2 === 0).join('');
  const count = (delimiter) => plain.split(delimiter).length;
  return ['\t', ';', ','].reduce((best, next) => (count(next) > count(best) ? next : best));
}

// Reads the row that starts at `position` and has at least one quote in its first line.
function readQuotedRow(text, position, delimiter, line) {
  const cells = [];
  for (;;) {
    while (text[position] === ' ') position++;
    const parts = []; // of a quoted cell, between the pairs of quotes that stand for one quote
    while (text[position] === '"') {
      const close = text.indexOf('"', position + 1);
      if (close < 0) throw new InputError('open-quote', { line });
      parts.push(text.slice(position + 1, close));
      position = close + 1;
    }
    const rest = position;
    while (position < text.length && !`${delimiter}\r\n`.includes(text[position])) position++;
    cells.push((parts.join('"') + text.slice(rest, position)).trim());
    if (text[position] !== delimiter) return { cells, end: position };
    position++;
  }
}

// { delimiter, rows, lines }: cells without surrounding spaces, and the line each row starts on,
// counted from 1. Rows with nothing in them are left out.
export function readTable(input) {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  if (SPREADSHEET.test(text)) throw new InputError('spreadsheet');
  if (/[\x00-\x08\x0E-\x1F]/.test(text.slice(0, SAMPLE))) throw new InputError('not-text');
  const delimiter = findDelimiter(text);
  const rows = [];
  const lines = [];
  let line = 1;
  let position = 0;
  while (position < text.length) {
    LINE_END.lastIndex = position;
    let end = LINE_END.exec(text)?.index ?? text.length;
    const plain = text.slice(position, end);
    let cells;
    let height = 1;
    if (plain.includes('"')) {
      ({ cells, end } = readQuotedRow(text, position, delimiter, line));
      height += text.slice(position, end).match(LINE_END)?.length ?? 0;
    } else {
      cells = plain.split(delimiter).map((cell) => cell.trim());
    }
    if (cells.some(Boolean)) {
      rows.push(cells);
      lines.push(line);
    }
    line += height;
    position = end + (text.startsWith('\r\n', end) ? 2 : 1);
  }
  if (rows.length === 0) throw new InputError('empty-file');
  return { delimiter, rows, lines };
}
