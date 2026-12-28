import { defineProfile } from '../CountryProfile'

/** Poland. */
export default defineProfile({
  code: 'PL',
  name: 'Poland',
  languages: ['pl'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 95.8 },
  template: '{street} {number} {unit}, {postcode} {city}',
  optionalWords: { openingType: 'ul' },
  townNames: {
    'Kraków': ['Cracow'],
    Warszawa: ['Warsaw'],
  },
})
