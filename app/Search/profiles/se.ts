import { defineProfile } from '../CountryProfile'

/** Sweden. */
export default defineProfile({
  code: 'SE',
  name: 'Sweden',
  languages: ['sv'],
  numberPosition: 'last',
  neighbourGap: { meters: 1000, within300m: 90.6 },
  template: '{street} {number} {unit}, {postcode} {city}',
})
