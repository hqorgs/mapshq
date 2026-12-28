import { defineProfile } from '../CountryProfile'

/** Greece. */
export default defineProfile({
  code: 'GR',
  name: 'Greece',
  languages: ['el'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // #416: 90.6-94.9% within 300 m at 300-600 m (businesses).
  maxInterpolationGapMeters: 600,
})
