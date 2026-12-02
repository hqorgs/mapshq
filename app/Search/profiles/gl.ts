import { defineProfile } from '../CountryProfile'

/** Greenland. */
export default defineProfile({
  code: 'GL',
  name: 'Greenland',
  languages: ['da'],
  numberPosition: 'last',
  template: '{street} {number}, {postcode} {city}',
})
