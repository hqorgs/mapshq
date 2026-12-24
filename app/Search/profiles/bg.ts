import { defineProfile } from '../CountryProfile'

/** Bulgaria. */
export default defineProfile({
  code: 'BG',
  name: 'Bulgaria',
  languages: ['bg'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  optionalWords: { openingType: 'ul' },
})
