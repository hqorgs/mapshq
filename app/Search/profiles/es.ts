import { defineProfile } from '../CountryProfile'

/** Spain. Castilian street types are canonical; Catalan, Galician and Basque forms resolve to the same canonical forms. */
export default defineProfile({
  code: 'ES',
  name: 'Spain',
  languages: ['es', 'ca', 'gl', 'eu'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
})
