import { defineProfile } from '../CountryProfile'

/** Croatia. */
export default defineProfile({
  code: 'HR',
  name: 'Croatia',
  languages: ['hr'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  optionalWords: { openingType: 'ul' },
})
