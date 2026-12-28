import { defineProfile } from '../CountryProfile'

/** Croatia. */
export default defineProfile({
  code: 'HR',
  name: 'Croatia',
  languages: ['hr'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  // A settlement in parts: `Donje Vratno-dio` (part), `Sušobreg-dio (Donji Sušobreg)`, `2 Vela Luka` (#316).
  townName: name => name.replace(/-dio( \(.*\))?$/, '').replace(/^\d+ (?=\p{Lu})/u, ''),
  optionalWords: { openingType: 'ul' },
  // #416: 90.5-94.6% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
})
