// The example home's year on the start, without and with a battery. It is worked out away from the page once the start is
// there. `app` is described in main.js.

import { el } from './dom.js';
import { STALE } from './lane.js';
import { drawPlainYear } from './year-picture.js';

const FAR = 6; // px sideways before a finger on the picture moves the line, so that scrolling does not

// `lane` runs the work, and `done` is called when it is there.
export function createExampleYear(lane, done, whenPainted = (work) => requestAnimationFrame(() => setTimeout(work))) {
  const year = { picture: null, failed: false, split: 50 }; // `split` is the share without the battery, in percent
  let isAsked = false;

  async function work() {
    const outcome = await lane.run('exampleYear', {});
    if (outcome === STALE) return;
    lane.stop();
    if (outcome.error) year.failed = true;
    else year.picture = outcome.result;
    done();
  }

  return () => {
    if (!isAsked) whenPainted(work);
    isAsked = true;
    return year;
  };
}

const describe = (split) => (split === 0 ? 'All with battery' : split === 100 ? 'All without battery' : `The first ${split}% without battery, the rest with it`);

export function exampleYear(app) {
  const year = app.exampleYear();
  if (year.failed) return null;
  const { picture, split } = year;
  const byId = (id) => document.getElementById(id);
  const place = () => byId('example-year').style.setProperty('--split', `${year.split}%`);
  const move = (to) => {
    year.split = Math.round(Math.min(Math.max(to, 0), 100));
    place();
    const slider = byId('example-split');
    slider.value = String(year.split);
    slider.setAttribute('aria-valuetext', describe(year.split));
  };
  const side = (name) => el('div', { class: `chart year-side ${name}`, 'aria-hidden': 'true', draw(node) {
    place(); // someone may come back to where they left it
    if (picture) drawPlainYear(node, picture, name);
  } });
  let from = null; // where a finger or the mouse went down
  const picking = {
    pointerdown: ({ clientX, isPrimary, button }) => { if (isPrimary && button === 0) from = clientX; },
    pointermove: ({ clientX, buttons, currentTarget, pointerId }) => {
      if (from === null || buttons === 0 || (!currentTarget.hasPointerCapture(pointerId) && Math.abs(clientX - from) < FAR)) return;
      currentTarget.setPointerCapture(pointerId);
      const { left, width } = currentTarget.getBoundingClientRect();
      move(((clientX - left) / width) * 100);
    },
    pointerup: () => { from = null; },
    pointercancel: () => { from = null; }
  };
  return el('section', { id: 'example-year', class: 'example-year', 'aria-label': 'An example year, before and after', 'aria-busy': picture ? null : 'true' },
    el('div', { class: 'year-sides', role: 'img', 'aria-label': 'An example year. Without a battery there is a band of spare solar by day and a dark band of bought power every evening. With a battery most of the dark evening band is gone.', ...picking },
      side('without'), side('with'),
      el('span', { class: 'year-line' }), el('span', { class: 'year-name' }, 'Without battery'), el('span', { class: 'year-name right' }, 'With battery')),
    el('div', { class: 'wrap' },
      el('input', { type: 'range', id: 'example-split', min: '0', max: '100', value: String(split), 'aria-label': 'Move the line between without and with a battery', 'aria-valuetext': describe(split), input: ({ target }) => move(Number(target.value)) }),
      el('div', { class: 'year-words' },
        el('p', null, el('strong', null, 'One example home, one year.'), ' Each column is a day, from midnight at the top to midnight at the bottom. Drag to see what a battery changes.'),
        el('p', { class: 'key' }, el('span', null, el('span', { class: 'swatch bought' }), 'Power bought'), el('span', null, el('span', { class: 'swatch sent' }), 'Spare solar sent')))));
}
