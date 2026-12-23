// What each screen is made of, by the name in derived.shown: `top` fills the coloured part under the bar, `band` a part as
// wide as the window below it, and `contents` the rest. All take `app`, which is described in main.js.

import { answerTop, cannotTop, failedTop, workingTop } from './answer-top.js';
import { converterContents } from './converter.js';
import { exampleYear } from './example-year.js';
import { readingContents, refusedContents, refusedTop } from './file-screens.js';
import { reportContents } from './report.js';
import { startContents, startTop } from './start.js';
import { meterStep } from './step-meter.js';
import { planStep } from './step-plan.js';
import { quotesStep } from './step-quotes.js';

export const SCREENS = {
  start: { top: startTop, band: exampleYear, contents: startContents },
  reading: { contents: readingContents },
  refused: { top: refusedTop, contents: refusedContents },
  convert: { contents: converterContents },
  meter: { contents: meterStep },
  plan: { contents: planStep },
  quotes: { contents: quotesStep },
  answer: { top: answerTop, contents: reportContents },
  working: { top: workingTop, contents: reportContents },
  failed: { top: failedTop, contents: reportContents },
  cannot: { top: cannotTop, contents: reportContents }
};
