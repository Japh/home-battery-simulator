// The fields and boxes that every screen is made of.

import { el, unbroken } from './dom.js';

const describedBy = (...ids) => ids.filter(Boolean).join(' ') || null;

const errorText = (id, error) => error && el('p', { class: 'error', id: `${id}-error` }, el('span', null, unbroken(error)));
const hintText = (id, hint) => hint && el('span', { class: 'hint', id: `${id}-hint` }, hint);

export function textField({ id, label, hint, value, unit, before, error, note, big = false, wide = false, most = 20, input, change, blur = null, type = 'text', numeric = true }) {
  return el('div', { class: `field${big ? ' big' : ''}${error ? ' wrong' : note ? ' unsure' : ''}` },
    el('label', { for: id }, label), hintText(id, hint),
    el('div', { class: 'control' },
      before && el('span', { id: `${id}-before` }, before),
      el('input', {
        id, type, value, class: wide ? 'wide' : null, maxlength: type === 'text' ? most : null, autocomplete: 'off',
        inputmode: type === 'text' && numeric ? 'decimal' : null, 'aria-invalid': error ? 'true' : null,
        'aria-describedby': describedBy(before && `${id}-before`, unit && `${id}-unit`, hint && `${id}-hint`, note && `${id}-note`, error && `${id}-error`),
        input: (event) => input(event.target.value), change, blur
      }),
      unit && el('span', { id: `${id}-unit` }, unit)),
    note && el('p', { class: 'field-note', id: `${id}-note` }, note), errorText(id, error));
}

// Options are [value, name]. A value of null stands for "Choose".
export function selectField({ id, label, hint, value, options, error, choose, change }) {
  return el('div', { class: `field${error ? ' wrong' : ''}` },
    el('label', { for: id }, label), hintText(id, hint),
    el('div', { class: 'control' },
      el('select', {
        id, value: value === null ? '' : String(value), 'aria-invalid': error ? 'true' : null,
        'aria-describedby': describedBy(hint && `${id}-hint`, error && `${id}-error`),
        change: (event) => change(event.target.value === '' ? null : event.target.value)
      }, choose && el('option', { value: '' }, choose), options.map(([one, name]) => el('option', { value: String(one) }, name)))),
    // A list cannot wrap its value, so style.css shows it again below where there is little room for it.
    el('p', { class: 'chosen', 'aria-hidden': 'true' }, options.find(([one]) => String(one) === String(value))?.[1]),
    errorText(id, error));
}

// Options are [value, name, hint]. `big` is for a question that is a heading of its own, with its options side by side.
export function radioField({ id, legend, hint, value, options, error, big = false, change }) {
  return el('fieldset', {
    id, class: `field${big ? ' question' : ''}${error ? ' wrong' : ''}`, role: 'radiogroup', 'aria-labelledby': `${id}-legend`, 'aria-invalid': error ? 'true' : null,
    'aria-describedby': describedBy(hint && `${id}-hint`, error && `${id}-error`)
  }, el('legend', { id: `${id}-legend` }, legend), hintText(id, hint), errorText(id, error),
  el('div', { class: 'choices' }, options.map(([one, name, about]) =>
    option({ id: `${id}-${one}`, type: 'radio', name: id, checked: value === one, label: name, hint: about, change: () => change(one) }))));
}

function option({ id, type, name, checked, label, hint, change }) {
  return el('div', { class: 'option' },
    el('input', { id, type, name, checked, 'aria-describedby': hint ? `${id}-hint` : null, change: (event) => change(event.target.checked) }),
    el('label', { for: id }, label, hint && el('span', { class: 'hint', id: `${id}-hint` }, hint)));
}

// Options are { value, name, checked }. With a `fullName`, `name` is short for it.
export function checkboxField({ id, legend, hint, options, error, small = false, change }) {
  return el('fieldset', {
    id, class: `field${error ? ' wrong' : ''}`, 'aria-describedby': describedBy(hint && `${id}-hint`, error && `${id}-error`)
  }, el('legend', null, legend), hintText(id, hint), errorText(id, error),
  el('div', { class: small ? 'small-options' : 'choices' }, options.map(({ value, name, fullName, checked }) =>
    option({ id: `${id}-${value}`, type: 'checkbox', checked, label: fullName ? [el('span', { 'aria-hidden': 'true' }, name), el('span', { class: 'hidden-visually' }, fullName)] : name, change: (now) => change(value, now) }))));
}

export function tickField({ id, label, checked, error, change }) {
  return el('div', { class: `field${error ? ' wrong' : ''}` },
    el('div', { class: 'option' },
      el('input', { id, type: 'checkbox', checked, 'aria-invalid': error ? 'true' : null, 'aria-describedby': error ? `${id}-error` : null, change: (event) => change(event.target.checked) }),
      el('label', { for: id }, label)),
    errorText(id, error));
}

export const button = (text, click, { kind = '', id = null, ...rest } = {}) =>
  el('button', { type: 'button', class: `button ${kind}`.trim(), id, click, ...rest }, el('span', null, unbroken(text)));

// A choice between a few buttons, as [value, name]. Only one is pressed, or none.
export const choice = (label, options, value, change) => el('div', { class: 'choice', role: 'group', 'aria-label': label },
  options.map(([one, name]) => el('button', { type: 'button', 'aria-pressed': String(one === value), click: () => change(one) }, name)));

// Goes through views in time, of which `at` counts back from the latest, 0. `name` is what is on show. At either end the arrow stays,
// so that it keeps the focus, but does nothing. With one view there is only its name.
export function pager({ label, name, at, count, change }) {
  const arrow = (words, sign, to) => {
    const isEnd = to < 0 || to >= count;
    return el('button', { type: 'button', 'aria-label': words, 'aria-disabled': isEnd ? 'true' : null, click: () => !isEnd && change(to) }, el('span', { 'aria-hidden': 'true' }, sign));
  };
  return el('div', { class: 'pager', role: 'group', 'aria-label': label },
    count > 1 && arrow('Earlier', '‹', at + 1), el('span', { role: 'status' }, name), count > 1 && arrow('Later', '›', at - 1));
}

// The top of a part of an answer: its heading, what it is about, and controls beside them.
export const sectionHead = ({ title, id, about }, ...beside) => el('div', { class: 'head' },
  el('div', null, el('h2', { id: `${id}-title`, tabindex: '-1' }, title), about), beside);

export const disclosure = (id, summary, ...children) => el('details', { id }, el('summary', null, summary), el('div', { class: 'inside' }, children));

// Label and value rows.
export const facts = (rows) => el('dl', { class: 'facts' }, rows.map(([name, value]) => el('div', null, el('dt', null, unbroken(name)), el('dd', null, value))));

// A part of a screen with a heading of its own. `kind` is 'card' for a white box.
export const section = (id, title, { kind = null } = {}, ...contents) =>
  el('section', { id, class: kind, 'aria-labelledby': `${id}-title` }, el('h2', { id: `${id}-title`, tabindex: '-1' }, unbroken(title)), contents);

export const bullets = (items) => el('ul', null, items.map((item) => el('li', null, unbroken(item))));

// Tables turn into stacked rows on small screens, which removes their meaning unless the roles are written out.
// The first cell of each row is its heading. `stacked` is false for tables that scroll sideways instead.
export function table({ label, head, rows, foot = null, stacked = true, textual = [] }) {
  const cell = (content, i, isHead) => el(isHead || i === 0 ? 'th' : 'td', {
    role: isHead ? 'columnheader' : i === 0 ? 'rowheader' : 'cell', scope: isHead ? 'col' : i === 0 ? 'row' : null,
    class: textual.includes(i) ? 'textual' : null, 'data-label': stacked && !isHead && i > 0 ? head[i] : null
  }, content);
  const row = ({ cells, best }) => el('tr', { role: 'row', class: best ? 'best' : null }, cells.map((content, i) => cell(content, i, false)));
  const body = el('table', { role: 'table', 'aria-label': label, class: stacked ? 'stacked' : null },
    el('thead', { role: 'rowgroup' }, el('tr', { role: 'row' }, head.map((content, i) => cell(content, i, true)))),
    el('tbody', { role: 'rowgroup' }, rows.map((cells) => row(Array.isArray(cells) ? { cells } : cells))),
    foot && el('tfoot', { role: 'rowgroup' }, row({ cells: foot })));
  return stacked ? body : el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': label }, body);
}
