import { defineProfile } from '../CountryProfile'

/** Denmark. */
export default defineProfile({
  code: 'DK',
  name: 'Denmark',
  languages: ['da'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // danmarksadresser.dk, "Sådan gengives en adresse": `H.C. Andersens Boulevard 34, 1. th, 1553 København V`.
  unitStyle: 'floor',
  townNames: {
    'København': ['Copenhagen'],
  },
  // #416: 90.5-94.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
