import { defineProfile } from '../CountryProfile'

/** Latvia. */
export default defineProfile({
  code: 'LV',
  name: 'Latvia',
  languages: ['lv'],
  numberPosition: 'last',
  namedHouses: true,
  numberParts: 'building',
  template: '{street} {number} {unit}, {city}, {postcode}',
  // #416: 98.6-98.9% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
