import { defineProfile } from '../CountryProfile'

/** Poland. */
export default defineProfile({
  code: 'PL',
  name: 'Poland',
  languages: ['pl'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  optionalWords: { openingType: 'ul' },
  townNames: {
    'Kraków': ['Cracow'],
    Warszawa: ['Warsaw'],
  },
  // #416: 95.3-97.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
