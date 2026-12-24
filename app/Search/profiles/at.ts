import { defineProfile } from '../CountryProfile'

/** Austria. */
export default defineProfile({
  code: 'AT',
  name: 'Austria',
  languages: ['de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  townNames: {
    Wien: ['Vienna'],
  },
})
