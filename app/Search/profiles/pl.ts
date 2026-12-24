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
})
