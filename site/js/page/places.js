// Where the home is, which sets its time zone.

import { isTimeZone, timeZone, toLabel } from '../time.js';

export const PLACES = [
  { id: 'nsw', name: 'New South Wales', zone: 'Australia/Sydney' },
  { id: 'vic', name: 'Victoria', zone: 'Australia/Melbourne' },
  { id: 'qld', name: 'Queensland', zone: 'Australia/Brisbane' },
  { id: 'sa', name: 'South Australia', zone: 'Australia/Adelaide' },
  { id: 'wa', name: 'Western Australia', zone: 'Australia/Perth' },
  { id: 'tas', name: 'Tasmania', zone: 'Australia/Hobart' },
  { id: 'act', name: 'Australian Capital Territory', zone: 'Australia/Sydney' },
  { id: 'nt', name: 'Northern Territory', zone: 'Australia/Darwin' }
];
export const ELSEWHERE = 'other';

export const placeOf = (id) => PLACES.find((place) => place.id === id) ?? null;
export const placeName = ({ place, zone }) => placeOf(place)?.name ?? zone.replaceAll('_', ' ');

// Zones where a NEM12 file may not use UTC+10, with a name for their own time.
const OWN_CLOCKS = {
  'Australia/Perth': 'Western Australian time', 'Australia/West': 'Western Australian time', 'Australia/Eucla': 'Central Western time',
  'Australia/Darwin': 'Northern Territory time', 'Australia/North': 'Northern Territory time'
};
export const ownClock = (zone) => (Object.hasOwn(OWN_CLOCKS, zone) ? OWN_CLOCKS[zone] : null);

// { place, zone } for a time zone, such as the browser's.
export function startPlace(zone) {
  const place = PLACES.find((one) => one.zone === zone);
  if (place) return { place: place.id, zone };
  return { place: ELSEWHERE, zone: isTimeZone(zone) ? zone : 'UTC' };
}

// Every zone to choose from, with the current one even if the browser does not list it.
export function allZones(current) {
  return [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', current])].sort();
}

// How far daylight saving moves the clocks, in minutes. 0 without it.
export function daylightSaving(zone, year) {
  const { offsetAt } = timeZone(zone);
  return Math.abs(offsetAt(toLabel(year, 1, 1)) - offsetAt(toLabel(year, 7, 1)));
}

export const hasDaylightSaving = (zone, year) => daylightSaving(zone, year) !== 0;

// The months of summer and winter at a place, as { summer, winter, known }. Clocks that go forward do so for the summer,
// and all of Australia is in the south. Anywhere else the two are only the months of the south, and known is false: show
// them by the names of the months.
export function summerAndWinter(zone, year = new Date().getFullYear()) {
  const [warm, cool] = [[12, 1, 2], [6, 7, 8]];
  const { offsetAt } = timeZone(zone);
  const ahead = offsetAt(toLabel(year, 1, 1)) - offsetAt(toLabel(year, 7, 1));
  if (ahead < 0) return { summer: cool, winter: warm, known: true };
  return { summer: warm, winter: cool, known: ahead > 0 || zone.startsWith('Australia/') };
}

// "UTC+9:30"
export function offsetText(minutes) {
  const size = Math.abs(minutes);
  return `UTC${minutes < 0 ? '−' : '+'}${Math.floor(size / 60)}:${String(size % 60).padStart(2, '0')}`;
}

// The offsets clocks really use, from UTC-12:00 to UTC+14:00.
export const OFFSETS = [...Array.from({ length: 27 }, (_, i) => (i - 12) * 60),
  -570, -210, 210, 270, 330, 345, 390, 525, 570, 630, 765].sort((a, b) => a - b);
