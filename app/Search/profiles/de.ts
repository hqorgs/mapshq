import { defineProfile } from '../CountryProfile'

/** Germany. */
export default defineProfile({
  code: 'DE',
  name: 'Germany',
  languages: ['de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
