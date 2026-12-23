// Moving between the screens. state.screen is one of STEPS or 'answer'. Each function changes the state, and
// state.screen then says where the person is.

import { capitalise, numberWord } from './format.js';
import { derive, STEPS } from './page-state.js';
import { newQuoteOf, startJudging } from './quote-entry.js';

const firstWrong = (derived) => (derived.cannot ? undefined : STEPS.find((step) => derived[step].problems.length > 0));

// Goes to any screen. There is no answer to go to while something is wrong, so that leads to the first step to fix.
export function visit(state, screen) {
  if (screen === 'answer') startJudging(state.quotes);
  const derived = derive(state);
  if (STEPS.includes(state.screen) && derived[state.screen].problems.length === 0) state.tried.delete(state.screen);
  const wrong = screen === 'answer' ? firstWrong(derived) : undefined;
  if (wrong && state.asked) state.tried.add(wrong);
  if (screen === 'answer' && !wrong && !derived.cannot) state.asked = true;
  state.screen = wrong ?? screen;
}

// Would visit() leave the page as it is?
export function leadsNowhere(state, screen) {
  if (screen === state.screen) return true;
  const derived = derive(state);
  const wrong = firstWrong(derived);
  if (screen !== 'answer' || !wrong) return false;
  if (!state.asked) return true; // it was about an earlier file, and no answer was asked for yet
  if (wrong !== state.screen) return false;
  // There is no file in use, or the box with what to fix is there already.
  return (state.screen === 'meter' && !state.file) || fixList(state, derived, state.screen)?.problems.length > 0;
}

// Where the main button of a step leads.
export function nextScreen({ screen, asked }, { cannot }) {
  return asked || cannot || screen === 'quotes' ? 'answer' : STEPS[STEPS.indexOf(screen) + 1];
}

// The main button of a step. With something wrong on this screen it stays, and fixList() has what to fix.
export function goOn(state) {
  const { screen } = state;
  if (screen === 'quotes') startJudging(state.quotes);
  const derived = derive(state);
  if (derived[screen].problems.length > 0 && !derived.cannot) {
    state.tried.add(screen);
    return;
  }
  const next = nextScreen(state, derived);
  if (next === 'answer' && !derived.cannot) state.asked = true;
  visit(state, next);
}

// What the box at the top of a step says once its main button was used: { title, problems }, or null for no box.
// It stays when the last problem is gone, so that the page does not jump.
export function fixList(state, derived, step) {
  if (!state.tried.has(step)) return null;
  const { problems } = derived[step];
  const known = problems.filter(({ id }) => !newQuoteOf(state.quotes, id));
  if (known.length > 0) {
    const things = known.length === 1 ? 'One thing' : `${capitalise(numberWord(known.length))} things`;
    return { title: `${things} to fix before the ${nextScreen(state, derived) === 'answer' ? 'answer' : 'next step'}`, problems: known };
  }
  if (problems.length > 0) return null; // only an added quote, which is not finished yet
  const ready = { meter: 'Your meter data is ready', plan: 'Your plan is ready', quotes: state.quotes.list.length > 1 ? 'Your quotes are ready' : 'Your quote is ready' };
  return { title: ready[step], problems };
}
