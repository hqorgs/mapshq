import { defineProfile } from '../CountryProfile'

/** Sweden. */
export default defineProfile({
  code: 'SE',
  name: 'Sweden',
  languages: ['sv'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
