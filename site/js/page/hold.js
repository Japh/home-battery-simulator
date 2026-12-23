// Holds work back while a button of the mouse, or a finger, is down. Leaving a field can show a message that moves the
// page. If that happens between pressing and letting go, what was pressed is no longer there and the click is lost.

export function createHold(page, view) {
  let isDown = false;
  let timer = null;
  let held = [];

  function flush() {
    clearTimeout(timer);
    isDown = false;
    const works = held;
    held = [];
    for (const work of works) work();
  }

  function press(event) {
    if (event.button !== 0) return; // another button may open a menu, and never be let go
    clearTimeout(timer);
    isDown = true;
  }

  // The click comes in the same task as letting go. After a touch the browser sends mouse events of its own, perhaps
  // later, and only those take the focus from a field. So they count as well.
  function release() {
    clearTimeout(timer);
    timer = setTimeout(flush, 0);
  }

  for (const type of ['pointerdown', 'mousedown']) page.addEventListener(type, press, true);
  for (const type of ['pointerup', 'pointercancel', 'mouseup']) page.addEventListener(type, release, true);
  // An open list, or another window, can keep the end of a press to itself.
  page.addEventListener('pointermove', (event) => { if (isDown && event.buttons === 0) release(); }, true);
  page.addEventListener('keydown', () => { if (isDown) flush(); }, true);
  view.addEventListener('blur', () => { if (isDown) release(); });

  // Does the work now, or once nothing is pressed and the click has been dealt with.
  return (work) => {
    if (isDown) held.push(work);
    else work();
  };
}
