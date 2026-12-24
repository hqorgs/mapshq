import { defineProfile } from '../CountryProfile'

/** Switzerland. German street types are canonical, then French, then Italian; names in the other languages go to `name_alt`. */
export default defineProfile({
  code: 'CH',
  name: 'Switzerland',
  languages: ['de', 'fr', 'it'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  openingTypes: { r: 'rue' },
})
