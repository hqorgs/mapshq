import { defineProfile } from '../CountryProfile'

/** Iceland. */
export default defineProfile({
  code: 'IS',
  name: 'Iceland',
  languages: ['is'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
