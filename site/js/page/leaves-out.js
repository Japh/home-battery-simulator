// What the calculations do not include, for the start and for the answer.

import { list } from './format.js';
import { bullets } from './forms.js';

// Short peaks, with how long each reading of the file is if there is one: `minutes` lists the lengths.
export const peaksText = (minutes = []) => `Short peaks inside each reading${minutes.length > 0 ? ` of ${list(minutes.map(String), 'or')} minutes` : ''}, which the meter does not show. Your use can go above the battery’s power limit for a short time, and the rest then comes from the grid. So savings may be overstated, especially for a battery with a low power limit.`;

export const leavesOutList = (minutes) => bullets(['Demand charges, which are based on your highest use in a short time.', 'Rates that rise or fall once you use a certain amount.',
  'Plans that follow the wholesale price.', 'Feed-in rates that change by time of day.', 'Payments for joining a virtual power plant.',
  'Quotes that include new solar panels.', 'Warranties that end early after a set amount of use, unless you enter that limit with the quote.', 'Separately metered circuits, such as off-peak hot water.',
  'Price rises, and any value after the warranty ends.',
  'Interest or other returns you could have earned on the purchase price, or interest you would pay on money borrowed to buy the battery.', 'What backup power in a blackout is worth to you.', 'The lower efficiency of a battery that supplies only a little power at a time, which matters most for large systems.', peaksText(minutes)]);
