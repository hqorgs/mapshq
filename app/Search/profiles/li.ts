import { defineProfile } from '../CountryProfile'

/** Liechtenstein. */
export default defineProfile({
  code: 'LI',
  name: 'Liechtenstein',
  languages: ['de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
