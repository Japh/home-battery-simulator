// The browser's history. An entry holds { screen, example, at }: where someone was, and never what they entered.
// `at` counts the entries, which tells Back from Forward.

import { leadsNowhere, visit } from './flow.js';

export function createTrail(history) {
  let at = history.state?.at ?? 0; // it is still there after a reload
  const write = (how, { screen, example }) => {
    if (history.state?.screen !== screen || history.state.example !== example) history[how]({ screen, example, at }, '');
  };

  return {
    // The screen in the state is the first one.
    start({ screen, example }) {
      history.replaceState({ screen, example, at }, '');
    },
    // Adds the screen in the state, unless it is there already.
    add(state) {
      if (history.state?.screen === state.screen && history.state.example === state.example) return;
      at++;
      write('pushState', state);
    },
    // After Back or Forward: goes to the screen of that entry and gives true. Gives false where Back would show the same
    // screen again. Then this goes back once more, and the browser says so with another event.
    // app.openExample(), app.closeExample() and app.giveUpFile() change the state, and show nothing.
    travel(app, entry) {
      const isBack = entry.at < at;
      at = entry.at;
      if (entry.example !== app.state.example) {
        if (entry.example) app.openExample();
        else app.closeExample();
      } else {
        const { reading, refused, previous } = app.state;
        // The earlier answer is still there if the file that was to replace the old one is given up.
        if (entry.screen === 'answer' && (reading || refused) && previous) app.giveUpFile();
        else if (isBack && at > 0 && leadsNowhere(app.state, entry.screen)) {
          history.back();
          return false;
        }
      }
      visit(app.state, entry.screen);
      write('replaceState', app.state); // the screen may not be there any more
      return true;
    }
  };
}
