import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseNmi, WHOLE } from '../site/js/page/meter-entry.js';
import { derive, newState, takeFile } from '../site/js/page/page-state.js';
import { describeChange, describePeriod, periodSection } from '../site/js/page/period-choice.js';
import { cannotRemedy, dataNotes, describeQuality } from '../site/js/page/report-data.js';
import { meterInShort } from '../site/js/page/meter-entry.js';
import { fakePage } from './fake-page.js';
import { channelLine, dates, dayLine, parse } from './nem12-data.js';

const plain = (text) => text?.replaceAll('\u00A0', ' ') ?? null;
const flow = (suffix, days, kwh, options) => [channelLine(suffix, options), ...days.map((day) => dayLine(day, [], { fill: typeof kwh === 'function' ? kwh(day) : kwh }))];
const fileOf = (id, ...lines) => ({ id, name: 'home.csv', data: parse(...lines.flat()), converted: null });

function finished(file) {
  const state = newState('Australia/Brisbane');
  Object.assign(state.plan, { type: 'flat', rate: '30', feedIn: '5', supply: '110' });
  Object.assign(state.quotes.list[0], { price: '6100', capacity: '9.6', power: '4', warranty: '10' });
  return Object.assign(state, { file, asked: true, screen: 'answer' });
}

const THREE = dates('20230101', 1096);
// 19.2 kWh a day, and 24 in the last year.
const stepUp = (day) => (day < '20250101' ? 0.4 : 0.5);
const STEP = fileOf(1, flow('E1', THREE, stepUp), flow('B1', THREE, 0.2));
const STEADY = fileOf(2, flow('E1', THREE, 0.4), flow('B1', THREE, 0.2));

test('a file with a step up in use has a note, and all of it is used until someone chooses', () => {
  const state = finished(STEP);
  const { meter, inputs } = derive(state);
  assert.deepEqual([meter.periods, meter.period, meter.used === meter.exam, inputs.exam === meter.exam], [[24, 12], WHOLE, true, true]);
  assert.equal(describePeriod(meter), '1 January 2023 to 31 December 2025, your whole file.');
  assert.equal(plain(describeChange(meter)), 'Comparing the same months of the year, you bought an average of 24.0 kWh a day from the grid in the last 12 months of your file, and 19.2 kWh a day before that.');
  assert.equal(describeChange(derive(finished(STEADY)).meter), null);
});

test('everything after the meter step comes from the period chosen, and what is said of the file stays', () => {
  const state = finished(STEP);
  const whole = derive(state);
  state.meter.period = 12;
  const { meter, inputs, key } = derive(state);
  assert.notEqual(key, whole.key);
  assert.equal(inputs.exam, meter.used);
  assert.equal(meter.used.readings.start.length, 365 * 48);
  assert.equal(meter.exam, whole.meter.exam);
  assert.equal(describePeriod(meter), '1 January to 31 December 2025, the last 12 months of your file.');
  assert.match(describeQuality(meter.used), /^All 17,520 half-hour readings from 1 January to 31 December 2025 are present\./);
  assert.equal(meterInShort('home.csv', meter.used), 'home.csv, 2025');
  assert.equal(describeChange(meter), describeChange(whole.meter)); // it is about the file, so it is as true as before
  state.meter.period = WHOLE;
  assert.equal(derive(state).key, whole.key);
});

test('a file is offered only periods that it is longer than, and one of up to 12 months has none', (t) => {
  const page = fakePage(t);
  const shown = (from, count) => {
    const days = dates(from, count);
    const state = finished(fileOf(count, flow('E1', days, 0.4), flow('B1', days, 0.2)));
    const section = periodSection({ state, derived: derive(state) });
    page.append(section);
    return [section.all(({ nodeName }) => nodeName === 'BUTTON').map(({ textContent }) => textContent), section.all(({ nodeName }) => nodeName === 'P')[0].textContent];
  };
  assert.deepEqual(shown('20250101', 365), [[], '1 January to 31 December 2025, your whole file.']);
  assert.deepEqual(shown('20241231', 366), [['Whole file', 'Last 12 months'], '31 December 2024 to 31 December 2025, your whole file.']);
  assert.deepEqual(shown('20240101', 731), [['Whole file', 'Last 12 months'], '1 January 2024 to 31 December 2025, your whole file.']);
  assert.deepEqual(shown('20231231', 732), [['Whole file', 'Last 24 months', 'Last 12 months'], '31 December 2023 to 31 December 2025, your whole file.']);
});

test('the buttons say which period is used, and choose another', (t) => {
  fakePage(t);
  const state = finished(STEP);
  const chosen = [];
  const build = () => periodSection({ state, derived: derive(state), setPeriod: (period) => { chosen.push(period); state.meter.period = period; } }).all(({ nodeName }) => nodeName === 'BUTTON');
  const pressed = () => build().filter((one) => one.getAttribute('aria-pressed') === 'true').map(({ textContent }) => textContent);
  assert.deepEqual(pressed(), ['Whole file']);
  build()[2].fire('click');
  assert.deepEqual([chosen, pressed()], [[12], ['Last 12 months']]);
});

test('a new file and another meter start with all of the readings', () => {
  const state = finished(STEP);
  state.meter.period = 12;
  takeFile(state, STEADY);
  assert.equal(derive(state).meter.period, WHOLE);
  state.meter.period = 24;
  chooseNmi(state.meter, 'OTHER');
  assert.equal(state.meter.period, WHOLE);
});

test('a period with too little in it says so and offers all of the readings', () => {
  const days = THREE.filter((day) => day < '20250201' || day >= '20250501');
  const state = finished(fileOf(3, flow('E1', days, 0.4), flow('B1', days, 0.2)));
  assert.equal(derive(state).cannot, null);
  state.meter.period = 12;
  const { kind, cannot, meter } = derive(state);
  assert.equal(kind, 'cannot');
  assert.deepEqual(cannot.map(({ code }) => code), ['missing-data', 'thin-months']);
  assert.deepEqual(cannotRemedy(meter), { wholePeriod: true, wholeFile: false, channel: null, texts: ['You chose the last 12 months, and they do not have enough readings. All the readings together have enough.'] });
  // The other way round, the last 12 months can have an answer that the whole file does not.
  const late = THREE.filter((day) => day < '20230601' || day >= '20240101');
  const other = finished(fileOf(4, flow('E1', late, 0.4), flow('B1', late, 0.2)));
  assert.equal(derive(other).kind, 'cannot');
  other.meter.period = 12;
  assert.equal(derive(other).kind, 'working');
});

test('the last months of one meter are not called the last of a file with several', () => {
  const later = dates('20260101', 400);
  const state = finished(fileOf(6, flow('E1', THREE, stepUp, { nmi: 'HOME1' }), flow('E1', later, 0.3, { nmi: 'HOME2' })));
  chooseNmi(state.meter, 'HOME1');
  state.meter.noExport = 'none';
  state.meter.period = 12;
  const { meter } = derive(state);
  assert.equal(describePeriod(meter), '1 January to 31 December 2025, the last 12 months of your file for this meter.');
  assert.match(plain(describeChange(meter)), /in the last 12 months of your file for this meter, and 19\.2 kWh a day before that\./);
});

test('what part of the file is used is said as it is', () => {
  // Power sent ends a month before power bought.
  const early = finished(fileOf(5, flow('E1', THREE, stepUp), flow('B1', THREE.slice(0, -31), 0.2)));
  const said = () => describePeriod(derive(early).meter);
  assert.equal(said(), '1 January 2023 to 30 November 2025, the part of your file with both power bought and power sent.');
  early.meter.period = 12;
  assert.equal(said(), '1 December 2024 to 30 November 2025, the last 12 months with both power bought and power sent.');
  assert.match(dataNotes(derive(early).meter, []).join(' '), /31 days of readings after 30 November 2025 are left out/);
  // Solar that came later.
  const solar = finished(fileOf(6, flow('E1', THREE, stepUp), flow('B1', THREE, (day) => (day < '20230701' ? 0 : 0.2))));
  Object.assign(solar.meter, { solar: 'yes', solarDate: derive(solar).meter.solar });
  const { meter } = derive(solar);
  assert.equal(describePeriod(meter), '1 July 2023 to 31 December 2025, everything in your file since solar was installed.');
  assert.match(describeChange(meter), / a day from when solar was installed until then\.$/);
  assert.deepEqual(meter.periods, [24, 12]);
});

test('bought and sent are both compared if both differ, over the months that both have', () => {
  const days = dates('20240701', 549);
  const file = fileOf(7, flow('E1', days, stepUp), flow('B1', days, (day) => (day < '20250101' ? 0.2 : 0.1)));
  assert.equal(plain(describeChange(derive(finished(file)).meter)), 'Comparing the six months of the year with enough readings in both, you bought an average of 24.0 kWh a day from the grid in the last 12 months of your file, and 19.2 kWh a day before that. You sent an average of 4.8 kWh a day of solar to the grid in those 12 months, and 9.6 kWh a day before that.');
});
