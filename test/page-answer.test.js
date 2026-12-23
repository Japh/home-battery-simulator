import test from 'node:test';
import assert from 'node:assert/strict';
import { daysTogether, examineBattery, KNOWN, NO_READINGS, OUTSIDE, SKIPPED } from '../site/js/detail.js';
import { averageDay, calculate } from '../site/js/results.js';
import { createSchedule } from '../site/js/plan.js';
import { DAY, timeZone, toLabel } from '../site/js/time.js';
import {
  addsUp, billTitle, boughtByHour, boughtNote, byMonth, dayStory, describeMonths, describeWeek, exactMoney, hourStory, hourText, partName, periodTitle, sentNote, standardTime, weekName
} from '../site/js/page/answer-words.js';
import { runs, steps } from '../site/js/page/chart-parts.js';
import { createCloseUps, shownQuote } from '../site/js/page/close-ups.js';
import { STALE } from '../site/js/page/lane.js';
import { answerAt, pricePoints, triedPrice } from '../site/js/page/price-range.js';
import { describeQuoteLines, layOutQuotes, quoteLinesLabel, quotesByYear, spread } from '../site/js/page/quotes-chart.js';
import { highestHours, monthlySavings, nameHours } from '../site/js/page/report-data.js';
import { describeSavings, layOut, savingsByYear, savingsLabel, yearMarks } from '../site/js/page/savings-chart.js';
import { hemisphereOf, seasonsOf } from '../site/js/page/seasons.js';
import { busiestHour, dayHours, placeNames } from '../site/js/page/typical-day.js';
import { describeAnswer, rankQuotes } from '../site/js/page/verdict-words.js';
import { flowsByMonth } from '../site/js/page/bill-parts.js';
import { describePeriod, gatherDays, markAt, monthRows, peakQuarters, weekHours, weekKey } from '../site/js/page/whole-period.js';
import { dateMarks, gatherColumns, hasGaps } from '../site/js/page/year-picture.js';
import { assertClose, fullCoverage, hourlyReadings, keep, period, planOf, readingsFrom } from './helpers.js';

const plain = (text) => text.replaceAll('\u00A0', ' ');
const dayOf = (year, month, day) => toLabel(year, month, day) / DAY;
const total = (list) => list.reduce((sum, value) => sum + value, 0);

// ---- Another price

test('the prices to try include the quoted and the break-even price, in round steps around both', () => {
  for (const price of [1, 7, 99.5, 300, 6100, 6099.49, 12750, 45000, 1234567]) {
    for (const breakEven of [null, 0, 0.4, 3, 299.99, 6100, 6100.2, 7044.86, 400000]) {
      const points = pricePoints(price, breakEven);
      const about = `${price}, ${breakEven}`;
      assert.ok(points.includes(price), about);
      const shown = points.map(Math.round);
      assert.ok(shown.every((one, i) => i === 0 || one > shown[i - 1]), `${about}: goes up, and no amount is shown twice`);
      assert.ok(points[0] > 0 && points.length <= 155, `${about}: ${points.length} prices from ${points[0]}`);
      const whole = Math.floor(breakEven ?? 0);
      if (whole > 0) assert.ok(shown.includes(whole), about);
      assert.ok(points.at(-1) >= Math.max(price, whole) * 1.5 && points[0] <= Math.min(price, whole || price), about);
      const step = points.at(-1) - points.at(-2);
      assert.match(String(Math.round(step)), /^[125]0*$/, about);
    }
  }
  const points = pricePoints(6100, 7044.86);
  assert.deepEqual([points[0], points[1], points.at(-1)], [3000, 3100, 10600]);
});

const YEAR = hourlyReadings('2025-01-01', '2026-01-01', () => ({ 8: 0.7, 18: 2.3, 19: 1.9 }), () => ({ 12: 4.1 }));
const quoteAt = (price) => ({ id: '1', name: 'Quote 1', price, capacity: 4.7, power: 2.1, warrantyYears: 10 });
const TWO_RATES = planOf(0.27, [period(0.44, 15, 21, { name: 'Peak' })]);
function answerFor(price, plan = TWO_RATES) {
  const result = calculate({ readings: YEAR, coverage: fullCoverage(YEAR), plan, zone: 'UTC', quotes: [quoteAt(price)], efficiency: 0.88, wear: 0.025 });
  const quotes = rankQuotes(result);
  return { result, quotes, currency: 'dollar', words: describeAnswer(quotes, result, { plan, wear: 0.025 }, 'dollar') };
}

test('the answer at another price has the figures of a quote at that price, and leaves the real answer alone', () => {
  const plans = [TWO_RATES, planOf(0.3, [], { exportRate: 0.3 })];
  for (const plan of plans) {
    const answer = answerFor(6100, plan);
    const before = structuredClone(answer);
    for (const price of [50, 1500, 2600, 6100, 90000]) {
      const [moved, real] = [answerAt(answer, { plan, wear: 0.025 }, price), answerFor(price, plan)];
      assert.deepEqual(moved.quotes, real.quotes, `at ${price}`);
      assert.equal(moved.words.lead, real.words.lead);
      assert.ok(moved.words.headline.startsWith('At $'), 'the headline says that this is another price');
    }
    assert.deepEqual(answer, before);
  }
});

test('one of several quotes at another price is described alone', () => {
  const quotes = [quoteAt(6100), { ...quoteAt(2600), id: '2', name: 'Other', capacity: 3 }];
  const result = calculate({ readings: YEAR, coverage: fullCoverage(YEAR), plan: TWO_RATES, zone: 'UTC', quotes, efficiency: 0.88, wear: 0.025 });
  const at = (price) => answerAt({ result, currency: 'dollar' }, { plan: TWO_RATES, wear: 0.025 }, price, { id: '2' });
  assert.deepEqual(at(1500).quotes.map(({ id, price }) => [id, price]), [['2', 1500]]);
  assert.match(at(1500).words.headline, /^At \$1,500, this battery would/);
  assert.doesNotMatch(at(null).words.headline, /^At/); // at its own price
  assert.equal(at(null).quotes[0].price, 2600);
});

test('a price that is being tried ends with the answer that it belongs to', () => {
  const app = (key, price) => ({ state: { view: { price } }, derived: { answer: key && { key } } });
  assert.equal(triedPrice(app('a', { key: 'a', value: 5000 })), 5000);
  assert.equal(triedPrice(app('b', { key: 'a', value: 5000 })), null);
  assert.equal(triedPrice(app('a', null)), null);
  assert.equal(triedPrice(app(null, { key: 'a', value: 5000 })), null);
});

// ---- The savings chart

// A quote with these savings in the first year.
function savingQuote(price, annualSavings, warrantyYears = 10, wear = 0.025) {
  const saved = (years) => (wear === 0 ? years * annualSavings : (annualSavings * (1 - (1 - wear) ** years)) / wear);
  const most = wear === 0 ? Infinity : annualSavings / wear;
  const payback = annualSavings <= 0 || price >= most ? null : wear === 0 ? price / annualSavings : Math.log(1 - (price * wear) / annualSavings) / Math.log(1 - wear);
  return { price, warrantyYears, best: 'any', strategies: { any: { annualSavings, payback, warrantySavings: saved(warrantyYears), gain: saved(warrantyYears) - price } } };
}
const crosses = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) + 0.01 && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y) + 0.01;

test('no label of the savings chart covers another or leaves the chart, for any price, warranty and width', () => {
  const bad = [];
  for (const width of [230, 288, 340, 520, 700, 1000]) {
    for (const warrantyYears of [1, 5, 10, 15, 30]) {
      for (const annual of [-60, 0, 12, 400, 787, 2500]) {
        for (const price of [1, 300, 3000, 6100, 7044, 9000, 20000, 90000, 1234567]) {
          const at = layOut(describeSavings(savingQuote(price, annual, warrantyYears), 0.025, '$'), width, '$');
          const labels = [at.name, at.ends, at.pill].filter(Boolean);
          const about = `${width}px, ${warrantyYears} years, ${annual} a year, ${price}`;
          labels.forEach((one, i) => {
            if (one.x < 0 || one.x + one.width > width + 0.01 || one.y < 0 || one.y + one.height > at.bottom + 1) bad.push(`${about}: ${i} is outside`);
            if (labels.slice(i + 1).some((other) => crosses(one, other))) bad.push(`${about}: ${i} covers another`);
          });
          assert.ok([at.price, at.base, ...at.points.flat()].every(Number.isFinite), about);
        }
      }
    }
  }
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} bad`);
});

test('nothing written on the chart of several quotes covers a line or anything else, for nearly equal and very different ones', () => {
  const sets = [
    [[6100, 787, 10], [6100, 787, 10]], [[6100, 787, 10], [6105, 787, 10], [6110, 788, 10], [6120, 789, 10], [6130, 790, 10], [6140, 791, 10]],
    [[300, 20, 1], [6100, 787, 10], [15000, 800, 15], [90000, 900, 10], [2500, 1200, 30], [7000, -40, 12]], [[1, 0, 1], [1234567, 0, 30]], [[5000, 2500, 25], [5000, 2400, 25], [90, 5, 2]]
  ];
  for (const set of sets) {
    const chart = describeQuoteLines(set.map(([price, annual, years], i) => ({ ...savingQuote(price, annual, years), id: String(i), name: `Quote ${i + 1}` })), 0.025, '$');
    for (const width of [230, 288, 340, 619, 620, 700, 1180]) {
      const at = layOutQuotes(chart, width, '$');
      const about = `${width}px, ${JSON.stringify(set)}`;
      const boxes = [...at.labels].sort((a, b) => a.y - b.y);
      assert.ok(at.to - at.from > width * 0.4, about);
      assert.equal(at.end !== null, chart.shared !== null, about);
      if (at.end !== null) assert.ok(at.end - 50 > at.from && at.end + 50 < at.to, about);
      boxes.forEach((box, i) => {
        assert.ok(box.x > at.to && box.x + box.width <= width + 0.01 && box.y >= 0 && box.y + box.height <= at.bottom + 26, about); // beside the lines, and in the chart
        assert.ok(i === 0 || box.y >= boxes[i - 1].y + boxes[i - 1].height - 0.01, about);
      });
      for (const { left } of chart.lines) for (const year of [0, chart.years / 2, chart.years]) assert.ok(at.y(left(year)) >= 26 && at.y(left(year)) <= at.bottom, about);
      assert.ok(at.marks.some(({ name }) => name === 'Even') && at.marks.every(({ at: y }) => y >= 26 && y <= at.bottom), about);
      at.marks.slice(1).forEach(({ at: y }, i) => assert.ok(at.marks[i].at - y > 16, about));
    }
  }
});

test('a quote that takes over 25 years has its crossing marked if the chart goes on so long', () => {
  const quotes = [[9000, 400, 10], [9000, 900, 30]].map(([price, annual, years], i) => ({ ...savingQuote(price, annual, years), id: String(i), name: `Quote ${i + 1}` }));
  const { lines: [slow], years } = describeQuoteLines(quotes, 0.025, '$');
  assert.equal(years, 45);
  assert.ok(slow.paid > 25 && Math.abs(slow.left(slow.paid)) < 1);
  assert.equal(describeQuoteLines(quotes.slice(0, 1), 0.025, '$').lines[0].paid, null); // the chart ends before it
});

test('there are no words over the end of the warranties without room for them', () => {
  const quotes = [6100, 9000].map((price, i) => ({ ...savingQuote(price, 787), id: String(i), name: `Quote ${i + 1}` }));
  assert.equal(layOutQuotes(describeQuoteLines(quotes, 0.025, '$'), 180, '$').end, null); // a phone with large text
});

test('labels are moved apart as little as they have to be, in order', () => {
  assert.deepEqual(spread([50, 10, 100], 20, 0, 200), [40, 0, 90]);
  assert.deepEqual(spread([50, 50, 50], 20, 0, 200), [40, 60, 80]);
  assert.deepEqual(spread([198, 199, 10], 20, 0, 200), [160, 180, 0]);
});

test('each of several quotes is judged at the end of its own warranty', () => {
  const of = (...list) => describeQuoteLines(list.map(([price, annual, years], i) => ({ ...savingQuote(price, annual, years), id: String(i), name: `Quote ${i + 1}` })), 0.025, '$');
  assert.equal(of([6100, 787, 10], [9000, 900, 10]).shared, 10);
  const mixed = of([6100, 787, 10], [9000, 900, 15], [9000, 0, 5]);
  assert.equal(mixed.shared, null);
  assert.deepEqual(mixed.lines.map(({ letter, words }) => [letter, plain(words)]), [['A', 'Pays for itself in 8.5 years'], ['B', 'Pays for itself in 11.4 years'], ['C', 'Never pays for itself']]);
  assert.match(plain(quoteLinesLabel(mixed)), /Quote 1: pays for itself in 8\.5 years, and \$\d+ ahead when its warranty ends after 10 years\. Quote 2: .* after 15 years\. Quote 3: never pays for itself, and \$9,000 short when its warranty ends after 5 years\.$/);
  const [first, last] = [quotesByYear(mixed)[0], quotesByYear(mixed).at(-1)];
  assert.deepEqual([first, last[0]], [[0, -6100, -9000, -9000], mixed.years]);
  assert.equal(plain(of([9000, 600, 10], [6100, 787, 10]).lines[0].short), 'Would take 18.6 years');
});

test('the savings chart ends after the warranty, and after payback if that is soon enough to show', () => {
  const chart = (...of) => describeSavings(savingQuote(...of), 0.025, '$');
  assert.deepEqual([chart(6100, 787).years, chart(9000, 600).years], [15, 21]);
  assert.equal(chart(20000, 700).paid, null); // more than 25 years
  assert.ok(chart(17000, 800, 30).paid > 25); // but within the warranty
  assert.equal(chart(6100, 0).paid, null);
  const years = savingsByYear(chart(6100, 787));
  assert.equal(years.length, 15);
  assertClose(assert, total(years.map(([, saved]) => saved)), years.at(-1)[2]);
  assert.equal(years[0][1], 787);
});

test('the savings chart in words', () => {
  const say = (...of) => {
    const quote = savingQuote(...of);
    return plain(savingsLabel(describeSavings(quote, 0.025, '$'), quote.strategies.any.payback, '$'));
  };
  assert.match(say(6100, 787), /reach the price of \$6,100 after 8\.\d years\. When the warranty ends after 10 years, you are \$\d+ ahead\.$/);
  assert.match(say(20000, 700), /They would take more than 25 years to reach/);
  assert.match(say(6100, 0), /They never reach the price of \$6,100\..* you are \$6,100 short\.$/);
});

test('years along the bottom have room for their names', () => {
  assert.deepEqual(yearMarks(15, 652), [5, 10, 15]);
  assert.deepEqual(yearMarks(2, 652), [1, 2]);
  for (const width of [230, 340, 652]) {
    for (let years = 2; years <= 45; years++) {
      const marks = yearMarks(years, width);
      if (marks.length > 1) assert.ok(((marks[1] - marks[0]) / years) * width >= 89, `${years} years in ${width}px`);
    }
  }
});

// ---- Dates and seasons

test('dates along a period of any length do not touch, and name the years', () => {
  const names = (first, count, width) => dateMarks(first, count, width).map(({ name }) => name);
  assert.deepEqual(names(dayOf(2025, 1, 1), 365, 1100), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  assert.deepEqual(names(dayOf(2025, 1, 1), 365, 230), ['Jan', 'Apr', 'Jul', 'Oct']);
  assert.deepEqual(names(dayOf(2024, 11, 10), 100, 700), ['Nov 2024', 'Dec', '2025', 'Feb']);
  for (const width of [180, 230, 700, 1100]) {
    for (const count of [1, 10, 90, 365, 420, 731, 1096, 3653, 7305]) {
      for (const [year, month, day] of [[2023, 1, 1], [2005, 7, 1], [2024, 2, 29], [2022, 12, 31]]) {
        const marks = dateMarks(dayOf(year, month, day), count, width);
        const about = `${count} days from ${year}-${month}-${day} in ${width}px`;
        assert.ok(marks.length >= 1, about);
        marks.forEach(({ at, name }, i) => {
          assert.ok(at >= 0 && at + name.length * 7.2 <= width + 4, about);
          if (i > 0) assert.ok(at >= marks[i - 1].at + marks[i - 1].name.length * 7.2, `${about}: ${marks[i - 1].name} and ${name}`);
        });
        if (count > 400 && width > 200) assert.ok(marks.some(({ name }) => /\d{4}/.test(name)), about);
      }
    }
  }
});

test('the season is named only where the zone tells the hemisphere', () => {
  const zones = {
    south: ['Australia/Hobart', 'Australia/Brisbane', 'Australia/Darwin', 'Pacific/Auckland', 'America/Santiago'], north: ['Europe/London', 'America/New_York', 'Europe/Berlin'], null: ['Asia/Tokyo', 'UTC', 'America/Phoenix']
  };
  for (const [hemisphere, list] of Object.entries(zones)) for (const zone of list) assert.equal(String(hemisphereOf(zone)), hemisphere, zone);
  assert.deepEqual(seasonsOf('Australia/Perth').map(({ name, months }) => [name, months]), [['Summer', [12, 1, 2]], ['Winter', [6, 7, 8]]]);
  assert.deepEqual(seasonsOf('Europe/London').map(({ name, months }) => [name, months]), [['Summer', [6, 7, 8]], ['Winter', [12, 1, 2]]]);
  assert.deepEqual(seasonsOf('Asia/Tokyo').map(({ name }) => name), ['Dec to Feb', 'Jun to Aug']);
});

test('the period is called a year only if it is one', () => {
  const title = (from, count) => periodTitle(dayOf(...from), count);
  assert.equal(title([2025, 1, 1], 365), 'Your whole year at the meter');
  assert.equal(title([2024, 1, 1], 366), 'Your whole year at the meter');
  assert.equal(title([2022, 4, 12], 1096), 'Your three years at the meter');
  assert.equal(title([2005, 7, 1], 7305), 'Your 20 years at the meter');
  assert.equal(title([2025, 1, 1], 300), 'Jan to Oct 2025 at the meter');
  assert.equal(title([2024, 2, 10], 420), 'Feb 2024 to Apr 2025 at the meter');
  assert.equal(title([2025, 3, 2], 5), 'Mar 2025 at the meter');
});

test('days in a row are named once', () => {
  const name = (from, length) => plain(weekName(dayOf(...from), length));
  assert.equal(name([2025, 4, 17], 7), '17 to 23 April 2025');
  assert.equal(name([2025, 4, 28], 7), '28 April to 4 May 2025');
  assert.equal(name([2024, 12, 30], 7), '30 December 2024 to 5 January 2025');
  assert.equal(name([2025, 4, 17], 1), '17 April 2025');
  assert.equal(plain(hourText(23)), '11 pm to 12 am');
});

// ---- The period

const BATTERY = { capacity: 5, power: 2 };
const look = (readings, { zone = 'UTC', plan = TWO_RATES, strategy = 'any' } = {}) => {
  const coverage = fullCoverage(readings);
  let last = coverage.start;
  readings.start.forEach((start, i) => {
    if (start > last) coverage.gaps.push({ start: last, end: start });
    last = start + readings.minutes[i];
  });
  return examineBattery({ readings, coverage, plan, zone, battery: BATTERY, strategy, efficiency: 0.9 });
};

test('grouped columns are average powers, and only all-missing cells count as missing', () => {
  const picture = {
    count: 4, slots: 1, minutes: new Float32Array([60, 60, 0, 0]), why: new Uint8Array([KNOWN, KNOWN, NO_READINGS, OUTSIDE]),
    import: new Float32Array([1, 3, 0, 0]), export: new Float32Array([0, 1, 0, 0]), delivered: new Float32Array([0, 2, 0, 0]), gridCharge: new Float32Array(4), solarCharge: new Float32Array([0, 1, 0, 0])
  };
  const each = gatherColumns(picture, 'without', 1000);
  assert.deepEqual([each.columns, [...each.bought], [...each.why]], [4, [1, 3, 0, 0], [KNOWN, KNOWN, NO_READINGS, OUTSIDE]]);
  const pairs = gatherColumns(picture, 'without', 2.9);
  assert.deepEqual([pairs.columns, [...pairs.bought], [...pairs.sent], [...pairs.why]], [2, [2, 0], [0.5, 0], [KNOWN, NO_READINGS]]);
  assert.deepEqual([...gatherColumns(picture, 'with', 2).bought], [1, 0]);
  const one = gatherColumns(picture, 'without', 1);
  assert.deepEqual([[...one.bought], [...one.why]], [[2], [KNOWN]]); // a gap does not make the average lower
  assert.ok(hasGaps(picture) && !hasGaps({ why: new Uint8Array([KNOWN, OUTSIDE, SKIPPED]) }));
});

test('columns of days are averages of the days with readings', () => {
  const readings = keep(hourlyReadings('2025-01-01', '2025-02-20', (date) => ({ 18: date.getUTCDate() }), () => ({ 12: 1 })), (date) => date.getUTCMonth() !== 0 || date.getUTCDate() < 11 || date.getUTCDate() > 20);
  const { days } = look(readings);
  const all = gatherDays(days, 'without', { from: 0, count: 50, columns: 50 });
  assert.deepEqual([all.bought[4], all.isKnown[9], all.isKnown[10], all.bought[10], all.isKnown[20]], [5, true, false, 0, true]);
  const tens = gatherDays(days, 'without', { from: 0, count: 50, columns: 5 });
  assert.deepEqual([tens.bought[0], tens.isKnown], [5.5, [true, false, true, true, true]]);
  const later = gatherDays(days, 'without', { from: 5, count: 3, columns: 3 });
  assert.deepEqual(later.bought, [6, 7, 8]);
});

test('the marker of a week stays in the chart and can be seen', () => {
  const span = { from: 3, count: 365 };
  for (const width of [230, 1100]) {
    for (const start of [3, 100, 361]) {
      const { x, width: size } = markAt(span, { start, length: 7 }, width);
      assert.ok(x >= 0 && x + size <= width + 1e-9 && size >= 10);
    }
  }
  assert.ok(markAt({ from: 0, count: 7305 }, { start: 7298, length: 7 }, 1100).width >= 10);
  assert.deepEqual(markAt({ from: 0, count: 5 }, { start: 0, length: 5 }, 300), { x: 0, width: 300 });
});

test('a week hour by hour has the same kWh as its days', () => {
  for (const strategy of ['any', 'grid']) {
    for (const zone of ['UTC', 'Australia/Sydney']) {
      const { picture, days } = look(YEAR, { strategy, zone });
      const offset = picture.first - days.first;
      for (const start of [0, 100, 274]) { // clocks go forward in the last of them
        const hours = weekHours(picture, start, 7);
        const week = daysTogether(days, start + offset, 7);
        const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-3, `${strategy}, ${zone}, ${start}: ${actual} is not ${expected}`);
        near(total(hours.home) + total(hours.supplied), week.without.import);
        near(total(hours.home) + total(hours.charged), week.with.import);
        near(total(hours.sent) + total(hours.stored), week.without.export);
        near(total(hours.sent), week.with.export);
        const isPart = zone === 'Australia/Sydney' && start === 0; // the file starts at 11 am there
        assert.deepEqual(runs(hours.isMissing), isPart ? [[0, 11]] : []);
        assert.equal(week.missing, isPart ? 660 : 0);
      }
    }
  }
  const { picture } = look(keep(YEAR, (date) => date.getUTCMonth() !== 0 || date.getUTCDate() !== 2 || date.getUTCHours() > 5));
  assert.deepEqual(runs(weekHours(picture, 0, 7).isMissing), [[24, 6]]);
});

test('peak hours of a week follow the plan and the clocks', () => {
  const plan = planOf(0.2, [period(0.4, 15, 21, { days: [1, 2, 3, 4, 5] })]);
  // Monday 7 April 2025, after clocks in Sydney went back on Sunday.
  for (const zone of ['UTC', 'Australia/Sydney']) {
    assert.deepEqual(peakQuarters(createSchedule(plan, zone), zone, dayOf(2025, 4, 4), 4), { bands: [[60, 24], [96 * 3 + 60, 24]], name: 'Highest rate' }, zone);
  }
  // A plan on standard time has its hours one later on the wall in daylight saving.
  const standard = createSchedule({ ...plan, clock: 'standard' }, 'Australia/Sydney');
  assert.deepEqual(peakQuarters(standard, 'Australia/Sydney', dayOf(2025, 4, 4), 4).bands, [[64, 24], [96 * 3 + 60, 24]]);
});

test('steps and runs', () => {
  assert.equal(steps([10, 0], 50, { step: 5 }), 'M0 50V40H5V50H10V50Z');
  assert.equal(steps([10], 50, { step: 5, down: true, left: 2 }), 'M2 50V60H7V50Z');
  assert.deepEqual(runs([true, true, false, true]), [[0, 2], [3, 1]]);
  assert.deepEqual(runs([]), []);
});

const AUSTRALIA = seasonsOf('Australia/Hobart');

test('what is said about the power bought and sent is true for the figures', () => {
  const winter = [0, 0, 0, 0, 0, 30, 30, 30, 0, 10, 0, 0];
  const even = new Array(12).fill(10);
  const evening = new Array(24).fill(0).map((_, hour) => (hour >= 17 && hour < 20 ? 10 : 0.1));
  const say = (rest) => plain(boughtNote({ side: 'with', without: 200, withIt: 100, hours: evening, left: even, seasons: AUSTRALIA, ...rest }));
  assert.equal(say({}), '50% less than without the battery.');
  assert.equal(say({ left: winter }), '50% less than without the battery. More than half of what is left is bought in winter.');
  assert.equal(say({ left: winter, seasons: seasonsOf('Asia/Tokyo') }), '50% less than without the battery. More than half of what is left is bought from June to August.');
  assert.equal(say({ withIt: 214, left: winter }), '7% more than without the battery.');
  assert.equal(say({ withIt: 200 }), 'About the same as without the battery.');
  assert.equal(say({ withIt: 0, left: new Array(12).fill(0) }), '100% less than without the battery.');
  assert.equal(say({ without: 0, withIt: 0 }), 'No power was bought without the battery either.');
  assert.equal(say({ side: 'without' }), 'At least half of it was between 5 pm and 7 pm.');
  assert.equal(say({ side: 'without', hours: new Array(24).fill(1) }), 'It was spread through the day.');
  assert.equal(say({ side: 'without', without: 0 }), 'No power was bought from the grid.');
  const sent = (side, without, withIt) => sentNote({ side, without, withIt, feedIn: '5c' });
  assert.equal(sent('without', 10, 4), 'Spare solar, earning 5c a kWh.');
  assert.equal(sent('with', 10, 4), 'The rest went into the battery.');
  assert.equal(sent('with', 10, 10), 'About the same as without the battery.');
  for (const side of ['without', 'with']) assert.equal(sent(side, 0, 0), 'This home sends no solar to the grid.');
});

test('the power bought is counted on the clock of the picture, whatever the clock of the plan', () => {
  // 2 kWh at 6 pm on Sydney clocks, all year.
  const { toLocal } = timeZone('Australia/Sydney');
  const start = toLabel(2024, 12, 31, 14 * 60);
  const readings = readingsFrom(start, 60, Array.from({ length: 365 * 24 }, (_, i) => (toLocal(start + i * 60) % DAY === 18 * 60 ? 2 : 0)));
  for (const clock of ['local', 'standard']) {
    const details = look(readings, { zone: 'Australia/Sydney', plan: { ...TWO_RATES, clock } });
    const { bought } = describePeriod(details, 'without', { seasons: AUSTRALIA, feedIn: '5c' });
    assert.equal(plain(bought), 'At least half of it was between 6 pm and 7 pm.', clock);
    assertClose(assert, boughtByHour(details.picture)[18], 730);
    assertClose(assert, total(byMonth(details.days.first, details.days.without.import)), 730);
  }
});

test('the months in the table of the period say if something is missing', () => {
  const readings = keep(hourlyReadings('2025-01-10', '2025-04-01', () => ({ 18: 1 })), (date) => date.getUTCMonth() !== 1 || date.getUTCDate() !== 9);
  assert.deepEqual(monthRows(look(readings)).map(([name]) => name), ['January 2025 (part)', 'February 2025 (part missing)', 'March 2025']);
  // The file ends an hour into the last day of March.
  const cut = readingsFrom(toLabel(2025, 3, 1), 60, new Array(30 * 24 + 1).fill(1));
  assert.deepEqual(monthRows(look(cut)).map(([name]) => name), ['March 2025 (part)']);
});

test('the hour that comes twice as clocks go back is drawn as an average, and does not stretch the scale', () => {
  const start = toLabel(2024, 12, 31, 14 * 60);
  const { picture, days } = look(readingsFrom(start, 60, new Array(365 * 24).fill(1)), { zone: 'Australia/Sydney', plan: planOf(0.2) });
  assert.deepEqual(picture.hour, { up: 1, down: 0 });
  const hours = weekHours(picture, dayOf(2025, 4, 6) - picture.first, 1);
  assert.deepEqual(hours.home, new Array(24).fill(1));
  assert.equal(daysTogether(days, dayOf(2025, 4, 6) - days.first, 1).without.import, 25); // the day has all of it
});

// ---- One week

test('the story of a week fits what happened', () => {
  const week = { saved: 20.706, length: 7, without: { import: 78, export: 83 }, with: { import: 20, export: 18 }, gridCharge: 0, fullDays: 6, known: 7 * DAY, missing: 0, gained: 0 };
  const say = (rest) => {
    const { amount, about, story } = describeWeek({ ...week, ...rest }, '$');
    return [amount, about, story];
  };
  assert.deepEqual(say({}), ['$20.71', 'saved in these seven days', 'The battery fills up on six of these seven days.']);
  assert.equal(say({ fullDays: 7 })[2], 'The battery fills up every day.');
  assert.equal(say({ fullDays: 0 })[2], 'The battery does not fill up on any of these days.');
  assert.equal(say({ with: { import: 60, export: 5 } })[2], 'Nearly all the spare solar goes into the battery.');
  assert.match(say({ with: { import: 5, export: 18 } })[2], /^The battery supplies nearly everything/);
  assert.match(say({ gridCharge: 30 })[2], /^The battery took 30 kWh from the grid at the lowest rate/);
  assert.deepEqual(say({ saved: -1.5 }), ['$1.50', 'more than without the battery in these seven days', 'What the battery gave back was worth less than what went into it.']);
  assert.match(say({ saved: -1.5, gained: 4 })[2], / The battery ends with more stored than at the start, to use later\.$/);
  assert.deepEqual(say({ saved: -0.001, without: { import: 78, export: 0 }, with: { import: 78, export: 0 } }), ['$0.00', 'saved in these seven days', 'There was no spare solar to store.']);
  assert.equal(say({ with: { import: 78, export: 83 } })[2], 'The battery took in almost nothing.');
  assert.deepEqual(say({ missing: 300 }).slice(1), ['saved in the readings there are for these seven days', 'Some readings are missing, so this is not the whole amount. The battery fills up on six of these seven days.']);
  assert.equal(say({ known: 60, missing: 7 * DAY - 60 })[0], 'No readings'); // an hour from a file on another clock
  assert.equal(say({ known: 120, missing: 7 * DAY - 60 })[0], '$20.71'); // two hours of a week that the clocks make an hour longer
  assert.deepEqual(say({ length: 1, fullDays: 1 }).slice(1), ['saved in this day', 'The battery fills up.']);
  assert.equal(exactMoney(-1234.5, '£'), '−£1,234.50');
});

// ---- A typical day

test('an average day splits into what is supplied, bought, stored and sent', () => {
  for (const strategy of ['any', 'grid']) {
    const { typical } = look(YEAR, { strategy });
    for (const months of [null, [6, 7, 8], [2]]) {
      const hours = dayHours(typical, { months, days: 'all' });
      const day = averageDay(typical, { months, days: 'all' });
      for (const list of Object.values(hours)) assert.equal(list.length, 24);
      assertClose(assert, total(hours.home) + total(hours.supplied), 4.9, 'used');
      assertClose(assert, total(hours.sent) + total(hours.stored), 4.1, 'spare');
      assert.ok(day);
    }
  }
  const none = dayHours(look(hourlyReadings('2025-01-01', '2025-02-01', () => ({ 18: 1 }))).typical, { months: [6], days: 'all' });
  assert.ok(none.home.every((value) => value === null) && none.sent.every((value) => value === null));
});

test('the day starts at the hour in which the battery does the most', () => {
  const flat = new Array(24).fill(0);
  const at = (hour, value = 1) => flat.map((_, i) => (i === hour ? value : 0));
  assert.equal(busiestHour({ supplied: at(18), stored: at(12, 3), charged: flat }), 18);
  assert.equal(busiestHour({ supplied: flat, stored: at(12), charged: at(3, 2) }), 3);
  assert.equal(busiestHour({ supplied: flat, stored: flat, charged: flat }), 0);
  assert.equal(busiestHour({ supplied: new Array(24).fill(null), stored: new Array(24).fill(null), charged: flat }), 0);
});

test('names of the highest rate do not cover each other or the corner', () => {
  const corner = 170;
  for (const width of [230, 288, 800]) {
    for (const bands of [[[0.6, 0.85]], [[0.3, 0.4], [0.6, 0.85]], [[0, 0.25], [0.9, 1]], [[0.29, 0.32], [0.34, 0.37], [0.4, 0.42]]]) {
      const size = 'Peak, 44c'.length * 7.2 * 1.2;
      const names = placeNames(bands.map(([from, to]) => [from * width, to * width]), 'Peak, 44c', corner, width);
      assert.ok(names.length > 0);
      names.forEach(({ middle, row }, i) => {
        assert.ok(middle - size / 2 >= -0.01 && middle + size / 2 <= width + 0.01);
        assert.ok(row > 0 || middle - size / 2 > corner);
        assert.ok(names.slice(i + 1).every((other) => other.row !== row || Math.abs(other.middle - middle) > size));
      });
    }
  }
});

test('the story of a day and of an hour', () => {
  const at = (from, to, value) => Array.from({ length: 24 }, (_, hour) => (hour >= from && hour < to ? value : 0));
  const none = at(0, 0, 0);
  const day = (rest) => plain(dayStory({ supplied: at(17, 21, 1), stored: at(9, 13, 1), charged: none, ...rest }));
  assert.equal(day({}), 'Most of the spare solar that is stored goes into the battery between 9 am and 12 pm. Most of what the battery supplies is used between 5 pm and 8 pm.');
  assert.match(day({ stored: none, charged: at(1, 3, 2) }), /^Most of what it takes from the grid goes in between 1 am and 3 am\. Most of what/);
  assert.equal(day({ supplied: none, stored: none }), 'The battery does almost nothing on a day like this.');
  assert.match(day({ supplied: none }), /^The battery charges, but gives almost nothing back/);
  const hour = (rest) => hourStory({ supplied: 0, stored: 0, charged: 0, rate: 0.44, feedIn: 0.05, currency: { id: 'dollar', symbol: '$' }, ...rest });
  assert.equal(hour({ supplied: 1.56 }), 'The battery avoids about 69c of bought power in this hour.');
  assert.equal(hour({ supplied: 5 }), 'The battery avoids about $2.20 of bought power in this hour.');
  assert.equal(hour({ supplied: 1.56, rate: null }), 'The battery supplies power that would have been bought.');
  assert.equal(hour({ stored: 1 }), 'Solar that would earn 5c a kWh is kept for later.');
  assert.equal(hour({ stored: 1, feedIn: 0 }), 'Solar that would earn nothing is kept for later.');
  assert.equal(hour({ charged: 1, stored: 1 }), 'The battery charges from the grid.');
  assert.equal(hour({}), 'The battery makes little difference in this hour.');
});

test('hours at the highest rate have a name only if it is that of all of them', () => {
  assert.deepEqual(nameHours(new Set(['Peak'])), { rate: 'Peak', hours: 'Peak hours' });
  assert.deepEqual(nameHours(new Set(['Off-peak'])), { rate: 'Off-peak', hours: 'Highest rate' });
  for (const names of [[], [null], ['Peak', null], ['Peak', 'Evening']]) assert.deepEqual(nameHours(new Set(names)), { rate: 'Highest rate', hours: 'Highest rate' });
});

test('the hours that are marked have the name and the price that they have in those months', () => {
  const plan = planOf(0.2, [period(0.5, 15, 21, { name: 'Peak', months: [12, 1, 2] }), period(0.3, 16, 20, { name: 'Shoulder', months: [6, 7, 8] })]);
  assert.deepEqual(highestHours(plan, [12, 1, 2], 'all'), { bands: [[900, 1260]], rate: 0.5, name: 'Peak' });
  assert.deepEqual(highestHours(plan, [6, 7, 8], 'all'), { bands: [[960, 1200]], rate: 0.3, name: 'Shoulder' });
  assert.deepEqual(highestHours(plan, [4], 'all').bands, []);
  assert.deepEqual(highestHours(plan, null, 'all').bands, []); // not all alike
  // The rate for all other times is the highest, or two names share it.
  assert.equal(highestHours(planOf(0.4, [period(0.1, 0, 6, { name: 'Night' })]), null, 'all').name, 'Highest rate');
  assert.equal(highestHours(planOf(0.2, [period(0.4, 6, 9, { name: 'Peak' }), period(0.4, 9, 11, { name: 'Evening' })]), null, 'all').name, 'Highest rate');
  const names = (month) => peakQuarters(createSchedule(plan, 'UTC'), 'UTC', dayOf(2025, month, 8), 7);
  assert.deepEqual([names(1).name, names(7).name, names(7).bands.length, names(4).bands.length], ['Peak hours', 'Highest rate', 7, 0]);
});

test('a plan on standard time has notes with how far the clock on the wall is ahead, and any other has none', () => {
  const said = (clock, zone) => {
    const { note, about, label, hourHead, nameOf, onWall } = standardTime({ clock }, zone, 2025);
    return [note?.map(plain) ?? null, about, label, hourHead, plain(nameOf(18)), onWall(23) && plain(onWall(23))];
  };
  assert.deepEqual(said('standard', 'Australia/Hobart'), [
    ['Hours are in standard time, like your plan.', 'During daylight saving, the clock on the wall is 1 hour ahead.'], ' These hours are in standard time.', 'Hours are in standard time, like your plan. ',
    'Hour, standard time', '6 pm to 7 pm, standard time', 'During daylight saving, this is 12 am to 1 am on the clock on the wall.'
  ]);
  assert.match(said('standard', 'Australia/Lord_Howe')[0][1], /30 minutes ahead/);
  for (const [clock, zone] of [['local', 'Australia/Hobart'], ['standard', 'Australia/Brisbane']]) assert.deepEqual(said(clock, zone), [null, '', '', 'Hour', '6 pm to 7 pm', null]);
  assert.deepEqual([hourText(18, 60), hourText(23, 60), hourText(18, 30)].map(plain), ['7 pm to 8 pm', '12 am to 1 am', '6:30 pm to 7:30 pm']);
});

test('a chosen week belongs to its file and to the choices about it', () => {
  const [exam, other] = [{ key: 'a' }, { key: 'b' }];
  assert.equal(weekKey({ id: 1 }, exam), weekKey({ id: 1 }, exam));
  assert.notEqual(weekKey({ id: 1 }, exam), weekKey({ id: 2 }, exam)); // two files with the same choices
  assert.notEqual(weekKey({ id: 1 }, exam), weekKey({ id: 1 }, other));
});

// ---- The bill and the months

test('the heading of the bill says which way it goes', () => {
  assert.equal(billTitle(1679.2, 892.4, '$'), 'Your bill falls from $1,679 to $892 a year');
  assert.equal(billTitle(900, 1000, '$'), 'Your bill rises from $900 to $1,000 a year');
  assert.equal(billTitle(900.2, 899.8, '$'), 'Your bill stays at $900 a year');
  assert.equal(billTitle(300, -40, '$'), 'Your yearly bill of $300 becomes a credit of $40');
  assert.equal(billTitle(-50, 20, '$'), 'Your yearly credit of $50 becomes a bill of $20');
  assert.equal(billTitle(-343, -799, '£'), 'Your credit grows from £343 to £799 a year');
  assert.equal(billTitle(-799, -343, '£'), 'Your credit shrinks from £799 to £343 a year');
  assert.equal(billTitle(-50.2, -49.8, '$'), 'Your credit stays at $50 a year');
  assert.equal(billTitle(3, -0.3, '$'), 'Your bill falls from $3 to $0 a year');
});

test('parts of the bill are named, and rounding is noticed', () => {
  const name = (kind, own = null, isOnly = false) => partName({ kind, name: own }, isOnly);
  assert.deepEqual([name('rate', 'Peak'), name('rate', 'Solar soak'), name('other'), name('other', null, true), name('supply'), name('credit')],
    ['Peak power', 'Solar soak', 'Power at other times', 'Power', 'Daily supply charge', 'Solar credit you earn']);
  assert.ok(addsUp([{ without: 10.4, with: 5 }, { without: 3, with: -2 }], { without: 13.4, with: 3 }));
  assert.ok(!addsUp([{ without: 10.4, with: 5 }, { without: 3.4, with: -2 }], { without: 13.8, with: 3 }));
});

test('the heading of the months is true for the savings', () => {
  const say = (saved, spare = new Array(12).fill(1), stored = spare, seasons = AUSTRALIA, { estimated = [], gives = stored } = {}) =>
    describeMonths(saved.map((amount, m) => ({ saved: amount, estimated: estimated.includes(m + 1) })), seasons, { spare, stored, gives }, '$');
  const dip = [67, 66, 74, 82, 67, 37, 48, 63, 64, 78, 73, 69];
  const sun = [9, 8, 7, 6, 4, 2, 2, 4, 6, 7, 8, 9];
  assert.equal(say(dip).reason, null);
  assert.deepEqual(say(dip, sun), { title: 'It saves you less in winter', reason: 'There is less spare solar to store then, so the battery has less to give back.' });
  assert.equal(say(dip, sun, new Array(12).fill(1)).reason, null); // it stored as much as ever
  assert.equal(say(dip, sun, sun, seasonsOf('Asia/Tokyo')).title, 'It saves you less from June to August');
  assert.equal(say([21, 22, 32, 40, 49, 51, 54, 53, 45, 37, 29, 24]).title, 'It saves you less in summer');
  assert.equal(say(new Array(12).fill(50)).title, 'It saves you about the same every month');
  assert.equal(say(new Array(12).fill(0.001)).title, 'It saves you nothing in any month');
  assert.equal(say(new Array(12).fill(0.45)).title, 'It changes your bill by less than $1 in every month'); // $5 a year
  assert.equal(say(new Array(12).fill(-3)).title, 'What it does to your bill each month');
  // It is less by more than 15% of the average month.
  const winterAt = (amount) => [60, 60, 60, 60, 60, amount, amount, amount, 60, 60, 60, 60];
  const cut = (share) => (share * 60 * 9) / (12 - 3 * share); // winter months at this share of the average of all twelve
  assert.equal(say(winterAt(cut(0.845))).title, 'It saves you less in winter');
  assert.equal(say(winterAt(cut(0.855))).title, 'What it saves you each month');
  const lit = winterAt(cut(0.845));
  assert.notEqual(say(dip, lit).reason, null);
  assert.equal(say(dip, winterAt(cut(0.855))).reason, null);
  // A month outside the season is lower than the season.
  assert.equal(say([67, 66, 74, 5, 67, 37, 48, 63, 64, 78, 73, 69]).title, 'What it saves you each month');
  // A battery that gives back as much as ever has another reason.
  assert.equal(say(dip, sun, sun, AUSTRALIA, { gives: new Array(12).fill(1) }).reason, null);
  // Months with too little data are no ground for a claim.
  const but = (list, ...months) => list.map((value, m) => (months.includes(m + 1) ? null : value));
  assert.equal(say(dip, but(sun, 6), but(sun, 6), AUSTRALIA, { estimated: [6] }).reason, 'There is less spare solar to store then, so the battery has less to give back.');
  assert.equal(say(dip, but(sun, 6, 7), but(sun, 6, 7)).reason, null);
  assert.equal(say(dip, sun, sun, AUSTRALIA, { estimated: [6, 7] }).title, 'What it saves you each month');
  assert.equal(say(dip, sun, sun, AUSTRALIA, { estimated: [1, 2, 3, 4] }).title, 'What it saves you each month');
});

test('a month without data does not make a season look dark', () => {
  // The same sun all year, less use in winter, and no readings in June.
  const readings = keep(hourlyReadings('2025-01-01', '2026-01-01', (date) => ({ 18: [5, 6, 7].includes(date.getUTCMonth()) ? 1 : 5 }), () => ({ 12: 6 })), (date) => date.getUTCMonth() !== 5);
  const { days } = look(readings);
  const flows = flowsByMonth(days);
  assert.deepEqual(flows.spare, [6, 6, 6, 6, 6, null, 6, 6, 6, 6, 6, 6]);
  const result = calculate({ readings, coverage: fullCoverage(readings), plan: TWO_RATES, zone: 'UTC', quotes: [{ ...quoteAt(6000), ...BATTERY }], efficiency: 0.9, wear: 0 });
  const { title, reason } = describeMonths(monthlySavings(result, result.quotes[0].strategies.any), AUSTRALIA, flows, '$');
  assert.deepEqual([title, reason], ['It saves you less in winter', null]);
});

// ---- The details behind the charts

test('the charts are about the chosen quote, or the one in the headline', () => {
  const quotes = [{ id: '1' }, { id: '2' }];
  const answer = { quotes, words: { featured: quotes[1] } };
  assert.equal(shownQuote(answer, { quoteId: null }).id, '2');
  assert.equal(shownQuote(answer, { quoteId: '1' }).id, '1');
  assert.equal(shownQuote(answer, { quoteId: 'gone' }).id, '2');
});

test('the details of a battery are worked out once, and a later request wins', async () => {
  const jobs = [];
  const lane = { run: (name, input) => new Promise((finish) => jobs.push({ name, input, finish })) };
  let done = 0;
  const details = createCloseUps(lane, () => { done++; });
  const answer = { key: 'a', inputs: { exam: { readings: 1, coverage: 2, zone: 'UTC' }, plan: 3, efficiency: 0.9 } };
  const [one, two] = [{ id: '1', capacity: 5, power: 2, best: 'any' }, { id: '2', capacity: 9, power: 4, best: 'grid' }];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  assert.equal(details(answer, one), null);
  assert.equal(details(answer, one), null);
  assert.equal(jobs.length, 1, 'asked once');
  assert.deepEqual(jobs[0].input, { readings: 1, coverage: 2, zone: 'UTC', plan: 3, efficiency: 0.9, battery: { capacity: 5, power: 2 }, strategy: 'any' });
  details(answer, two);
  jobs[0].finish(STALE);
  jobs[1].finish({ result: 'second' });
  await settle();
  assert.deepEqual([details(answer, two), done], [{ details: 'second' }, 1]);
  assert.equal(details(answer, one), null); // asked again
  assert.equal(jobs.length, 3);
  jobs[2].finish({ error: { code: 'x' } });
  await settle();
  assert.deepEqual([details(answer, one), done, jobs.length], [{ failed: true }, 2, 3]);
});
