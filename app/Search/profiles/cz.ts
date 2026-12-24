import { defineProfile } from '../CountryProfile'

/** Czechia. */
export default defineProfile({
  code: 'CZ',
  name: 'Czechia',
  languages: ['cs'],
  numberPosition: 'last',
  registryNumbers: true,
  template: '{street} {number}, {postcode} {city}',
  optionalWords: { openingType: 'ul' },
  townNames: {
    'Plzeň': ['Pilsen'],
    Praha: ['Prague'],
  },
})
