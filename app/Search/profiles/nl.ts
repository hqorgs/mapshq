import { defineProfile } from '../CountryProfile'

/** Netherlands. */
export default defineProfile({
  code: 'NL',
  name: 'Netherlands',
  languages: ['nl'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  townNames: {
    "'s-Gravenhage": ['Den Haag', 'The Hague'],
    "'s-Hertogenbosch": ['Den Bosch'],
  },
})
