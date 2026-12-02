import { defineProfile } from '../CountryProfile'

/** Romania. */
export default defineProfile({
  code: 'RO',
  name: 'Romania',
  languages: ['ro'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {city} {postcode}',
})
