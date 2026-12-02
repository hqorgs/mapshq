import { defineProfile } from '../CountryProfile'

/** Estonia. */
export default defineProfile({
  code: 'EE',
  name: 'Estonia',
  languages: ['et'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
