import type { TownWithin } from '../CountryProfile'
import { defineProfile } from '../CountryProfile'

/**
 * The register files a street in Tallinn or Kohtla-Järve under the city's
 * district (`linnaosa`), the city being the unit above, and writes `linn`
 * (town) after a town's name. A village keeps its `küla`: the post writes it.
 * Its municipality, `Harku vald`, is written Harku.
 */
function townName(name: string, within?: TownWithin): string {
  const town = within?.district && name.endsWith(' linnaosa') ? within.district : name
  return town.replace(/ (?:linn|vald)$/, '')
}

/** Estonia. */
export default defineProfile({
  code: 'EE',
  name: 'Estonia',
  languages: ['et'],
  numberPosition: 'last',
  namedHouses: true,
  template: '{street} {number} {unit}, {postcode} {city}',
  // The Land and Spatial Development Board's address handbook, 18.7: `Lai tn 12-21`.
  unitStyle: 'flat',
  // #416: 98.6-98.9% within 300 m at 300-600 m (registers).
  maxInterpolationGapMeters: 600,
  townName,
})
