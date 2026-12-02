import { defineProfile } from '../CountryProfile'

/** Lithuania. */
export default defineProfile({
  code: 'LT',
  name: 'Lithuania',
  languages: ['lt'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
