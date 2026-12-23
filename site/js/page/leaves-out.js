// What the calculations do not include, for the start and for the answer.

import { bullets } from './forms.js';

export const leavesOutList = () => bullets(['Demand charges, which are based on your highest use in a short time.', 'Rates that rise or fall once you use a certain amount.',
  'Plans that follow the wholesale price.', 'Feed-in rates that change by time of day.', 'Payments for joining a virtual power plant.',
  'Quotes that include new solar panels.', 'Warranties that end early after a set amount of use.', 'Separately metered circuits, such as off-peak hot water.',
  'Price rises, interest, and any value after the warranty ends.', 'Backup power in a blackout.', 'Short peaks inside each reading, which the meter does not show.']);
