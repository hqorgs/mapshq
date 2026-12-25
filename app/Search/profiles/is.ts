import { defineProfile } from '../CountryProfile'

/** Iceland. */
export default defineProfile({
  code: 'IS',
  name: 'Iceland',
  languages: ['is'],
  numberPosition: 'last',
  // The address register's handbook (Handbók um skráningu staðfanga, chapter 6): `6A`, `6C bakhús`.
  unitStyle: 'letter',
  // The country around a town, with the town's name in its postcode: `Selfoss, dreifbýli` is 801 Selfoss (#316).
  townName: name => name.replace(/, (dreifbýli|utan Glerár)$/, ''),
  template: '{street} {number} {unit}, {postcode} {city}',
})
