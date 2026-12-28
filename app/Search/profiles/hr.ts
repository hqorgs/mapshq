import { defineProfile } from '../CountryProfile'

/** Croatia. */
export default defineProfile({
  code: 'HR',
  name: 'Croatia',
  languages: ['hr'],
  numberPosition: 'last',
  neighbourGap: { meters: 600, within300m: 90.9 },
  template: '{street} {number} {unit}, {postcode} {city}',
  // A settlement in parts: `Donje Vratno-dio` (part), `Sušobreg-dio (Donji Sušobreg)`, `2 Vela Luka` (#316).
  townName: name => name.replace(/-dio( \(.*\))?$/, '').replace(/^\d+ (?=\p{Lu})/u, ''),
  optionalWords: { openingType: 'ul' },
})
