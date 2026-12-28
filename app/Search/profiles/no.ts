import { defineProfile } from '../CountryProfile'

/** Norway. */
export default defineProfile({
  code: 'NO',
  name: 'Norway',
  languages: ['no'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // #416: 95.3-97.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
