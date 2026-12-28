import { defineProfile } from '../CountryProfile'

/** Luxembourg. French street types are canonical; German and Luxembourgish forms resolve to the same canonical forms. */
export default defineProfile({
  code: 'LU',
  name: 'Luxembourg',
  languages: ['fr', 'de', 'lb'],
  numberPosition: 'first',
  template: '{number} {street} {unit}, {postcode} {city}',
  openingTypes: { r: 'rue' },
  townNames: {
    Luxembourg: ['Luxemburg', 'Lëtzebuerg'],
  },
  // #416: 98.6-98.9% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
