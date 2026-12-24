// As much of a page as building a screen from its state needs: elements, attributes, and lists that choose an option the way
// a browser does, also while options are moved in and out. There is no layout, and events only reach the element itself.

class FakeNode {
  parentNode = null;
  childNodes = [];

  get parentElement() { return this.parentNode; }
  remove() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.childNodes;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }
  insertBefore(node, before) {
    node.remove();
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
    node.parentNode = this;
  }
  replaceChildren(...nodes) {
    for (const node of [...this.childNodes]) node.remove();
    this.append(...nodes);
  }
  append(...nodes) { for (const node of nodes) this.insertBefore(typeof node === 'string' ? new FakeText(node) : node, null); }
  get textContent() { return this.childNodes.map((node) => node.textContent).join(''); }
  // Every element inside for which `test` is true.
  all(test) { return this.childNodes.flatMap((node) => (node.nodeType === 1 ? [...(test(node) ? [node] : []), ...node.all(test)] : [])); }
}

class FakeText extends FakeNode {
  nodeType = 3;
  nodeName = '#text';
  constructor(data) { super(); this.data = data; }
  get textContent() { return this.data; }
}

class FakeElement extends FakeNode {
  nodeType = 1;
  #attributes = new Map();
  constructor(name) { super(); this.nodeName = name.toUpperCase(); }
  get attributes() { return [...this.#attributes].map(([name, value]) => ({ name, value })); }
  hasAttribute(name) { return this.#attributes.has(name); }
  getAttribute(name) { return this.#attributes.get(name) ?? null; }
  setAttribute(name, value) { this.#attributes.set(name, String(value)); }
  removeAttribute(name) { this.#attributes.delete(name); }
  addEventListener() {}
  fire(type) { this.handlers[type]?.({ type, target: this, currentTarget: this, preventDefault() {} }); }
  get id() { return this.getAttribute('id') ?? ''; }
}

class FakeInput extends FakeElement {
  value = '';
  checked = false;
  get type() { return this.getAttribute('type') ?? 'text'; }
}

class FakeOption extends FakeElement {
  get value() { return this.getAttribute('value') ?? this.textContent; }
  set value(value) { this.setAttribute('value', value); }
}

class FakeSelect extends FakeElement {
  type = 'select-one';
  #chosen; // undefined until something is chosen, and null if there is no such option
  get options() { return this.all(({ nodeName }) => nodeName === 'OPTION'); }
  // A list whose option was taken away goes back to its first.
  get chosen() { return this.#chosen === null || this.options.includes(this.#chosen) ? this.#chosen : this.options[0] ?? null; }
  get value() {
    this.#chosen = this.chosen;
    return this.#chosen?.value ?? '';
  }
  set value(value) { this.#chosen = this.options.find((one) => one.value === value) ?? null; }
}

const KINDS = { input: FakeInput, option: FakeOption, select: FakeSelect };

// Puts the page in place of the browser's for one test, and gives an element to build in.
export function fakePage(t) {
  const { document, Node, getComputedStyle } = globalThis;
  t.after(() => Object.assign(globalThis, { document, Node, getComputedStyle }));
  const create = (name) => new (KINDS[name] ?? FakeElement)(name);
  globalThis.Node = { TEXT_NODE: 3 };
  globalThis.getComputedStyle = () => ({ fontSize: '16px' });
  globalThis.document = { createElement: create, createElementNS: (_, name) => create(name), createTextNode: (text) => new FakeText(text) };
  return create('main');
}
