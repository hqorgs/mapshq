import { defineProfile } from '../CountryProfile'

/** France. */
export default defineProfile({
  code: 'FR',
  name: 'France',
  languages: ['fr'],
  numberPosition: 'first',
  template: '{number} {street} {unit}, {postcode} {city}',
  openingTypes: { r: 'rue' },
})
