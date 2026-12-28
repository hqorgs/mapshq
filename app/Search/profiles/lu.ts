import { defineProfile } from '../CountryProfile'

/** Luxembourg. French street types are canonical; German and Luxembourgish forms resolve to the same canonical forms. */
export default defineProfile({
  code: 'LU',
  name: 'Luxembourg',
  languages: ['fr', 'de', 'lb'],
  numberPosition: 'first',
  neighbourGap: { meters: 600, within300m: 98.9 },
  template: '{number} {street} {unit}, {postcode} {city}',
  openingTypes: { r: 'rue' },
  townNames: {
    Luxembourg: ['Luxemburg', 'Lëtzebuerg'],
  },
})
