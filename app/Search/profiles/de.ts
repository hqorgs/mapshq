import { defineProfile } from '../CountryProfile'

/** Germany. */
export default defineProfile({
  code: 'DE',
  name: 'Germany',
  languages: ['de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // Berlin and Hamburg are Länder that are each one municipality.
  cityRegions: { BE: 'Berlin', HH: 'Hamburg' },
})
