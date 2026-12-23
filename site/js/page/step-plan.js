// The second step: the electricity plan. `app` is described in main.js.

import { el } from './dom.js';
import { currencyOf, MONTHS, shortDay, shortMonth, WEEKDAYS } from './format.js';
import { bullets, button, checkboxField, disclosure, radioField, section, selectField, table, textField } from './forms.js';
import { addGroup, describeRates, groupName, MOST_RATES, NAME_LENGTH, newTime } from './plan-entry.js';
import { labelsText, markTyped, MATCH, sourceText } from './plan-times.js';
import { drawRateStrip } from './rate-strip.js';
import { stepPage } from './step-frame.js';
import { timesNote } from './times-note.js';

const DAY_OPTIONS = [['every', 'Every day'], ['weekdays', 'Monday to Friday'], ['weekend', 'Saturday and Sunday'], ['choose', 'Choose days']];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

function centsField(app, { id, label, hint, value, per = 'kWh', set }) {
  return textField({
    id, label, hint, value, big: true, unit: `${currencyOf(app.state.plan.currency).c} per ${per}`, error: app.problem(id), note: app.derived.plan.notes.get(id),
    input: (text) => app.edit(() => set(text)), change: () => app.touch(id)
  });
}

// Puts a value in or takes it out of a list.
const toggle = (list, value, on) => (on ? [...new Set([...list, value])] : list.filter((one) => one !== value));

// Every change of days, hours, months or the clock goes through here, as the page may not replace what someone gave.
const editTimes = (app, change, touched) => app.edit(() => {
  change();
  markTyped(app.state.plan);
}, touched);

function timeFields(app, group, name, time) {
  const id = `time-${time.id}`;
  const set = (field) => (text) => editTimes(app, () => { time[field] = text; });
  const part = (field, label) => textField({
    id: `${id}-${field}`, label, type: 'time', value: time[field], error: app.problem(`${id}-${field}`), input: set(field), change: () => app.touch(`${id}-${field}`)
  });
  return el('div', { class: 'stack time', id },
    selectField({ id: `${id}-days`, label: 'Days', value: time.days, options: DAY_OPTIONS, change: (value) => editTimes(app, () => { time.days = value; }) }),
    time.days === 'choose' && checkboxField({
      id: `${id}-days-list`, legend: 'Which days?', small: true, error: app.problem(`${id}-days-list`),
      options: WEEK.map((day) => ({ value: day, name: shortDay(day), fullName: WEEKDAYS[day], checked: time.chosen.includes(day) })),
      change: (day, on) => editTimes(app, () => { time.chosen = toggle(time.chosen, day, on); }, `${id}-days-list`)
    }),
    el('div', { class: 'pair' }, part('from', 'From'), part('to', 'To')),
    group.times.length > 1 && button('Remove this time', () => app.remove(`rate-${group.id}-add`, 'Time', () => {
      group.times = group.times.filter((one) => one !== time);
      markTyped(app.state.plan);
    }), { kind: 'link', 'aria-label': `Remove this time from ${name}` }));
}

function groupFields(app, group, index) {
  const { plan } = app.state;
  const id = `rate-${group.id}`;
  const name = groupName(group, index);
  return el('fieldset', { class: 'card stack rate', id }, el('legend', { class: 'heading' }, name),
    textField({
      id: `${id}-name`, label: 'Name', value: group.name, wide: true, most: NAME_LENGTH, numeric: false, error: app.problem(`${id}-name`),
      input: (text) => app.edit(() => { group.name = text; }), change: () => app.touch(`${id}-name`)
    }),
    centsField(app, { id: `${id}-price`, label: 'Rate', value: group.rate, set: (text) => { group.rate = text; } }),
    el('p', { class: 'strong' }, 'When it applies'),
    group.times.map((time) => timeFields(app, group, name, time)),
    button(`Add another time for ${name}`, () => {
      const time = newTime(plan.next);
      editTimes(app, () => { group.times.push(time); plan.next++; });
      app.focus(`time-${time.id}-days`);
    }, { kind: 'link', id: `${id}-add` }),
    selectField({
      id: `${id}-months`, label: 'Months', value: group.months, options: [['all', 'All year'], ['some', 'Some months']],
      change: (value) => editTimes(app, () => { group.months = value; })
    }),
    group.months === 'some' && checkboxField({
      id: `${id}-months-list`, legend: 'Which months?', small: true, error: app.problem(`${id}-months-list`),
      hint: 'Add a rate for each season, with the months it applies. Times not covered use the rate for all other times.',
      options: MONTHS.map((_, m) => ({ value: m + 1, name: shortMonth(m + 1), checked: group.chosenMonths.includes(m + 1) })),
      change: (month, on) => editTimes(app, () => { group.chosenMonths = toggle(group.chosenMonths, month, on); }, `${id}-months-list`)
    }),
    plan.groups.length > 1 && button(`Remove ${name}`, () => app.remove('plan-add-rate', name, () => {
      plan.groups = plan.groups.filter((one) => one !== group);
      markTyped(plan);
    }), { kind: 'link' }));
}

function ratesCheck(app) {
  const { plan, view } = app.state;
  const month = view.stripMonth ?? new Date().getMonth() + 1;
  const found = describeRates(plan, month);
  if (!found) return null;
  return section('plan-check', 'Check your rates', { kind: 'card' },
    timesNote(app, 'plan') ?? (app.derived.times.difference === 'same' && plan.timesFrom === 'person' && el('p', { class: 'small' }, MATCH)),
    el('p', null, 'This is what you have entered. It should match your plan.'),
    found.seasonal && selectField({
      id: 'plan-strip-month', label: 'Month', value: month, options: MONTHS.map((name, m) => [m + 1, name]),
      change: (value) => app.look({ stripMonth: Number(value) })
    }),
    el('div', { 'aria-hidden': 'true' }, found.strips.map(({ name, parts }, i) => [
      el('p', { class: 'small strong' }, name),
      el('div', { class: 'chart', draw: (node, width) => drawRateStrip(node, width, parts, { hours: i === found.strips.length - 1 }) })
    ])),
    el('div', { class: 'small' }, bullets(found.words)));
}

const billHelp = () => disclosure('plan-bill', 'Find these on your bill',
  el('p', { class: 'small' }, 'Bills lay this out in different ways. Look for a table like this invented one:'),
  table({
    label: 'An invented bill, and what to enter', head: ['On the bill', 'Price', 'Enter as'], textual: [2], rows: [
      ['Peak usage, 118 kWh', '$0.4400', 'Rate: 44'], ['Off-peak usage, 240 kWh', '24.00c', 'All other times: 24'],
      ['Supply charge, 31 days', '$1.1000', 'Daily supply charge: 110'], ['Solar credit, 260 kWh', '$0.0500', 'Feed-in rate: 5']
    ]
  }),
  el('div', { class: 'small' }, bullets([
    'If the price starts with $0, move the decimal point two places right: $0.44 is 44 cents.',
    'If the bill does not give the hours, look at your plan’s fact sheet or ask your retailer.',
    'If your plan has a discount off usage, enter the rate after the discount.',
    'If the bill has a demand charge, or rates that change after a certain amount of use, this tool cannot include them. The answer may be wrong for you.'
  ])));

function clockQuestion(app) {
  const { state: { plan }, derived: { times } } = app;
  return times.clocksMove && radioField({
    id: 'plan-clock', legend: 'Do these times move with daylight saving?', value: plan.clock, error: app.problem('plan-clock'), big: true,
    hint: 'Look at your plan’s fact sheet or your bill. “Standard time”, “AEST”, or hours that are one hour later during daylight saving mean No. If you cannot tell, ask your retailer, or try both and compare the answers.',
    options: [
      ['local', 'Yes, they follow the clock on the wall', 'The hours are the same in summer and winter.'],
      ['standard', 'No, they stay on standard time all year', 'Enter the hours as they are in winter.']
    ],
    change: (value) => editTimes(app, () => { plan.clock = value; })
  });
}

// The rates that every plan has once its type is known.
function otherRates(app) {
  const { state: { plan }, derived: { meter } } = app;
  return el('div', { class: 'rates' },
    plan.type === 'flat' && centsField(app, { id: 'plan-rate', label: 'Rate', hint: 'What you pay for power.', value: plan.rate, set: (text) => { plan.rate = text; } }),
    plan.type === 'times' && centsField(app, { id: 'plan-other', label: 'All other times', hint: 'Often called off-peak.', value: plan.other, set: (text) => { plan.other = text; } }),
    meter.sendsPower && centsField(app, {
      id: 'plan-feed-in', label: 'Feed-in rate', hint: 'What you are paid for solar. Enter 0 if you are not paid.', value: plan.feedIn, set: (text) => { plan.feedIn = text; }
    }),
    centsField(app, { id: 'plan-supply', label: 'Daily supply charge', hint: 'Charged even if you use nothing.', per: 'day', value: plan.supply, set: (text) => { plan.supply = text; } }));
}

function addRate(app) {
  const { plan } = app.state;
  if (plan.groups.length >= MOST_RATES) return el('p', { id: 'plan-add-rate', tabindex: '-1' }, `You can enter up to ${MOST_RATES} rates.`);
  return el('div', null, button('Add another rate', () => {
    let group;
    editTimes(app, () => { group = addGroup(plan); });
    app.focus(`rate-${group.id}-price`);
  }, { id: 'plan-add-rate' }));
}

export function planStep(app) {
  const { state: { plan }, derived: { times } } = app;
  const several = plan.type === 'times';
  const source = several && sourceText(app.state, times);
  return stepPage(app, 'plan', { title: 'What do you pay for power, and when?', intro: 'Copy this from a recent bill, using the rates that include GST.' },
    radioField({
      id: 'plan-type', legend: 'How does your plan charge for power?', hint: times.suggested && labelsText(times.suggested), value: plan.type, error: app.problem('plan-type'), big: true,
      options: [['flat', 'One rate all day'], ['times', 'Different rates at different times']],
      change: (value) => app.edit(() => { plan.type = value; })
    }),
    source && el('p', { id: 'plan-times-source' }, source),
    several && el('div', { class: 'cards' }, plan.groups.map((group, index) => groupFields(app, group, index))),
    several && addRate(app),
    plan.type !== null && otherRates(app),
    several && clockQuestion(app),
    several && ratesCheck(app),
    el('div', null, billHelp(),
      disclosure('plan-currency-more', 'Not in Australia?', selectField({
        id: 'plan-currency', label: 'Currency', value: plan.currency, options: [['dollar', '$ and cents'], ['pound', '£ and pence'], ['euro', '€ and cents']],
        change: (value) => app.edit(() => { plan.currency = value; })
      }))));
}
