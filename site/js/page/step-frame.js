// The frame of a step: its heading or the box with what to fix, its contents, and the buttons to go on and back.
// `app` is described in main.js.

import { el, unbroken } from './dom.js';
import { fixList, nextScreen } from './flow.js';
import { button } from './forms.js';

const NEXT = { plan: 'Next: your plan', quotes: 'Next: your quote' };
const BACK = { plan: ['meter', 'Back to meter data'], quotes: ['plan', 'Back to your plan'] };

// The heading of a screen. Each screen has one, and going to the screen puts the focus on it.
export const heading = (text) => el('h1', { id: 'screen-title', tabindex: '-1' }, unbroken(text));

export const screenTitle = (title, ...intro) => el('div', { class: 'title' }, heading(title), intro.map((text) => el('p', { class: 'intro' }, text)));

export function fixBox(app, { title, problems }) {
  const linkTo = ({ id, link }) => el('a', { href: `#${id}`, click: (event) => { event.preventDefault(); app.focus(id); } }, unbroken(link));
  return el('section', { class: `fixes${problems.length === 0 ? ' ready' : ''}`, 'aria-labelledby': 'screen-title' }, heading(title),
    problems.length > 0 && el('ul', { class: 'links' }, problems.map((problem) => el('li', null, linkTo(problem)))));
}

function mainButtonText({ state, derived }) {
  const next = nextScreen(state, derived);
  if (next !== 'answer') return NEXT[next];
  if (derived.cannot) return 'See why there is no answer';
  return state.asked && state.answer ? 'Back to the answer' : 'Show the answer';
}

// `beside` is a button to show next to the main one, and `aside` a part of the page to the right of everything else.
export function stepPage(app, step, { title, intro, beside = null, aside = null }, ...contents) {
  const { state, derived } = app;
  const fixes = fixList(state, derived, step);
  const [previous, name] = BACK[step] ?? [];
  const buttons = el('div', { class: 'buttons go-on' }, button(mainButtonText(app), app.goOn, { kind: 'main', id: 'go-on' }), beside,
    previous && !state.asked && button(name, () => app.goTo(previous), { kind: 'link', id: 'go-back' }));
  return el('div', { class: 'page' }, fixes ? fixBox(app, fixes) : screenTitle(title, intro),
    aside ? el('div', { class: 'with-aside' }, el('div', { class: 'main-side' }, contents, buttons), aside) : [contents, buttons]);
}
