import { defineProfile } from '../CountryProfile'

/** Cyprus. Greek and Turkish are official, and most signs and mail are in English as well. */
export default defineProfile({
  code: 'CY',
  name: 'Cyprus',
  languages: ['el', 'en', 'tr'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // #416: 90.6-94.9% within 300 m at 300-600 m (businesses).
  maxInterpolationGapMeters: 600,
})
