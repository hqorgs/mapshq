import { defineProfile } from '../CountryProfile'

/** Latvia. */
export default defineProfile({
  code: 'LV',
  name: 'Latvia',
  languages: ['lv'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {city}, {postcode}',
})
