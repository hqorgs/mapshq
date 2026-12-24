import { defineProfile } from '../CountryProfile'

/** Spain. Castilian street types are canonical; Catalan, Galician and Basque forms resolve to the same canonical forms. */
export default defineProfile({
  code: 'ES',
  name: 'Spain',
  languages: ['es', 'ca', 'gl', 'eu'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  openingTypes: { c: 'calle' },
  // The register writes PASEO GRACIA and CALLE MALLORCA for Passeig de Gràcia and Carrer de Mallorca.
  optionalWords: { between: ['de', 'del', 'd'] },
  townNames: {
    Sevilla: ['Seville'],
    Zaragoza: ['Saragossa'],
  },
})
