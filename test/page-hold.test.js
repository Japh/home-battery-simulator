import test from 'node:test';
import assert from 'node:assert/strict';
import { createHold } from '../site/js/page/hold.js';

const later = () => new Promise((resolve) => { setTimeout(resolve, 5); });

function setUp() {
  const [page, view] = [new EventTarget(), new EventTarget()];
  const done = [];
  const hold = createHold(page, view);
  const send = (type, props = { button: 0 }, target = page) => target.dispatchEvent(Object.assign(new Event(type), props));
  return { done, send, view, work: (name) => hold(() => done.push(name)) };
}

test('work is done at once, unless something is pressed', async () => {
  const { done, send, work } = setUp();
  work('a');
  assert.deepEqual(done, ['a']);
  send('pointerdown');
  send('mousedown');
  work('b');
  work('c');
  send('pointerup');
  send('mouseup');
  assert.deepEqual(done, ['a']); // the click is still to come
  done.push('click');
  await later();
  assert.deepEqual(done, ['a', 'click', 'b', 'c']);
  work('d');
  assert.equal(done.at(-1), 'd');
});

test('the mouse events after a touch hold it back as well', async () => {
  const { done, send, work } = setUp();
  send('pointerdown');
  send('pointerup');
  await later();
  send('mousedown');
  work('a');
  await later();
  assert.deepEqual(done, []);
  send('mouseup');
  await later();
  assert.deepEqual(done, ['a']);
});

test('nothing is held for good', async () => {
  for (const [type, props, on] of [['pointercancel'], ['pointermove', { buttons: 0 }], ['blur', {}, 'view']]) {
    const { done, send, view, work } = setUp();
    send('pointerdown');
    work('a');
    send('pointermove', { buttons: 1 });
    await later();
    assert.deepEqual(done, []);
    send(type, props, on ? view : undefined);
    await later();
    assert.deepEqual(done, ['a'], type);
  }
  const { done, send, work } = setUp();
  send('pointerdown');
  work('a');
  send('keydown', {});
  assert.deepEqual(done, ['a']);
  send('pointerdown', { button: 2 });
  work('b');
  assert.deepEqual(done, ['a', 'b']);
});
