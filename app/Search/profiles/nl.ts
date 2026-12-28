import { defineProfile } from '../CountryProfile'

/** Netherlands. */
export default defineProfile({
  code: 'NL',
  name: 'Netherlands',
  languages: ['nl'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 97.6 },
  template: '{street} {number} {unit}, {postcode} {city}',
  // The national address register writes 2A, 5-1, 101B-A and 113-BS.
  unitStyle: 'addition',
  // Its commonest additions in words: bis (Utrecht), rood and zwart (Haarlem), and the like.
  numberSuffixes: ['bis', 'bs', 'bsa', 'rd', 'zw', 'tr'],
  townNames: {
    "'s-Gravenhage": ['Den Haag', 'The Hague'],
    "'s-Hertogenbosch": ['Den Bosch'],
  },
})
