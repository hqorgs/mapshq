import { defineProfile } from '../CountryProfile'

/** Portugal. */
export default defineProfile({
  code: 'PT',
  name: 'Portugal',
  languages: ['pt'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
