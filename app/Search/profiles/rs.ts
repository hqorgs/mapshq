import { defineProfile } from '../CountryProfile'

/** Serbia. */
export default defineProfile({
  code: 'RS',
  name: 'Serbia',
  languages: ['sr'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
