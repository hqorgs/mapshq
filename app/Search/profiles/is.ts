import { defineProfile } from '../CountryProfile'

/** Iceland. */
export default defineProfile({
  code: 'IS',
  name: 'Iceland',
  languages: ['is'],
  numberPosition: 'last',
  // The address register's handbook (Handbók um skráningu staðfanga, chapter 6): `6A`, `6C bakhús`.
  unitStyle: 'letter',
  template: '{street} {number} {unit}, {postcode} {city}',
})
