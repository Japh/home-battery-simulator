// Which readings an answer uses, and the choice of a shorter period. `app` is described in main.js.

import { el } from './dom.js';
import { capitalise, dateRange, kwh, numberWord } from './format.js';
import { choice, sectionHead } from './forms.js';
import { periodLabels, WHOLE } from './meter-entry.js';

// `found` is from checkMeterEntry(), here and below.
const lastText = (months, { exam, askNmi }) => {
  const which = exam.coverage.leftOut.after > 0 ? 'with both power bought and power sent' : 'of your file';
  return `the last ${months} months ${which}${askNmi ? ' for this meter' : ''}`;
};

// The dates used, and what part of the file they are.
export function describePeriod(found) {
  const { exam, used, period, usesSolarStart, askNmi } = found;
  const { leftOut } = exam.coverage;
  const what = () => {
    if (period !== WHOLE) return lastText(period, found);
    if (usesSolarStart && leftOut.after === 0) return 'everything in your file since solar was installed';
    if (leftOut.before > 0 || leftOut.after > 0) return 'the part of your file with both power bought and power sent';
    return askNmi ? 'everything in your file for this meter' : 'your whole file';
  };
  return `${dateRange(...periodLabels(used))}, ${what()}.`;
}

const FLOWS = {
  import: (amount) => `you bought an average of ${amount} a day from the grid`,
  export: (amount) => `you sent an average of ${amount} a day of solar to the grid`
};

// How the last 12 months differ from the readings before them, or null if they do not, materially.
export function describeChange(found) {
  if (!found.change) return null;
  const { months, flows } = found.change;
  const same = months.length === 12 ? 'the same months of the year' : `the ${numberWord(months.length)} months of the year with enough readings in both`;
  const before = found.usesSolarStart ? 'from when solar was installed until then' : 'before that';
  return Object.entries(flows).map(([flow, { recent, earlier }], i) => {
    const text = `${FLOWS[flow](kwh(recent))} in ${i === 0 ? lastText(12, found) : 'those 12 months'}, and ${kwh(earlier)} a day ${before}.`;
    return i === 0 ? `Comparing ${same}, ${text}` : capitalise(text);
  }).join(' ');
}

// The same on every screen that is about an answer, so that the choice keeps its place and the focus.
export function periodSection(app) {
  const { meter } = app.derived;
  const { periods, period, usesSolarStart } = meter;
  const change = describeChange(meter);
  const options = [[WHOLE, usesSolarStart ? 'All since solar' : 'Whole file'], ...periods.map((months) => [months, `Last ${months} months`])];
  return el('section', { id: 'period', class: 'part', 'aria-labelledby': 'period-title' },
    sectionHead({ id: 'period', title: 'Readings used', about: el('p', null, describePeriod(meter)) },
      periods.length > 0 && el('div', { class: 'controls' }, choice('Period to use', options, period, app.setPeriod))),
    change && el('p', null, change, el('span', { class: 'screen-only' }, ' You can choose which period to use above.')));
}
