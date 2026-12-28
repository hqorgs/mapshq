import { defineProfile } from '../CountryProfile'

/** Cyprus. Greek and Turkish are official, and most signs and mail are in English as well. */
export default defineProfile({
  code: 'CY',
  name: 'Cyprus',
  languages: ['el', 'en', 'tr'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 92.3 },
  template: '{street} {number} {unit}, {postcode} {city}',
})
