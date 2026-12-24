import { defineProfile } from '../CountryProfile'

/**
 * The register files a street in Tallinn or Kohtla-Järve under the city's
 * district (`linnaosa`), the city being the unit above, and writes `linn`
 * (town) after a town's name. A village keeps its `küla`: the post writes it.
 */
function townName(name: string, district?: string | null): string {
  const town = district && name.endsWith(' linnaosa') ? district : name
  return town.replace(/ linn$/, '')
}

/** Estonia. */
export default defineProfile({
  code: 'EE',
  name: 'Estonia',
  languages: ['et'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  townName,
})
