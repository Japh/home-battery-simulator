// The seasons where a home is.

import { summerAndWinter } from './places.js';

const DECEMBER = [12, 1, 2];
const JUNE = [6, 7, 8];

// 'south' or 'north' as far as a time zone tells, or null.
export function hemisphereOf(zone) {
  const { summer, known } = summerAndWinter(zone);
  return !known ? null : summer[0] === 12 ? 'south' : 'north';
}

// The two seasons to look at, summer first if it is known which that is: { id, name, when, months }.
export function seasonsOf(zone) {
  const hemisphere = hemisphereOf(zone);
  if (!hemisphere) {
    return [
      { id: 'december', name: 'Dec to Feb', when: 'from December to February', months: DECEMBER }, { id: 'june', name: 'Jun to Aug', when: 'from June to August', months: JUNE }
    ];
  }
  const [summer, winter] = hemisphere === 'south' ? [DECEMBER, JUNE] : [JUNE, DECEMBER];
  return [{ id: 'summer', name: 'Summer', when: 'in summer', months: summer }, { id: 'winter', name: 'Winter', when: 'in winter', months: winter }];
}
