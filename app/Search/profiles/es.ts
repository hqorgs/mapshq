import { defineProfile } from '../CountryProfile'

/** Spain. Castilian street types are canonical; Catalan, Galician and Basque forms resolve to the same canonical forms. */
export default defineProfile({
  code: 'ES',
  name: 'Spain',
  languages: ['es', 'ca', 'gl', 'eu'],
  numberPosition: 'last',
  numberParts: 'none',
  // The postal union's sheet for Spain: `Calle Huertas 18, 4º, C`.
  unitStyle: 'comma',
  template: '{street} {number} {unit}, {postcode} {city}',
  openingTypes: { c: 'calle' },
  // The register writes PASEO GRACIA and CALLE MALLORCA for Passeig de Gràcia and Carrer de Mallorca, PASEO CASTELLANA for Paseo de la Castellana.
  optionalWords: { between: ['de', 'del', 'dels', 'd'], articles: ['la', 'las', 'el', 'los', 'les', 'els', 'l'] },
  townNames: {
    Sevilla: ['Seville'],
    Zaragoza: ['Saragossa'],
  },
})
