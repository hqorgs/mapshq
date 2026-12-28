/**
 * Towns by their names in other languages (#424): `gaillimh` for `galway`,
 * `genf` for `geneve`, `kolozsvar` for `cluj napoca`. The register has one
 * name, and people write their own.
 *
 * `resources/data/town-names.json` is made by `scripts/town-names.ts` from
 * GeoNames (CC BY 4.0, licence row S30) and the towns of a release. A country
 * profile's own list (`townNames`) goes before it.
 */
import file from '../../resources/data/town-names.json'

export interface TownNamesFile {
  source: string
  licence: string
  /** The release whose towns were compared. */
  release: string
  /** Per country, the register's name (folded) and the town's other names (folded). */
  countries: Record<string, Record<string, string[]>>
}

/** The other names of a country's towns to the register's, both folded. */
export function otherTownNames(country: string, { countries }: TownNamesFile = file as TownNamesFile): Array<readonly [string, string]> {
  return Object.entries(countries[country] ?? {}).flatMap(([town, others]) => others.map(other => [other, town] as const))
}
