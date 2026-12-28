import { defineProfile } from '../CountryProfile'

/** Greece. */
export default defineProfile({
  code: 'GR',
  name: 'Greece',
  languages: ['el'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 92.0 },
  template: '{street} {number} {unit}, {postcode} {city}',
})
