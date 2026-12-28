import { defineProfile } from '../CountryProfile'

/** The eight postcode areas whose post town is London (#412): E, EC, N, NW, SE, SW, W and WC. */
const LONDON_POSTCODE_AREA = /^(?:E|EC|N|NW|SE|SW|W|WC)\d/i

/** United Kingdom. */
export default defineProfile({
  code: 'GB',
  name: 'United Kingdom',
  languages: ['en'],
  numberPosition: 'first',
  neighbourGap: { meters: 600, within300m: 94.0 },
  template: '{unit}, {number} {street}, {city} {postcode}',
  streetPostcodeArea: true,
  // The register names the borough (`City of Westminster`) or suburb (`Acton`, `Hammersmith`)
  // instead of London, while outer London post towns (`Croydon`, `Harrow`) use their own areas (#412).
  cityRegions: { LONDON: 'London' },
  townName: (name, within) => within?.postcode && LONDON_POSTCODE_AREA.test(within.postcode.trim()) ? 'London' : name,
})
