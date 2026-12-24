import { defineProfile } from '../CountryProfile'

/** Italy. Italian street types are canonical; German names in South Tyrol go to `name_alt`. */
export default defineProfile({
  code: 'IT',
  name: 'Italy',
  languages: ['it', 'de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}, {state}',
  codeFollowsCity: true,
  openingTypes: { v: 'via' },
})
