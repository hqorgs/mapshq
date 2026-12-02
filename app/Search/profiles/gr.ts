import { defineProfile } from '../CountryProfile'

/** Greece. */
export default defineProfile({
  code: 'GR',
  name: 'Greece',
  languages: ['el'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
