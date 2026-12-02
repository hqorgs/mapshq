import { defineProfile } from '../CountryProfile'

/** Faroe Islands. */
export default defineProfile({
  code: 'FO',
  name: 'Faroe Islands',
  languages: ['fo', 'da'],
  numberPosition: 'last',
  template: '{street} {number}, {postcode} {city}',
})
