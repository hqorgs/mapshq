import { defineProfile } from '../CountryProfile'

/** Hungary. */
export default defineProfile({
  code: 'HU',
  name: 'Hungary',
  languages: ['hu'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 94.9 },
  template: '{city}, {street} {number} {unit}, {postcode}',
})
