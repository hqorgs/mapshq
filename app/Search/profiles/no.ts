import { defineProfile } from '../CountryProfile'

/** Norway. */
export default defineProfile({
  code: 'NO',
  name: 'Norway',
  languages: ['no'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 95.4 },
  template: '{street} {number} {unit}, {postcode} {city}',
})
