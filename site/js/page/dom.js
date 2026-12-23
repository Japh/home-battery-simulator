// Building the page from its state. Text always goes in as text, never as HTML.
//
// Every part of the page is built afresh from the state after each change, and patch() makes the page the
// same while keeping the elements that are already there, with their focus, cursor and open or closed state.

const PROPERTIES = ['value', 'checked'];
const SVG = 'http://www.w3.org/2000/svg';

function create(node, props, children) {
  node.handlers = {};
  node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false && child !== ''));
  for (const [name, value] of Object.entries(props ?? {})) {
    if (typeof value === 'function') {
      node.handlers[name] = value;
    } else if (PROPERTIES.includes(name)) {
      node[name] = value;
    } else if (value !== null && value !== undefined && value !== false) {
      node.setAttribute(name, value === true ? '' : value);
    }
  }
  listen(node);
  return node;
}

// el('button', { type: 'button', click: () => ... }, 'Text'). A function is a handler for the event of its name,
// except `draw`, which charts.js uses.
export const el = (tag, props, ...children) => create(document.createElement(tag), props, children);
export const svg = (tag, props, ...children) => create(document.createElementNS(SVG, tag), props, children);

// Removing a field that has the focus makes the browser send its last events at once. The state behind it is
// already gone by then, and a second fill() inside the first would undo it.
let isFilling = false;

function handle(event) {
  if (isFilling) return;
  event.currentTarget.handlers[event.type]?.(event);
}

function listen(node) {
  for (const type of Object.keys(node.handlers)) if (type !== 'draw') node.addEventListener(type, handle); // adding it again does nothing
}

const isSame = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.id ?? '') === (b.id ?? '') && a.type === b.type;

function patch(old, fresh) {
  if (old.nodeType === Node.TEXT_NODE) {
    if (old.data !== fresh.data) old.data = fresh.data;
    return;
  }
  for (const { name } of [...old.attributes]) {
    // Whether a disclosure is open is up to the person.
    if (!fresh.hasAttribute(name) && !(name === 'open' && old.nodeName === 'DETAILS') && name !== 'style') old.removeAttribute(name);
  }
  for (const { name, value } of [...fresh.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  old.handlers = fresh.handlers ?? {};
  listen(old);
  if (old.handlers.draw) return; // its contents are drawn afterwards
  // Read first: a list loses its value when the options that are new move out of it.
  const wanted = PROPERTIES.filter((name) => name in fresh && old.nodeName !== 'OPTION' && old.nodeName !== 'LI').map((name) => [name, fresh[name]]);
  patchChildren(old, [...fresh.childNodes]);
  for (const [name, value] of wanted) if (old[name] !== value) old[name] = value;
}

function patchChildren(parent, fresh) {
  const left = [...parent.childNodes];
  const kept = fresh.map((node) => {
    const index = left.findIndex((old) => isSame(old, node));
    return index < 0 ? node : left.splice(index, 1)[0];
  });
  for (const node of left) node.remove();
  kept.forEach((node, i) => {
    // Moving an element would take the focus away from it.
    if (parent.childNodes[i] !== node) parent.insertBefore(node, parent.childNodes[i] ?? null);
    if (node !== fresh[i]) patch(node, fresh[i]);
  });
}

export function fill(parent, ...children) {
  isFilling = true;
  try {
    patchChildren(parent, children.flat(Infinity).filter(Boolean).map((child) => (typeof child === 'string' ? document.createTextNode(child) : child)));
  } finally {
    isFilling = false;
  }
}

// Keeps "10-year" and "Quote 1" on one line, but not a long number in a name someone typed.
export function unbroken(text) {
  return text.split(/(\d{1,2}(?:\.\d{1,2})?-year|\bquote \d{1,3}\b)/i).map((part, i) => (i % 2 ? el('span', { class: 'nowrap' }, part) : part));
}

// Moves the focus to a field, or into a group of them, opening whatever hides it.
export function focusOn(id) {
  const target = document.getElementById(id);
  if (!target) return false;
  for (let box = target.closest('details'); box; box = box.parentElement.closest('details')) box.open = true;
  const inner = target.matches('fieldset') ? target.querySelector('input:checked, input, select') : null;
  (inner ?? target).focus();
  return true;
}

// Goes to a heading further down or up the page, with it at the top.
export function jumpTo(id) {
  const target = document.getElementById(id);
  target.scrollIntoView();
  target.focus({ preventScroll: true });
}
