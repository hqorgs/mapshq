import { defineProfile } from '../CountryProfile'

/** Berlin and Hamburg are Länder that are each one municipality. */
const CITY_STATES: Readonly<Record<string, string>> = { BE: 'Berlin', HH: 'Hamburg' }

/** Germany. */
export default defineProfile({
  code: 'DE',
  name: 'Germany',
  languages: ['de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  blockStreets: true,
  cityRegions: CITY_STATES,
  // Berlin's register names the district (`Mitte`) and never the city.
  townName: (name, within) => CITY_STATES[within?.region ?? ''] ?? name,
  townNames: {
    Braunschweig: ['Brunswick'],
    Hannover: ['Hanover'],
    'Köln': ['Cologne'],
    'München': ['Munich'],
    'Nürnberg': ['Nuremberg'],
  },
})
