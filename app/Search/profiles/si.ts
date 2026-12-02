import { defineProfile } from '../CountryProfile'

/** Slovenia. */
export default defineProfile({
  code: 'SI',
  name: 'Slovenia',
  languages: ['sl'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
