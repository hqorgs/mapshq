import { defineProfile } from '../CountryProfile'

/** Belgium. French street types are canonical; Dutch and German names and abbreviations resolve to the same canonical forms, and the build puts the other language's name in `name_alt`. */
export default defineProfile({
  code: 'BE',
  name: 'Belgium',
  languages: ['fr', 'nl', 'de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  openingTypes: { r: 'rue' },
})
