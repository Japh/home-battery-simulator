import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleNem12 } from '../site/js/example.js';
import { parseNem12 } from '../site/js/nem12.js';
import { addGroup, checkPlanEntry, newPlan, newTime, summarisePlan, timeFrom } from '../site/js/page/plan-entry.js';
import { derive, exampleState, keepPrevious, newState, setAside, startReading, takeFile } from '../site/js/page/page-state.js';
import { comparedHours, describeBars, describeDifference, fillInTimes, hoursInPlace, placedClock, labelsText, markTyped, sourceText, undoFileTimes, useFileTimes, warningNews } from '../site/js/page/plan-times.js';
import { placeHours } from '../site/js/page/times-note.js';
import { calculate } from '../site/js/results.js';
import { channelLine, dates, dayLine, parse } from './nem12-data.js';

const YEAR = 2025;
const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const at = (days, from, to) => ({ days, from: from * 60, to: to * 60 });
const [HOBART, MELBOURNE, SYDNEY, BRISBANE, PERTH] = ['Hobart', 'Melbourne', 'Sydney', 'Brisbane', 'Perth'].map((city) => `Australia/${city}`);

const labels = (rates = [{ name: 'Peak', times: [at(WEEKDAYS, 15, 20)] }], rest = {}) => ({ zone: HOBART, clock: 'standard', rates, rest: 'Off-peak', ...rest });
const PEAK = labels();
const LATER = labels([{ name: 'Peak', times: [at(WEEKDAYS, 16, 21)] }]);
const THREE = labels([{ name: 'Peak', times: [at(WEEKDAYS, 15, 20)] }, { name: 'Shoulder', times: [at(EVERY_DAY, 7, 15)] }]);
const LOCAL = labels(undefined, { clock: 'local' });
const QUEENSLAND = labels(undefined, { zone: BRISBANE, clock: 'local' });

const DAYS = dates('20250101', 365);
const flow = (suffix, kwh) => [channelLine(suffix), ...DAYS.map((day) => dayLine(day, [], { fill: kwh }))];
const HOME = parse(...flow('E1', 0.4), ...flow('B1', 0.2));
let nextFile = 1;
const fileWith = (suggestedTimes) => ({ id: nextFile++, name: 'home.csv', data: { ...HOME, suggestedTimes }, converted: null });

function stateWith(suggested, zone = HOBART) {
  const state = newState(zone);
  if (suggested !== undefined) take(state, suggested);
  return state;
}
function take(state, suggested) {
  takeFile(state, fileWith(suggested));
  return fillInTimes(state, YEAR);
}
function typeTimes(plan, from, to, { days = 'weekdays', clock = plan.clock, rate = '44', other = '27' } = {}) {
  Object.assign(plan, { type: 'times', clock, other, feedIn: '5', supply: '110' });
  plan.groups[0].rate = rate;
  Object.assign(plan.groups[0].times[0], { days, from, to });
  markTyped(plan);
}
const finishPlan = (plan) => {
  Object.assign(plan, { type: 'times', other: '27', feedIn: '5', supply: '110' });
  for (const group of plan.groups) group.rate ||= '44';
};
const finishQuote = (state) => {
  Object.assign(state.quotes.list[0], { price: '6100', capacity: '9.6', power: '4', warranty: '10' });
  state.asked = true;
};
const ratesOf = ({ groups }) => groups.map(({ name, rate, times }) => [name, rate, ...times.map(({ days, from, to }) => `${days} ${from}-${to}`)]);
const see = (state) => derive(state, YEAR).times;
const source = (state) => sourceText(state, see(state));
const plain = (text) => text?.replaceAll('\u00A0', ' ');
// What someone entered, without the counter for ids.
const entered = ({ next, undo, ...plan }) => structuredClone(plan);

test('times in a plan become fields, and the same times again', () => {
  const cases = [[EVERY_DAY, 0, 24, 'every', '00:00', '00:00'], [WEEKDAYS, 15, 20.5, 'weekdays', '15:00', '20:30'], [[0, 6], 22, 6, 'weekend', '22:00', '06:00'], [[1, 3], 7.25, 24, 'choose', '07:15', '00:00']];
  for (const [days, from, to, set, fromText, toText] of cases) {
    const time = timeFrom(9, at(days, from, to));
    assert.deepEqual(time, { id: 9, days: set, chosen: set === 'choose' ? days : [], from: fromText, to: toText });
    const plan = newPlan();
    finishPlan(plan);
    plan.groups[0].times = [time];
    const [period] = checkPlanEntry(plan).plan.periods;
    assert.deepEqual([period.days, period.from, period.to], [days, from * 60, to * 60]);
  }
});

test('labels fill in the times and the clock, but no plan type and no price', () => {
  const state = stateWith(PEAK);
  const { plan } = state;
  assert.deepEqual(ratesOf(plan), [['Peak', '', 'weekdays 15:00-20:00']]);
  assert.deepEqual([plan.clock, plan.timesFrom, plan.type, plan.other, plan.feedIn, plan.supply, plan.groups[0].months], ['standard', 'file', null, '', '', '', 'all']);
  finishPlan(plan);
  assert.equal(derive(state, YEAR).plan.plan.clock, 'standard');
  assert.equal(see(state).difference, 'same');
  assert.equal(new Set(stateWith(THREE).plan.groups.flatMap(({ id, times }) => [id, ...times.map((time) => time.id)])).size, 4);
  // One rate all day keeps them for later, and compares nothing.
  plan.type = 'flat';
  assert.equal(see(state).difference, null);
});

test('prices already entered stay with their rates', () => {
  const state = newState(HOBART);
  finishPlan(state.plan);
  assert.equal(take(state, THREE), true);
  assert.deepEqual(ratesOf(state.plan), [['Peak', '44', 'weekdays 15:00-20:00'], ['Shoulder', '', 'every 07:00-15:00']]);
  assert.deepEqual([state.plan.other, state.plan.feedIn, state.plan.supply], ['27', '5', '110']);
});

test('without labels, or with labels from elsewhere, nothing happens', () => {
  for (const [suggested, zone] of [[null, HOBART], [undefined, HOBART], [PEAK, PERTH], [PEAK, BRISBANE], [QUEENSLAND, HOBART]]) {
    const state = newState(zone);
    const before = entered(state.plan);
    assert.equal(take(state, suggested), false);
    assert.deepEqual(entered(state.plan), before);
    assert.deepEqual([see(state).suggested, source(state)], [null, null]);
  }
  assert.equal(take(newState(MELBOURNE), PEAK), true); // the same clocks as in Hobart
});

test('a new file replaces times from the one before, and leaves them if it has none', () => {
  const state = stateWith(PEAK);
  state.plan.groups[0].rate = '44';
  assert.equal(take(state, LATER), true);
  assert.deepEqual(ratesOf(state.plan), [['Peak', '44', 'weekdays 16:00-21:00']]);
  startReading(state, 'next.csv');
  state.plan.type = 'times';
  assert.equal(source(state), null); // no file is loaded
  assert.equal(take(state, null), false);
  assert.deepEqual(ratesOf(state.plan), [['Peak', '44', 'weekdays 16:00-21:00']]);
  assert.equal(source(state), 'These days and times came from labels in a file, but those no longer apply. Check them against your plan.');
});

test('hours that someone typed are never changed by a file, a place or going back to a file', () => {
  const state = newState(HOBART);
  typeTimes(state.plan, '16:00', '21:00', { clock: 'local' });
  const before = entered(state.plan);
  const isUntouched = (what) => assert.deepEqual(entered(state.plan), before, what);
  assert.equal(take(state, PEAK), false);
  isUntouched('a file');
  assert.equal(see(state).difference, 'different');
  for (const zone of [BRISBANE, SYDNEY, HOBART]) {
    state.meter.zone = zone;
    assert.equal(fillInTimes(state, YEAR), false);
    isUntouched(zone);
  }
  startReading(state, 'bad.csv');
  keepPrevious(state);
  assert.equal(fillInTimes(state, YEAR), false);
  isUntouched('keep using');
  assert.equal(take(state, THREE), false);
  isUntouched('another file');
  // A single typed hour is enough.
  const half = newState(HOBART);
  half.plan.groups[0].times[0].to = '20:00';
  markTyped(half.plan);
  assert.equal(take(half, PEAK), false);
});

test('times that were filled in and then changed count as typed', () => {
  const state = stateWith(PEAK);
  finishPlan(state.plan);
  state.plan.groups[0].times[0].to = '21:00';
  markTyped(state.plan);
  assert.equal(source(state), null);
  assert.equal(see(state).difference, 'different');
  assert.equal(take(state, LATER), false);
  assert.equal(state.plan.groups[0].times[0].to, '21:00');
  state.plan.groups[0].times[0].to = '20:00';
  takeFile(state, fileWith(PEAK));
  assert.deepEqual([see(state).difference, source(state)], ['same', null]);
});

test('a rate with a price is not removed to fill in times', () => {
  const state = newState(HOBART);
  const shoulder = addGroup(state.plan);
  markTyped(state.plan);
  shoulder.rate = '30';
  assert.equal(take(state, PEAK), false);
  assert.deepEqual(state.plan.groups.map(({ name }) => name), ['Peak', 'Shoulder']);
  shoulder.rate = ' ';
  assert.equal(take(state, PEAK), true);
  assert.deepEqual(state.plan.groups.map(({ name }) => name), ['Peak']);
  // The times of an earlier file then stay, and no longer count as those of this file.
  const later = stateWith(THREE);
  finishPlan(later.plan);
  assert.equal(take(later, LATER), false);
  assert.match(source(later), /no longer apply/);
  assert.equal(see(later).difference, 'different');
});

test('an answer about daylight saving that someone gave is kept', () => {
  const state = newState(HOBART);
  state.plan.clock = 'local';
  markTyped(state.plan);
  assert.equal(take(state, PEAK), true);
  finishPlan(state.plan);
  assert.equal(state.plan.clock, 'local');
  assert.match(source(state), /^These days and times come from the labels/);
  assert.equal(see(state).difference, 'clock');
  take(state, LATER);
  assert.deepEqual([state.plan.clock, state.plan.groups[0].times[0].from], ['local', '16:00']);
  // The button replaces it, and then it is the file's.
  useFileTimes(state, YEAR);
  assert.equal(state.plan.clock, 'standard');
  take(state, LOCAL);
  assert.equal(state.plan.clock, 'local');
});

test('going back to a file or a place brings its times into use', () => {
  const state = newState(BRISBANE);
  assert.equal(take(state, PEAK), false);
  state.meter.zone = HOBART;
  assert.equal(fillInTimes(state, YEAR), true);
  const { groups } = state.plan;
  state.plan.type = 'times';
  state.meter.zone = PERTH;
  assert.equal(fillInTimes(state, YEAR), false);
  assert.match(source(state), /no longer apply/);
  state.meter.zone = HOBART;
  assert.equal(fillInTimes(state, YEAR), false);
  assert.equal(state.plan.groups, groups); // they are still there
  assert.match(source(state), /^These days and times, and the daylight saving answer, come from/);
  // Changed while a file was being read that could not be used.
  const other = newState(HOBART);
  other.plan.groups[0].times[0].from = '10:00';
  markTyped(other.plan);
  take(other, PEAK);
  startReading(other, 'bad.csv');
  other.plan.groups[0].times[0].from = '';
  keepPrevious(other);
  assert.equal(fillInTimes(other, YEAR), true);
});

// Entered rates as [name, price], and the price of all other times.
function pressed(suggested, rates, other) {
  const state = newState(HOBART);
  const { plan } = state;
  plan.groups = rates.map(([name, rate], i) => ({
    id: 10 + 2 * i, name, rate, times: [{ ...newTime(11 + 2 * i), from: `0${i}:00`, to: `0${i + 1}:00` }], months: 'some', chosenMonths: [1]
  }));
  Object.assign(plan, { type: 'times', other, clock: 'local', next: 30 });
  markTyped(plan);
  takeFile(state, fileWith(suggested));
  const before = entered(plan);
  useFileTimes(state, YEAR);
  const after = { rates: plan.groups.map(({ name, rate }) => [name, rate]), other: plan.other };
  assert.deepEqual([plan.clock, plan.timesFrom], [suggested.clock, 'file']);
  assert.ok(plan.groups.every(({ months, chosenMonths }) => months === 'all' && chosenMonths.length === 0));
  undoFileTimes(plan);
  assert.deepEqual(entered(plan), before);
  assert.equal(plan.undo, null);
  assert.equal(fillInTimes(state, YEAR), false); // not straight back again
  return after;
}

test('rates pair with the file by name, and the rest are new or removed', () => {
  // The same name, whatever its capitals.
  assert.deepEqual(pressed(PEAK, [['peak ', '44']], '27'), { rates: [['peak ', '44']], other: '27' });
  assert.deepEqual(pressed(THREE, [['Shoulder', '30'], ['PEAK', '44']], '27'), { rates: [['PEAK', '44'], ['Shoulder', '30']], other: '27' });
  // With other names it is not clear which price is for which hours, so they are asked for again.
  for (const name of ['Day', 'Night', 'Off', 'Off pk', '']) {
    assert.deepEqual(pressed(PEAK, [[name, '44']], '27'), { rates: [['Peak', '']], other: '' }, name);
  }
  assert.deepEqual(pressed(THREE, [['Day', '44']], '27'), { rates: [['Peak', ''], ['Shoulder', '']], other: '' });
  assert.deepEqual(pressed(PEAK, [['Day', '44'], ['Evening', '50']], '27'), { rates: [['Peak', '']], other: '' });
  // New ones have no price, and those left over go.
  assert.deepEqual(pressed(THREE, [['Peak', '44']], '27'), { rates: [['Peak', '44'], ['Shoulder', '']], other: '27' });
  assert.deepEqual(pressed(PEAK, [['Peak', '44'], ['Shoulder', '30']], '27'), { rates: [['Peak', '44']], other: '27' });
});

test('a plan entered the other way round gets its prices moved, only by the button', () => {
  assert.deepEqual(pressed(PEAK, [['off-PEAK', '27']], '44'), { rates: [['Peak', '44']], other: '27' });
  // The price that was there goes to the only rate without one, or nowhere.
  assert.deepEqual(pressed(THREE, [['Off-peak', '20'], ['Shoulder', '30']], '44'), { rates: [['Peak', '44'], ['Shoulder', '30']], other: '20' });
  assert.deepEqual(pressed(THREE, [['Off-peak', '20']], '44'), { rates: [['Peak', ''], ['Shoulder', '']], other: '20' });
  assert.deepEqual(pressed(PEAK, [['Peak', '44'], ['Off-peak', '20']], '30'), { rates: [['Peak', '44']], other: '20' });

  const state = newState(HOBART);
  Object.assign(state.plan.groups[0], { name: 'Off-peak', rate: '27' });
  state.plan.other = '44';
  assert.equal(take(state, PEAK), false);
  assert.deepEqual([state.plan.groups[0].rate, state.plan.other], ['27', '44']);
});

const SPELLINGS = ['Off peak', 'Offpeak', 'OFF-PEAK', 'Off\u2011peak', 'Off-peak rate', 'Non-peak', 'Out of peak', 'Outside peak'];

test('every spelling of off-peak is the rate for all other times', () => {
  for (const name of SPELLINGS) {
    // Peak at all other times, with and without hours.
    const state = newState(HOBART);
    Object.assign(state.plan.groups[0], { name, rate: '27' });
    Object.assign(state.plan, { type: 'times', other: '44' });
    const before = entered(state.plan);
    assert.equal(take(state, PEAK), false, name);
    assert.deepEqual(entered(state.plan), before, name);
    assert.deepEqual(pressed(PEAK, [[name, '27']], '44'), { rates: [['Peak', '44']], other: '27' }, name);
    assert.deepEqual(pressed(THREE, [[name, '20'], ['Shoulder', '30']], '44'), { rates: [['Peak', '44'], ['Shoulder', '30']], other: '20' }, name);
    // Without a price it is no loss, and it does not get the hours of the peak.
    const unpriced = newState(HOBART);
    unpriced.plan.groups[0].name = name;
    assert.equal(take(unpriced, PEAK), true);
    assert.deepEqual(ratesOf(unpriced.plan), [['Peak', '', 'weekdays 15:00-20:00']], name);

    // With a price at all other times, that may be the peak price.
    const reversed = newState(HOBART);
    reversed.plan.groups[0].name = name;
    reversed.plan.other = '44';
    assert.equal(take(reversed, PEAK), false, name);
    assert.equal(reversed.plan.other, '44');
  }
});

test('a price gets hours by itself only if its name means a rate in the file', () => {
  const filled = (suggested, ...rates) => {
    const state = newState(HOBART);
    state.plan.groups = rates.map(([name, rate], i) => ({ ...newPlan().groups[0], id: 10 + 2 * i, name, rate, times: [newTime(11 + 2 * i)] }));
    Object.assign(state.plan, { other: '27', next: 30 });
    const before = entered(state.plan);
    const isFilled = take(state, suggested);
    if (!isFilled) assert.deepEqual(entered(state.plan), before);
    return isFilled ? state.plan.groups.map(({ name, rate }) => [name, rate]) : null;
  };
  assert.deepEqual(filled(PEAK, ['PEAK rate', '44']), [['PEAK rate', '44']]);
  assert.deepEqual(filled(THREE, ['shoulder time', '30'], ['Peak usage', '44']), [['Peak usage', '44'], ['shoulder time', '30']]);
  for (const name of ['Cheap rate', 'My rate', 'Shoulder', '']) assert.equal(filled(PEAK, [name, '27']), null, name);
  assert.equal(filled(PEAK, ['My rate', '']), null); // the price at all other times may be for the peak
  // Two that could both be the peak, in the plan or in the file, are not guessed at.
  assert.equal(filled(PEAK, ['Peak summer', '50'], ['Peak winter', '40']), null);
  const twoPeaks = labels([{ name: 'Peak A', times: [at(WEEKDAYS, 15, 20)] }, { name: 'Peak B', times: [at(WEEKDAYS, 7, 9)] }]);
  assert.equal(filled(twoPeaks, ['Peak', '44']), null);
  assert.deepEqual(filled(twoPeaks, ['peak b', '44']), [['Peak A', ''], ['peak b', '44']]);
});

test('undo brings back everything, and is only about the file it was used with', () => {
  const state = newState(HOBART);
  typeTimes(state.plan, '16:00', '21:00', { clock: 'local' });
  take(state, THREE);
  const before = entered(state.plan);
  useFileTimes(state, YEAR);
  finishPlan(state.plan);
  assert.equal(see(state).difference, 'same');
  setAside(state);
  assert.equal(state.plan.undo, null);

  const again = newState(HOBART);
  typeTimes(again.plan, '16:00', '21:00', { clock: 'local' });
  take(again, THREE);
  useFileTimes(again, YEAR);
  undoFileTimes(again.plan);
  assert.deepEqual(ratesOf(again.plan), ratesOf(before));
  assert.deepEqual([again.plan.other, again.plan.clock, again.plan.timesFrom, see(again).difference], ['27', 'local', 'person', 'different']);
  for (const zone of [SYDNEY, HOBART]) {
    again.meter.zone = zone;
    assert.equal(fillInTimes(again, YEAR), false);
  }
});

test('an unfinished plan is not compared, and one the other way round matches', () => {
  const state = stateWith(PEAK);
  typeTimes(state.plan, '16:00', '21:00', { clock: 'local' });
  assert.equal(see(state).difference, 'different');
  state.plan.supply = '';
  assert.equal(see(state).difference, null);
  typeTimes(state.plan, '15:00', '20:00', { clock: 'local' });
  assert.equal(see(state).difference, 'clock');
  state.plan.clock = 'standard';
  assert.equal(see(state).difference, 'same');
  state.plan.groups[0].name = 'Day'; // names do not matter
  assert.equal(see(state).difference, 'same');
  // Off-peak as the rate, and peak at all other times.
  Object.assign(state.plan.groups[0], { name: 'Off-peak', rate: '27', times: [
    { ...newTime(20), days: 'weekend', from: '00:00', to: '00:00' }, { ...newTime(21), days: 'weekdays', from: '00:00', to: '15:00' },
    { ...newTime(22), days: 'weekdays', from: '20:00', to: '00:00' }
  ] });
  state.plan.other = '44';
  assert.equal(see(state).difference, 'same');
});

test('the warning changes nothing about the answer', () => {
  const [labelled, unlabelled] = [PEAK, null].map((suggested) => {
    const state = newState(HOBART);
    typeTimes(state.plan, '16:00', '21:00', { clock: 'local' });
    take(state, suggested);
    finishQuote(state);
    return derive(state, YEAR);
  });
  assert.deepEqual([labelled.times.difference, unlabelled.times.difference], ['different', null]);
  assert.deepEqual([labelled.kind, labelled.problems], ['working', []]);
  assert.deepEqual(labelled.inputs.plan, unlabelled.inputs.plan);
});

test('the clock has to be chosen where there is daylight saving, and never reaches the calculation open', () => {
  for (const [zone, clock, expected] of [[SYDNEY, null, undefined], [SYDNEY, 'local', 'local'], [SYDNEY, 'standard', 'standard'], [BRISBANE, null, 'local'], [BRISBANE, 'standard', 'local']]) {
    const state = newState(zone);
    typeTimes(state.plan, '15:00', '20:00', { clock });
    take(state, null);
    finishQuote(state);
    const { problems, inputs, kind } = derive(state, YEAR);
    assert.equal(inputs?.plan.clock, expected, `${zone} ${clock}`);
    const open = { id: 'plan-clock', text: 'Say whether these times move with daylight saving.', link: 'Answer the daylight saving question' };
    assert.deepEqual([problems, kind], expected ? [[], 'working'] : [[open], 'fix']);
    state.plan.type = 'flat';
    state.plan.rate = '30';
    assert.equal(derive(state, YEAR).inputs.plan.clock, 'local');
    if (inputs) {
      const { exam: { readings, coverage, zone: used }, ...rest } = inputs;
      assert.equal(calculate({ readings, coverage, zone: used, ...rest }).quotes.length, 1);
    }
  }
});

test('in a place without daylight saving nothing is said about clocks', () => {
  const state = stateWith(QUEENSLAND, BRISBANE);
  const { plan } = state;
  assert.deepEqual([plan.timesFrom, plan.clock], ['file', null]);
  finishPlan(plan);
  assert.equal(source(state), 'These days and times come from the labels in your file. Check them against your plan. Files do not hold prices, so enter those from your bill.');
  assert.deepEqual(derive(state, YEAR).plan.problems, []);
  typeTimes(plan, '16:00', '21:00');
  const { text, texts } = describeDifference(see(state), BRISBANE, YEAR);
  assert.equal(plain(text), 'They differ from the labels in your file, which give Peak as Monday to Friday, 3 pm to 8 pm.');
  assert.deepEqual(texts, ['If you have changed plans or are trying another one, leave them as they are.']);
  assert.deepEqual(summarisePlan(plan, see(state)).map(([name]) => name).filter((name) => /daylight/i.test(name)), []);
  // Nobody answered the question, so it is open where there is one.
  state.meter.zone = SYDNEY;
  assert.deepEqual(derive(state, YEAR).plan.problems.map(({ id }) => id), ['plan-clock']);
});

test('the example has no suggestion, and moving it leaves no question open', () => {
  const state = exampleState(parseNem12(exampleNem12()));
  assert.deepEqual(see(state), { clocksMove: false, suggested: null, difference: null });
  state.meter.zone = HOBART;
  assert.equal(fillInTimes(state, YEAR), false);
  assert.deepEqual(derive(state, YEAR).problems, []);
});

test('the texts about where the times come from', () => {
  assert.equal(labelsText(PEAK), 'Your file labels its readings Peak and Off-peak. That usually means different rates at different times.');
  assert.match(labelsText(THREE), /^Your file labels its readings Peak, Shoulder and Off-peak\./);
  assert.equal(source(stateWith(PEAK)), 'These days and times, and the daylight saving answer, come from the labels in your file. Check them against your plan. Files do not hold prices, so enter those from your bill.');
});

function warned(suggested, difference, zone = HOBART) {
  const state = stateWith(suggested, zone);
  const words = describeDifference({ ...see(state), difference }, zone, YEAR);
  return words && JSON.parse(JSON.stringify(words).replaceAll('\u00A0', ' '));
}

test('the warning says what the file has', () => {
  const [ahead, leave] = ['During daylight saving, the clock on the wall is 1 hour ahead of standard time.', 'If you have changed plans or are trying another one, leave them as they are.'];
  assert.deepEqual(warned(PEAK, 'different'), {
    title: 'Check your times.', text: 'They differ from the labels in your file, which give Peak as Monday to Friday, 3 pm to 8 pm, on standard time all year.', rates: null, texts: [ahead, leave]
  });
  const twice = labels([{ name: 'Peak', times: [at(WEEKDAYS, 6, 9), at(WEEKDAYS, 15, 20), at([0, 6], 0, 24)] }], { clock: 'local' });
  assert.deepEqual(warned(twice, 'different'), {
    title: 'Check your times.', rates: null, texts: [leave],
    text: 'They differ from the labels in your file, which give Peak as Monday to Friday, 6 am to 9 am and 3 pm to 8 pm; Saturday and Sunday, all day, by the clock on the wall.'
  });
  const rates = ['Peak: Monday to Friday, 3 pm to 8 pm', 'Shoulder: every day, 7 am to 3 pm'];
  const several = { title: 'Check your times.', text: 'They differ from the labels in your file, which give:', rates };
  assert.deepEqual(warned(THREE, 'different'), { ...several, texts: ['All of these are on standard time all year.', ahead, leave] });
  assert.deepEqual(warned({ ...THREE, clock: 'local' }, 'different'), { ...several, texts: ['All of these are by the clock on the wall.', leave] });
  assert.deepEqual(warned({ ...THREE, zone: BRISBANE, clock: 'local' }, 'different', BRISBANE), { ...several, texts: [leave] });
  assert.deepEqual(warned(PEAK, 'clock'), {
    title: 'Check the daylight saving answer.', text: 'Your hours match the labels in your file, but in the file they stay on standard time all year.', rates: null, texts: [ahead, leave]
  });
  assert.deepEqual(warned(LOCAL, 'clock'), {
    title: 'Check the daylight saving answer.', text: 'Your hours match the labels in your file, but in the file they follow the clock on the wall.', rates: null, texts: [leave]
  });
  assert.deepEqual([warned(PEAK, 'same'), warned(PEAK, null)], [null, null]);
  assert.match(warned({ ...PEAK, zone: 'Australia/Lord_Howe' }, 'clock', 'Australia/Lord_Howe').texts[0], /is 30 minutes ahead/);
});

test('a warning is announced when it appears or changes kind, not again', () => {
  assert.equal(warningNews('different', null), 'Check your times. They differ from your file.');
  assert.equal(warningNews('clock', 'different'), 'Check the daylight saving answer. It differs from your file.');
  for (const [now, said] of [['different', 'different'], ['clock', 'clock'], ['same', 'different'], [null, null], [null, 'clock']]) assert.equal(warningNews(now, said), '');
});

test('the collapsed step says whether the times move', () => {
  const state = stateWith(PEAK);
  finishPlan(state.plan);
  const rowIn = (clocksMove) => summarisePlan(state.plan, { sendsPower: true, clocksMove }).slice(1, 3);
  assert.deepEqual(rowIn(true), [['All other times', '27c'], ['Daylight saving', 'Standard time all year']]);
  state.plan.clock = 'local';
  assert.deepEqual(rowIn(true)[1], ['Daylight saving', 'Times move with it']);
  assert.equal(rowIn(false)[1][0], 'Feed-in rate');
});

test('off-peak never gets the hours of the peak, whatever the file calls its rates', () => {
  for (const [high, low] of [['Peak', 'Anytime'], ['Peak', 'Off'], ['Peak', 'OP'], ['HIGH', 'LOW']]) {
    const suggested = labels([{ name: high, times: [at(WEEKDAYS, 15, 20)] }], { rest: low });
    for (const name of SPELLINGS) {
      assert.deepEqual(pressed(suggested, [[name, '27']], '44'), { rates: [[high, '44']], other: '27' }, `${name}, ${low}`);
      const state = newState(HOBART);
      state.plan.groups[0].name = name;
      assert.equal(take(state, suggested), true);
      assert.deepEqual(ratesOf(state.plan), [[high, '', 'weekdays 15:00-20:00']], `${name}, ${low}`);
    }
  }
});

test('two bars are drawn only if they can show all of the difference', () => {
  const compare = (suggested, from, to, rest = {}, change = () => {}) => {
    const state = newState(HOBART);
    typeTimes(state.plan, from, to, { clock: 'standard', ...rest });
    change(state.plan);
    takeFile(state, fileWith(suggested));
    return comparedHours(state.plan, suggested);
  };
  const hours = (...list) => list.map(([from, to]) => ({ from: from * 60, to: to * 60 }));
  const weekdays = [1, 2, 3, 4, 5];
  assert.deepEqual(compare(PEAK, '16:00', '21:00'), [{ name: 'Peak', days: weekdays, entered: hours([16, 21]), inFile: hours([15, 20]) }]);
  // Only the weekends differ, and there the file has none.
  assert.deepEqual(compare(PEAK, '15:00', '20:00', { days: 'every' }), [{ name: 'Peak', days: [6, 0], entered: hours([15, 20]), inFile: [] }]);
  assert.equal(compare(PEAK, '16:00', '21:00', { days: 'every' }), null); // both do, in two ways
  // Every day alike, with a rate that runs over midnight.
  const night = labels([{ name: 'Peak', times: [at(EVERY_DAY, 7, 22)] }]);
  assert.deepEqual(compare(night, '20:00', '06:00', { days: 'every' }), [{ name: 'Peak', days: null, entered: hours([0, 6], [20, 24]), inFile: hours([7, 22]) }]);
  assert.equal(compare(PEAK, '20:00', '06:00'), null); // Monday and Saturday have a part each
  // The names have to say which rate is which, and all of them have to be in both.
  assert.equal(compare(PEAK, '16:00', '21:00', {}, (plan) => { plan.groups[0].name = 'Night'; }), null);
  assert.equal(compare(THREE, '16:00', '21:00'), null);
  assert.equal(compare(PEAK, '16:00', '21:00', {}, (plan) => { plan.groups.push({ ...plan.groups[0], id: 90, name: 'Shoulder', times: [timeFrom(91, at(EVERY_DAY, 7, 9))] }); }), null);
  // A bar is one day of any month.
  assert.equal(compare(PEAK, '16:00', '21:00', {}, (plan) => { Object.assign(plan.groups[0], { months: 'some', chosenMonths: [1, 2] }); }), null);
  assert.equal(compare(PEAK, '15:00', '20:00'), null);
});

test('the words beside the bars say which clock each is on', () => {
  const drawn = (plan, suggested, clocksMove = true, name = 'Peak') => JSON.parse(JSON.stringify(describeBars([{ name }], plan, { suggested, clocksMove }, HOBART, YEAR)).replaceAll('\u00A0', ' '));
  const leave = 'If you have changed plans or are trying another one, leave them as they are.';
  const ahead = 'During daylight saving, the clock on the wall is 1 hour ahead of standard time.';
  const both = drawn({ clock: 'local' }, PEAK);
  assert.deepEqual(both, {
    title: 'Check your peak hours first', text: 'They differ from the labels in your file, so this answer could be wrong.',
    clocks: { entered: 'by the clock on the wall', inFile: 'on standard time' }, texts: [ahead, leave]
  });
  assert.deepEqual([drawn({ clock: 'standard' }, PEAK).clocks, drawn({ clock: 'standard' }, PEAK).texts], [null, ['Both are on standard time all year.', ahead, leave]]);
  assert.deepEqual(drawn({ clock: 'local' }, LOCAL).texts, ['Both go by the clock on the wall.', leave]);
  assert.deepEqual([drawn({ clock: 'local' }, QUEENSLAND, false).clocks, drawn({ clock: 'local' }, QUEENSLAND, false).texts], [null, [leave]]);
  assert.equal(drawn({ clock: 'local' }, PEAK, true, 'Shoulder').title, 'Check your times first');
});

test('the times put in place are drawn with their days, if each rate has the same hours on all of them', () => {
  const placed = (suggested) => {
    const state = newState(HOBART);
    typeTimes(state.plan, '16:00', '21:00', { clock: 'local' });
    take(state, suggested);
    useFileTimes(state, YEAR);
    return hoursInPlace(state.plan);
  };
  assert.deepEqual([['standard', HOBART], ['local', HOBART], ['local', 'Australia/Brisbane']].map(([clock, zone]) => placedClock({ clock }, zone, YEAR)), ['They are on standard time all year.', 'They go by the clock on the wall.', null]);
  assert.deepEqual(placed(PEAK), [{ name: 'Peak', days: [1, 2, 3, 4, 5], hours: [{ from: 900, to: 1200 }] }]);
  assert.deepEqual(placed(THREE).map(({ name, days }) => [name, days]), [['Peak', [1, 2, 3, 4, 5]], ['Shoulder', null]]);
  assert.equal(placed(labels([{ name: 'Peak', times: [at(WEEKDAYS, 15, 20), at([0, 6], 9, 12)] }])), null);
});

test('the hours on a bar are in it or beside it, and left out together if there is no room for one', () => {
  const at_ = (...list) => list.map(([from, to]) => ({ from: from * 60, to: to * 60 }));
  const wide = placeHours(at_([15, 21]), 460);
  assert.deepEqual([wide[0].isInside, plain(wide[0].words)], [true, '3 to 9 pm']);
  assert.deepEqual(placeHours(at_([15, 16]), 300).map(({ anchor, isInside }) => [anchor, isInside]), [['end', false]]);
  assert.deepEqual(placeHours(at_([0, 1]), 300).map(({ anchor }) => anchor), ['start']);
  assert.equal(placeHours(at_([7, 9], [10, 11], [12, 13], [14, 15]), 200), null);
  for (const width of [150, 200, 300, 460]) {
    for (const hours of [at_([0, 6], [20, 24]), at_([7, 9], [17, 20]), at_([7, 9], [10, 12]), at_([1, 2], [22, 23])]) {
      let last = 0;
      for (const [i, { at: x, anchor, words, isInside }] of (placeHours(hours, width) ?? []).entries()) {
        const size = words.length * 7.2 * 1.2;
        const start = anchor === 'start' ? x : anchor === 'end' ? x - size : x - size / 2;
        assert.ok(start >= last - 0.01 && start + size <= width + 0.01, `${width} ${words}`);
        last = start + size;
        if (!isInside) assert.ok(hours.every(({ from, to }, k) => (k === i ? true : start >= (to / 1440) * width || start + size <= (from / 1440) * width)), `${width} ${words}`);
      }
    }
  }
});
