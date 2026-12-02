import { defineProfile } from '../CountryProfile'

/** Norway. */
export default defineProfile({
  code: 'NO',
  name: 'Norway',
  languages: ['no'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
