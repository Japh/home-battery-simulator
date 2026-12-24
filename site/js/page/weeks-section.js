// What the battery takes off the cost of power in each week, or in each month of the whole file, and one week hour by hour.
// `context` is described in report.js.
//
// What is on show is kept in view.weeks, as { key, isWhole, week, month }: whether it is the whole file by month, and the places of the
// chosen week and month in their lists. The year on show is the one with the chosen week in it.

import { createSchedule } from '../plan.js';
import { DAY } from '../time.js';
import { weekName, weekStory } from './answer-words.js';
import { gaps } from './chart-parts.js';
import { el, fill } from './dom.js';
import { drawCharts, frame, line, px, rect, text, textScale, textWidth } from './draw.js';
import { dateRange, groupDigits, MONTHS, plural, shortMonth } from './format.js';
import { button, disclosure, pager, sectionHead, table } from './forms.js';
import { sourceName } from './meter-entry.js';
import { drawWeek, peakQuarters, weekHours, weekTable } from './one-week.js';
import { barParts, compareWeeks, costWords, lastLook, moneyMarks, monthsName, monthsOf, viewsOf, weeksOf, weekViews } from './periods.js';
import { dateMarks } from './year-picture.js';

const LEFT = 60; // px, for the amounts. answer.css has it for the slider.
const [TOP, TALL] = [10, 300];
const LOOKS = { paid: 'is-bought', credit: 'is-sent', saved: 'is-supplied', added: 'is-added' };
const kWh = (value) => `${groupDigits(value)} kWh`;
const byId = (id) => document.getElementById(id);
const sum = (list, value) => list.reduce((total, one) => total + value(one), 0);
// Whether some of it has no readings, or is not in the file.
const isPart = ({ missing, mark = null }) => missing > 0 || mark !== null;
const together = (bars) => ({ without: { cost: sum(bars, ({ without }) => without.cost) }, with: { cost: sum(bars, (bar) => bar.with.cost) } });

// The lowest and the highest cost in some bars, with zero between them.
export function costRange(bars) {
  const costs = bars.flatMap(({ without, with: withIt }) => [without.cost, withIt.cost]);
  return { low: Math.min(0, ...costs), high: Math.max(0, ...costs) };
}

// The names under bars that are a month each, however much of it is in the file: { at, name, strong } like dateMarks().
export function monthMarks(bars, width) {
  const pitch = width / bars.length;
  const manyYears = bars[0].year !== bars.at(-1).year;
  const step = [1, 2, 3, 6, 12, 24, 60, 120].find((one) => one * pitch >= 44) ?? 240;
  const marks = [];
  let taken = -8;
  bars.forEach(({ month, year }, i) => {
    if (i > 0 && (step < 12 ? (month - 1) % step !== 0 : month !== 1 || (year * 12) % step !== 0)) return;
    const strong = manyYears && (i === 0 || month === 1);
    const name = !strong ? shortMonth(month) : i === 0 && month !== 1 ? `${shortMonth(month)} ${year}` : String(year);
    const at = i * pitch;
    const size = textWidth(name) * (strong ? 1.15 : 1);
    if (at < taken + 8 || at + size > width + 4) return;
    taken = at + size;
    marks.push({ at, name, strong });
  });
  return marks;
}

function drawBars(node, width, { bars, days, isMonths, range: { low, high }, symbol, chosen }) {
  const pitch = (width - LEFT) / bars.length;
  const gap = Math.min(6, pitch * 0.22);
  const y = (cost) => TOP + ((high - cost) / (high - low || 1)) * TALL;
  const x = (i) => LEFT + i * pitch;
  const marks = moneyMarks(low, high);
  const places = marks.some((mark) => !Number.isInteger(Math.round(mark * 1e6) / 1e6)) ? 2 : 0;
  const amount = (value) => { const words = `${symbol}${groupDigits(Math.abs(value), places)}`; return value < 0 ? `−${words}` : words; };
  const first = days.first + bars[0].start;
  const count = bars.at(-1).start + bars.at(-1).length - bars[0].start;
  frame(node, width, TOP + TALL + 34,
    chosen !== null && rect(x(chosen), 0, pitch, TOP + TALL + 8, 'chosen-hour chosen-bar'),
    marks.map((mark) => [line(LEFT, y(mark), width, y(mark), 'grid'), text(LEFT - 8, y(mark) + 5, 'end', amount(mark))]),
    gaps(bars.flatMap((bar, i) => (isPart(bar) ? [[x(i) + gap / 2, pitch - gap]] : [])), TOP, TALL),
    bars.map(({ isKnown, without, with: withIt }, i) => isKnown && barParts(without.cost, withIt.cost).map(({ from, to, look }) =>
      rect(x(i) + gap / 2, y(Math.max(from, to)), pitch - gap, y(Math.min(from, to)) - y(Math.max(from, to)), `${pitch - gap > 4 ? 'bar ' : ''}${LOOKS[look]}`))),
    line(LEFT, y(0), width, y(0), 'base'),
    (isMonths ? monthMarks(bars, width - LEFT) : dateMarks(first, count, width - LEFT)).map(({ at, name, strong }) => text(LEFT + at, TOP + TALL + 28, 'start', name, strong ? 'strong' : null)));
}

const swatch = (name, words) => el('span', null, el('i', { class: `swatch ${name}` }), words);

// How to read the bars, with only the colours that are in them. `unit` is 'week' or 'month'.
export function describeBars(bars, unit) {
  const known = bars.filter(({ isKnown }) => isKnown);
  const looks = new Set(known.flatMap(({ without, with: withIt }) => barParts(...[without.cost, withIt.cost].map((cost) => Math.round(cost * 100))).map(({ look }) => look)));
  const isBelow = costRange(known).low < -0.005;
  const start = `${isBelow ? 'Above the line, ' : ''}${looks.has('saved') && looks.has('added') ? 'a' : 'the'}`.replace(/^[at]/, (first) => first.toUpperCase());
  return {
    looks,
    text: [
      looks.has('saved') && `${start} full bar${looks.has('added') ? ' with green in it' : ''} is what your power cost in a ${unit}, less any solar credit. Green is the part the battery saves you.`,
      looks.has('added') && `${looks.has('saved') ? 'A' : start} full bar${looks.has('saved') ? ' with orange in it' : ''} is what it would cost with the battery${looks.has('saved') ? '' : `, in a ${unit}, less any solar credit`}. Orange is the part the battery adds.`,
      !looks.has('saved') && !looks.has('added') && `${start} full bar is what your power cost in a ${unit}, less any solar credit.`, isBelow && 'Below the line is credit, where your solar earned more than your power cost.'
    ].filter(Boolean).join(' ')
  };
}

const KEYS = [['saved', 'supplied', 'Saved by the battery'], ['added', 'added', 'Added by the battery'], ['paid', 'bought', 'What you still pay'], ['credit', 'sent', 'Solar credit']];

// What some bars come to.
function sums(bars, days, symbol) {
  const { saved, isMore, now, was } = costWords(together(bars), symbol, true);
  const [first, last] = [bars[0], bars.at(-1)];
  const isMissing = bars.some(({ missing }) => missing > 0);
  return el('div', { class: 'sums' },
    el('p', { class: isMore ? null : 'good' }, el('strong', null, `${saved} ${isMore ? 'more' : 'saved'}`), `${isMissing ? 'in the readings there are for ' : ''}${dateRange((days.first + first.start) * DAY, (days.first + last.start + last.length) * DAY)}, before any wear`),
    el('p', null, el('strong', null, now), `instead of ${was}, without the daily supply charge`));
}

export function weeksSection(context) {
  const { app, details, inputs: { plan, exam }, currency: { symbol }, once, forName, key } = context;
  const { picture, days } = details;
  const months = once('months', () => monthsOf(details));
  const views = viewsOf(months.length);
  const { weeks, before, after } = once('weeks', () => weeksOf(details));
  const inViews = weekViews(weeks, months, views);
  const { most, least } = compareWeeks(weeks);
  const schedule = once('schedule', () => createSchedule(plan, exam.zone));

  // It starts with the week of the latest year that saves the most.
  const [latest] = inViews;
  const best = compareWeeks(weeks.slice(latest.from, latest.from + latest.length)).most;
  const now = { ...lastLook(app.state.view.weeks, key, { isWhole: false, week: best === null ? weeks.length - 1 : latest.from + best, month: null }) };
  const { isWhole } = now;
  const back = Math.max(inViews.findIndex(({ from, length }) => now.week >= from && now.week < from + length), 0);
  const monthOfWeek = () => Math.max(months.findIndex(({ start, length }) => start + length > weeks[now.week].start + weeks[now.week].length - 1), 0);
  now.month ??= monthOfWeek();
  const unit = isWhole ? 'month' : 'week';
  const { from, length } = isWhole ? { from: 0, length: months.length } : inViews[back];
  const bars = (isWhole ? months : weeks).slice(from, from + length);
  const range = isWhole ? costRange(months) : costRange(weeks);
  const chosen = () => (isWhole ? now.month : now.week) - from;
  const nameOf = (bar) => (isWhole ? `${MONTHS[bar.month - 1]} ${bar.year}` : weekName(days.first + bar.start, bar.length));
  const partOf = (bar) => {
    if (!bar.isKnown) return 'No readings.';
    if (bar.mark === 'part') return `Not all of this month is in ${sourceName(exam)}.`;
    return isPart(bar) ? 'Some readings are missing, so these are not the whole amounts.' : null;
  };

  const said = (bar) => {
    if (!bar.isKnown) return `${nameOf(bar)}. No readings.`;
    const { saved, isMore, now: cost, was } = costWords(bar, symbol);
    return `${nameOf(bar)}. ${saved} ${isMore ? 'more with the battery' : 'saved'}, ${cost} instead of ${was}.`;
  };

  const panel = () => {
    const bar = bars[chosen()];
    const { saved, isMore, now: cost, was } = costWords(bar, symbol);
    const item = (big, small, look = null) => el('p', { class: look }, el('strong', null, big), small);
    return [
      el('p', { class: 'which' }, `This ${unit}`, el('strong', null, nameOf(bar))),
      bar.isKnown && [
        item(`${saved} ${isMore ? 'more' : 'saved'}`, isMore ? 'with the battery' : 'by the battery', isMore ? null : 'good'), item(cost, `instead of ${was}`),
        bar.without.dear >= 0.5 && item(`${kWh(bar.with.dear)} at the highest rate`, `instead of ${groupDigits(bar.without.dear)}`)
      ],
      partOf(bar) && el('p', { class: 'part-of' }, partOf(bar)),
      isWhole && button('See the weeks of this month', seeWeeks, { id: 'weeks-of-month' })
    ];
  };

  const closely = () => {
    const { start, length: size } = weeks[now.week];
    const first = days.first + start;
    const hours = weekHours(picture, first - picture.first, size);
    const peaks = peakQuarters(schedule, exam.zone, first, size);
    const { without, with: withIt } = weeks[now.week];
    const [charges, sends] = [months.some(({ gridCharge }) => gridCharge > 0.01), months.some((month) => month.without.export > 0)];
    return [
      el('h3', { id: 'week-title' }, `${weekName(first, size)}, hour by hour`),
      el('div', {
        class: 'chart', role: 'img', 'aria-label': `${weekName(first, size)}, hour by hour. ${kWh(without.import)} bought without the battery and ${kWh(withIt.import)} with it. The figures by day are in the table below.`,
        draw: (node, width) => drawWeek(node, width, { hours, scale: picture.hour, peaks, first, length: size })
      }),
      el('p', { class: 'key', 'aria-hidden': 'true' }, swatch('supplied', 'Supplied by battery'), swatch('bought', 'Still bought'), charges && swatch('charged', 'Bought to fill the battery'),
        sends && [swatch('stored', 'Stored from solar'), swatch('sent', 'Still sent')], weeks.some(({ own }) => own > 0) && swatch('own', 'Used to run the battery'), peaks.bands.length > 0 && swatch('peak', peaks.name), hours.isMissing.includes(true) && swatch('striped', 'No readings')),
      el('p', null, weekStory(weeks[now.week])),
      disclosure('week-table', 'Show as a table', weekTable(days, start, size, symbol))
    ];
  };

  const keep = (changes) => { app.state.view.weeks = Object.assign(now, changes); };
  function look(changes) {
    keep(changes);
    const section = byId('weeks');
    fill(section, [...weeksSection(context).childNodes]);
    drawCharts(section);
  }
  function seeWeeks() {
    const last = weeks.findIndex(({ start, length: size }) => start + size > months[now.month].start);
    look({ isWhole: false, week: last < 0 ? weeks.length - 1 : last });
    byId('week-at').focus();
  }
  const go = (week) => () => {
    look({ isWhole: false, week });
    byId('week-at').focus();
  };

  // Moving through the bars of a view changes only the marker and what is below the chart, not the rest of the page.
  function show(at) {
    const next = Math.min(Math.max(at, 0), bars.length - 1);
    if (next === chosen()) return;
    keep(isWhole ? { month: next } : { week: from + next, month: null });
    const slider = byId('week-at');
    slider.value = String(next);
    slider.setAttribute('aria-valuetext', said(bars[next]));
    const mark = byId('weeks-chart').querySelector('.chosen-bar');
    mark.setAttribute('x', px(LEFT + next * Number(mark.getAttribute('width'))));
    fill(byId('weeks-panel'), panel());
    if (isWhole) return;
    fill(byId('week'), closely());
    drawCharts(byId('week'));
  }
  const point = (event) => {
    if (event.type === 'pointermove' && event.buttons === 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const left = LEFT * textScale();
    show(Math.floor(((event.clientX - box.left - left) / (box.width - left)) * bars.length));
  };

  const chart = (some, one, props, isMonths = false) => {
    const { looks } = describeBars(some, unit);
    return [
      el('p', { class: 'key', 'aria-hidden': 'true' }, KEYS.filter(([look]) => looks.has(look)).map(([look, name, words]) => swatch(name, look === 'paid' && looks.has('added') ? 'The rest of the cost' : words)), some.some(isPart) && swatch('striped', 'Only some readings')),
      el('div', {
        class: 'chart day-chart', role: 'img', 'aria-label': `The cost of power in each ${unit}, without the battery and with it. The figures are in the table below.`, ...props,
        draw: (node, width) => drawBars(node, width, { bars: some, days, isMonths, range, symbol, chosen: one() })
      })
    ];
  };

  const isLatest = !isWhole && back === 0;
  const saves = sum(months, ({ saved }) => saved) > 0;
  const hasDear = bars.some(({ without }) => without.dear >= 0.5);
  const canCompare = most !== null && Math.round(weeks[most].saved * 100) > 0 && Math.round(weeks[most].saved * 100) !== Math.round(weeks[least].saved * 100);
  const leftOver = [before > 0 && back === inViews.length - 1 && `the first ${before === 1 ? 'day' : plural(before, 'day')} of ${sourceName(exam)}`, after && back === 0 && 'its last day, which is not whole'].filter(Boolean);
  const isMissing = weeks.some(({ missing }) => missing > 0);
  const print = weeks.slice(latest.from, latest.from + latest.length);
  const name = isWhole ? monthsName(months) : monthsName(months.slice(views[back].from, views[back].from + views[back].length));

  return el('section', { id: 'weeks', class: 'part', 'aria-labelledby': 'weeks-title' },
    sectionHead({ id: 'weeks', title: `What the battery ${saves ? 'takes off' : 'changes'} each ${unit}`, about: [forName(), el('p', { class: isLatest ? null : 'screen-only' }, describeBars(bars, unit).text)] },
      el('div', { class: 'controls' }, el('button', { type: 'button', class: 'toggle', 'aria-pressed': String(isWhole), click: () => look({ isWhole: !isWhole, month: isWhole ? now.month : null }) }, exam.isCut ? 'Whole period' : 'Whole file'),
        pager({ label: 'Months to show', name, at: back, count: isWhole ? 1 : views.length, change: (to) => look({ week: inViews[to].from + Math.min(chosen(), inViews[to].length - 1), month: null }) }))),
    el('div', { class: `card bars${isLatest ? '' : ' screen-only'}` }, chart(bars, chosen, { id: 'weeks-chart', pointerdown: point, pointermove: point }, isWhole),
      bars.length > 1 && el('input', {
        id: 'week-at', type: 'range', 'aria-label': `${isWhole ? 'Month' : 'Week'} to look at`, 'aria-valuetext': said(bars[chosen()]), min: '0', max: String(bars.length - 1), step: '1', value: String(chosen()),
        input: (event) => show(Number(event.target.value))
      }),
      canCompare && el('div', { class: 'buttons screen-only' }, button('Week it saves most', go(most), { id: 'week-most' }), button('Week it saves least', go(least), { id: 'week-least' })),
      disclosure('weeks-table', 'Show as a table', table({
        label: `The cost of power in each ${unit}`, stacked: false,
        head: [isWhole ? 'Month' : 'Week', 'Cost without battery', 'Cost with battery', 'Saved', ...(hasDear ? ['Highest rate without battery', 'Highest rate with battery'] : [])],
        rows: bars.map((bar) => {
          const { saved, isMore, now: cost, was } = costWords(bar, symbol);
          const figures = [was, cost, isMore ? `−${saved}` : saved, ...(hasDear ? [kWh(bar.without.dear), kWh(bar.with.dear)] : [])];
          return [`${nameOf(bar)}${isPart(bar) ? ` (${bar.mark ?? 'part missing'})` : ''}`, ...figures.map((figure) => (bar.isKnown ? figure : 'No readings'))];
        })
      }))),
    el('div', { class: `panel bar-panel${isLatest ? '' : ' screen-only'}`, id: 'weeks-panel' }, panel()),
    el('div', { class: isLatest ? null : 'screen-only' }, sums(bars, days, symbol)),
    !isLatest && el('div', { class: 'print-only' }, el('h3', null, `Each week, ${monthsName(months.slice(views[0].from))}`), el('p', null, describeBars(print, 'week').text), chart(print, () => null), sums(print, days, symbol)),
    !isWhole && el('div', { class: `card wide${isLatest ? '' : ' screen-only'}`, id: 'week' }, closely()),
    el('p', { class: 'small muted' }, 'These amounts come from the readings of those days and the rates you entered. The yearly saving at the top is for a typical year, so it can differ.',
      !isWhole && leftOver.length > 0 && ` The weeks leave out ${leftOver.join(' and ')}.`,
      isMissing && (most === null ? ' No week has every reading, so none is picked as the best or the worst.' : canCompare && ' The weeks it saves most and least are picked from those with every reading.')));
}
