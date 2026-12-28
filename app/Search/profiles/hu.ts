import { defineProfile } from '../CountryProfile'

/** Hungary. */
export default defineProfile({
  code: 'HU',
  name: 'Hungary',
  languages: ['hu'],
  numberPosition: 'last',
  template: '{city}, {street} {number} {unit}, {postcode}',
  // #416: 90.6-94.9% within 300 m at 300-600 m (businesses).
  maxInterpolationGapMeters: 600,
})
