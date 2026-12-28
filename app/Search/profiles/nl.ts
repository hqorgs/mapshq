import { defineProfile } from '../CountryProfile'

/** Netherlands. */
export default defineProfile({
  code: 'NL',
  name: 'Netherlands',
  languages: ['nl'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // The national address register writes 2A, 5-1, 101B-A and 113-BS.
  unitStyle: 'addition',
  // Its commonest additions in words: bis (Utrecht), rood and zwart (Haarlem), and the like.
  numberSuffixes: ['bis', 'bs', 'bsa', 'rd', 'zw', 'tr'],
  townNames: {
    "'s-Gravenhage": ['Den Haag', 'The Hague'],
    "'s-Hertogenbosch": ['Den Bosch'],
  },
  // #416: 95.3-97.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
