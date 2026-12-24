// What to say about the size of a battery beside the spare solar and the power bought in a typical day, from
// typicalNeeds() in size.js. Every sentence follows from those figures alone: "usually" is at least half of the days.

import { capitalise, clockTime, list, shortMonth } from './format.js';

const monthsText = (months) => `${shortMonth(months[0])} to ${shortMonth(months.at(-1))}`;

// How to speak of each season, `short` being for where there is little room, where the names of the months stand in for a season that is not known.
export function seasonNames({ summer, winter, known }) {
  const name = (season, months) => (known ? { inIt: `in ${season}`, day: `A ${season} day`, short: capitalise(season) }
    : { inIt: `from ${monthsText(months)}`, day: `A day in ${monthsText(months)}`, short: monthsText(months) });
  return { summer: name('summer', summer), winter: name('winter', winter) };
}

const isAllDay = ({ from, to }) => from === 0 && to === 24;

// "from 3 pm to 8 am", "all day", or "" where there are no such hours.
export function hoursText(hours) {
  if (hours === null) return '';
  return isAllDay(hours) ? 'all day' : `from ${clockTime(hours.from * 60)} to ${clockTime((hours.to % 24) * 60)}`;
}

function solarText({ solar: { least, typical, most } }, capacity) {
  if (most === 0) return 'there is no spare solar to fill it';
  if (least >= capacity) return 'there is enough spare solar to fill it every day';
  if (typical >= capacity) return 'there is usually enough spare solar to fill it';
  return most >= capacity ? 'there is usually too little spare solar to fill it' : 'there is never enough spare solar in one day to fill it';
}

function boughtTexts(seasons, capacity) {
  const holds = ({ needs }) => capacity >= needs.bought.typical;
  // Without solar hours the figure is for a whole day, so the two cannot always be spoken of together. The hours
  // themselves are in the key of the chart. They can be any, so they are not called a night.
  const kinds = new Map([[true, 'in a day'], [false, 'outside its solar hours']]);
  return [...kinds].flatMap(([allDay, when]) => {
    const some = seasons.filter(({ needs }) => needs.hours !== null && isAllDay(needs.hours) === allDay);
    if (some.length === 0) return [];
    const [first, second] = some;
    const buys = `this home usually buys ${when}`;
    const where = seasons.length === 2 && some.length === 2 ? '' : ` ${first.inIt}`;
    if (!second || holds(first) === holds(second)) return [`It holds ${holds(first) ? 'at least as much as' : 'less than'} ${buys}${where}.`];
    const [enough, short] = holds(first) ? [first, second] : [second, first];
    return [`It holds at least as much as ${buys} ${enough.inIt}, but not ${short.inIt}.`];
  });
}

// `needs` is from typicalNeeds(), `names` from seasonNames(), and `capacity` in kWh, without what is
// kept for blackouts, or undefined while it is not typed. `source` is from sourceName().
export function describeSize(needs, names, capacity, source = 'your file') {
  const all = ['summer', 'winter'].map((season) => ({ needs: needs[season], ...names[season] }));
  const seasons = all.filter((one) => one.needs);
  if (seasons.length === 0) return `${capitalise(source)} has too few whole days ${list(all.map(({ inIt }) => inIt), 'or')} to show a typical one.`;
  const missing = all.filter((one) => !one.needs).map(({ inIt }) => `${capitalise(source)} has too few whole days ${inIt} to show one.`);
  if (capacity === undefined) return ['Enter a usable capacity to compare it with a typical day.', ...missing].join(' ');
  if (capacity === 0) return ['All of the battery is kept for blackouts, so there is none to use from day to day.', ...missing].join(' ');
  const texts = seasons.map((one) => solarText(one.needs, capacity));
  const solar = seasons.length === 2 && texts[0] === texts[1] ? [`${capitalise(seasons[0].inIt)} and ${seasons[1].inIt}, ${texts[0]}.`]
    : seasons.map(({ inIt }, i) => `${capitalise(inIt)} ${texts[i]}.`);
  return [...solar, ...boughtTexts(seasons, capacity), ...missing].join(' ');
}
