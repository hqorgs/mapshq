import { defineProfile } from '../CountryProfile'

/** Hungary. */
export default defineProfile({
  code: 'HU',
  name: 'Hungary',
  languages: ['hu'],
  numberPosition: 'last',
  template: '{city}, {street} {number} {unit}, {postcode}',
})
