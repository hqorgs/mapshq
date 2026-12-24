import { defineProfile } from '../CountryProfile'

/** Denmark. */
export default defineProfile({
  code: 'DK',
  name: 'Denmark',
  languages: ['da'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  townNames: {
    'København': ['Copenhagen'],
  },
})
