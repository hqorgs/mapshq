import { defineProfile } from '../CountryProfile'

/** Slovakia. */
export default defineProfile({
  code: 'SK',
  name: 'Slovakia',
  languages: ['sk'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
