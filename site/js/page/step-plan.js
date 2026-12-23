// The second step: the electricity plan. `app` is described in main.js.

import { clockChange, clockPicture, daysText, laterText } from './clock-strips.js';
import { el } from './dom.js';
import { currencyOf, MONTHS, shortDay, shortMonth, WEEKDAYS } from './format.js';
import { bullets, button, checkboxField, disclosure, radioField, selectField, table, textField } from './forms.js';
import { OTHER } from './paint.js';
import { paintClass, painter } from './painter.js';
import { completeTimes, groupName, NAME_LENGTH, newTime, typeOf } from './plan-entry.js';
import { markTyped } from './plan-times.js';
import { stepPage } from './step-frame.js';

const DAY_OPTIONS = [['every', 'Every day'], ['weekdays', 'Monday to Friday'], ['weekend', 'Saturday and Sunday'], ['choose', 'Choose days']];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

// One rate or charge, below a bar in the colour of its hours.
function centsField(app, { id, name, label, hint, value, per = 'kWh', set }) {
  return el('div', { class: `priced ${name}` }, textField({
    id, label, hint, value, big: true, unit: `${currencyOf(app.state.plan.currency).c} per ${per}`, error: app.problem(id), note: app.derived.plan.notes.get(id),
    input: (text) => app.edit(() => set(text)), change: () => app.touch(id)
  }));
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
  const change = (changes, touched) => editTimes(app, () => {
    Object.assign(time, changes);
    // These are times given on purpose, so any that were put aside are done with.
    if (completeTimes({ times: [time] }).length > 0) app.state.plan.kept = [];
  }, touched);
  const set = (field) => (text) => change({ [field]: text });
  const part = (field, label) => textField({
    id: `${id}-${field}`, label, type: 'time', value: time[field], error: app.problem(`${id}-${field}`), input: set(field), change: () => app.touch(`${id}-${field}`)
  });
  return el('div', { class: 'stack time', id },
    selectField({ id: `${id}-days`, label: 'Days', value: time.days, options: DAY_OPTIONS, change: (value) => change({ days: value }) }),
    time.days === 'choose' && checkboxField({
      id: `${id}-days-list`, legend: 'Which days?', small: true, error: app.problem(`${id}-days-list`),
      options: WEEK.map((day) => ({ value: day, name: shortDay(day), fullName: WEEKDAYS[day], checked: time.chosen.includes(day) })),
      change: (day, on) => change({ chosen: toggle(time.chosen, day, on) }, `${id}-days-list`)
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
  const editMonths = (changes, touched) => editTimes(app, () => {
    Object.assign(group, changes);
    Object.assign(app.state.view, { brush: group.id, stripMonth: null }); // the rows go to a month of this rate
  }, touched);
  return el('fieldset', { class: `stack exact ${paintClass(plan, group.id)}`, id }, el('legend', { class: 'heading' }, name),
    textField({
      id: `${id}-name`, label: 'Name', value: group.name, wide: true, most: NAME_LENGTH, numeric: false, error: app.problem(`${id}-name`),
      input: (text) => app.edit(() => { group.name = text; }), change: () => app.touch(`${id}-name`)
    }),
    group.times.map((time) => timeFields(app, group, name, time)),
    button(`Add another time for ${name}`, () => {
      const time = newTime(plan.next);
      editTimes(app, () => { group.times.push(time); plan.next++; });
      app.focus(`time-${time.id}-days`);
    }, { kind: 'link', id: `${id}-add` }),
    selectField({
      id: `${id}-months`, label: 'Months', value: group.months, options: [['all', 'All year'], ['some', 'Some months']],
      change: (value) => editMonths({ months: value })
    }),
    group.months === 'some' && checkboxField({
      id: `${id}-months-list`, legend: 'Which months?', small: true, error: app.problem(`${id}-months-list`),
      hint: 'Add a rate for each season, with the months it applies. Times not covered use the rate for all other times.',
      options: MONTHS.map((_, m) => ({ value: m + 1, name: shortMonth(m + 1), checked: group.chosenMonths.includes(m + 1) })),
      change: (month, on) => editMonths({ chosenMonths: toggle(group.chosenMonths, month, on) }, `${id}-months-list`)
    }),
    plan.groups.length > 1 && button(`Remove ${name}`, () => app.remove('plan-add-rate', name, () => {
      plan.groups = plan.groups.filter((one) => one !== group);
      markTyped(plan);
    }), { kind: 'link' }));
}

// Everything about the hours that painting cannot say: names, half hours, single days and months.
const exactTimes = (app) => app.state.plan.type !== 'flat' && disclosure('plan-exact', 'Type exact times instead',
  el('p', null, 'What you type here and what is painted are the same times. Half hours, single days and months can only be typed.'),
  el('div', { class: 'exact-rates' }, app.state.plan.groups.map((group, index) => groupFields(app, group, index))));

const billHelp = () => disclosure('plan-bill', 'Find these on your bill',
  el('p', { class: 'small' }, 'Bills lay this out in different ways. Look for a table like this invented one:'),
  table({
    label: 'An invented bill, and what to enter', head: ['On the bill', 'Price', 'Enter as'], textual: [2], rows: [
      ['Peak usage, 118 kWh', '$0.4400', 'Peak: 44'], ['Off-peak usage, 240 kWh', '24.00c', 'All other times: 24'],
      ['Supply charge, 31 days', '$1.1000', 'Daily supply charge: 110'], ['Solar credit, 260 kWh', '$0.0500', 'Feed-in rate: 5']
    ]
  }),
  el('div', { class: 'small' }, bullets([
    'If the price starts with $0, move the decimal point two places right: $0.44 is 44 cents.',
    'If the bill does not give the hours, look at your plan’s fact sheet or ask your retailer.',
    'If you are not paid for solar, enter 0 as the feed-in rate.',
    'If your plan has a discount off usage, enter the rate after the discount.',
    'If the bill has a demand charge, or rates that change after a certain amount of use, this tool cannot include them. The answer may be wrong for you.'
  ])));

function clockQuestion(app) {
  const { state: { plan, meter }, derived: { times } } = app;
  if (!times.clocksMove || typeOf(plan) !== 'times') return null;
  const change = clockChange(plan, meter.zone);
  const name = plan.groups.length === 1 ? groupName(plan.groups[0], 0) : null;
  const isPeak = name?.toLowerCase() === 'peak';
  const picture = (kind) => change && clockPicture(plan, change, kind, (id) => paintClass(plan, id));
  return radioField({
    id: 'plan-clock', legend: isPeak ? 'What happens to your peak hours in daylight saving?' : 'What happens to these hours in daylight saving?',
    value: plan.clock, error: app.problem('plan-clock'), big: true,
    hint: `Check your plan’s fact sheet or bill. If it mentions “standard time” or “AEST”, the hours move on your clock in summer. If you cannot tell, ask your retailer, or try both and compare the answers. ${change ? daysText(change) : ''}`.trim(),
    options: [
      ['local', 'They stay the same on my clock', [picture('same'), `${isPeak ? 'Peak follows' : 'These hours follow'} the clock on your wall all year.`]],
      ['standard', `They come ${laterText(change ?? { shift: 60 })} later in summer`,
        [picture('later'), `${isPeak ? 'Peak stays' : 'These hours stay'} on standard time all year. Paint the winter hours above.`]]
    ],
    change: (value) => editTimes(app, () => { plan.clock = value; })
  });
}

// What everything costs. Before the hours are known the fields are those of a plan with different rates.
function rateFields(app) {
  const { state: { plan }, derived: { meter } } = app;
  const isFlat = plan.type === 'flat';
  return el('section', { class: 'rates', 'aria-labelledby': 'plan-rates-title' }, el('h2', { class: 'hidden-visually', id: 'plan-rates-title' }, 'Rates'),
    isFlat ? centsField(app, { id: 'plan-rate', name: 'paint-1', label: 'Rate', hint: 'What you pay for power, all day.', value: plan.rate, set: (text) => { plan.rate = text; } })
      : [plan.groups.map((group, index) => centsField(app, {
        id: `rate-${group.id}-price`, name: paintClass(plan, group.id), label: groupName(group, index), hint: 'The hours painted above.', value: group.rate, set: (text) => { group.rate = text; }
      })), centsField(app, { id: 'plan-other', name: paintClass(plan, OTHER), label: 'All other times', hint: 'Often called off-peak.', value: plan.other, set: (text) => { plan.other = text; } })],
    meter.sendsPower && centsField(app, {
      id: 'plan-feed-in', name: 'feed-in', label: 'Feed-in rate', hint: 'What you are paid for solar.', value: plan.feedIn, set: (text) => { plan.feedIn = text; }
    }),
    centsField(app, { id: 'plan-supply', name: 'supply', label: 'Daily supply charge', hint: 'Charged even if you use nothing.', per: 'day', value: plan.supply, set: (text) => { plan.supply = text; } }));
}

export function planStep(app) {
  const { plan } = app.state;
  return stepPage(app, 'plan', { title: 'What do you pay for power, and when?', intro: 'Copy this from a recent bill, using the rates that include GST.' },
    painter(app, exactTimes(app)),
    rateFields(app),
    clockQuestion(app),
    el('div', null, billHelp(),
      disclosure('plan-currency-more', 'Not in Australia?', selectField({
        id: 'plan-currency', label: 'Currency', value: plan.currency, options: [['dollar', '$ and cents'], ['pound', '£ and pence'], ['euro', '€ and cents']],
        change: (value) => app.edit(() => { plan.currency = value; })
      }))));
}
