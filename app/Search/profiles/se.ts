import { defineProfile } from '../CountryProfile'

/** Sweden. */
export default defineProfile({
  code: 'SE',
  name: 'Sweden',
  languages: ['sv'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // #416: 96.8% within 300 m at 300-600 m, 90.6% at 600-1,000 m (businesses).
  maxInterpolationGapMeters: 1000,
})
