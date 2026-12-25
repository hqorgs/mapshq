/**
 * Cities with streets but no houses (#305): a register can cover a country
 * and miss a whole city in it, as the US National Address Database misses
 * Philadelphia and 155 more. A state's total hides that, so each build counts
 * the house numbers around the centre of every city, and the release gate
 * names the ones that have almost none.
 */

import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { clusterDir } from '../Data/Clustering'
import { conflatedFile } from '../Data/Conflation'
import { duckdbRows } from '../Data/duckdb'
import { quoteSql } from '../Data/Staging'

/** A city this large with fewer addresses than `EMPTY_CITY_ADDRESSES` around its centre has a hole in it. */
export const EMPTY_CITY_PEOPLE = 30_000
export const EMPTY_CITY_ADDRESSES = 500
/** How far around the centre, in degrees: about 3 km each way at 43 degrees north. */
const REACH = { lat: 0.025, lon: 0.035 }

export interface EmptyCity {
  name: string
  /** GeoNames' first-order region code: a US state's letters. */
  region: string
  people: number
  addresses: number
}

export const emptyCitiesFile = (buildDir: string, country: string): string => join(clusterDir(buildDir, country), 'empty-cities.json')

/**
 * The country's cities without houses, largest first, also written beside its
 * cluster report. Null when most of its cities have none: the country is
 * covered by streets, and no city of it stands out.
 */
export async function measureEmptyCities(buildDir: string, country: string, places: readonly GeoNamesPlace[]): Promise<EmptyCity[] | null> {
  const file = conflatedFile(buildDir, country)
  const cities = places.filter(p => p.country === country.toUpperCase() && p.population >= EMPTY_CITY_PEOPLE)
  if (!existsSync(file) || !cities.length)
    return null
  const empty: EmptyCity[] = []
  const around = `VALUES ${cities.map((c, i) => `(${i}, ${Number(c.lat)}, ${Number(c.lng)})`).join(', ')}`
  for await (const row of duckdbRows<{ city: number, n: number | bigint }>(`
    WITH cells AS (
      SELECT CAST(floor(lat * 200) AS INTEGER) AS y, CAST(floor(lon * 200) AS INTEGER) AS x, count(*) AS n
      FROM read_parquet(${quoteSql(file)})
      WHERE NOT duplicate AND number IS NOT NULL AND placement IS DISTINCT FROM 'range' GROUP BY ALL
    ), cities(city, lat, lon) AS (${around})
    SELECT city, CAST(coalesce(sum(n), 0) AS BIGINT) AS n FROM cities LEFT JOIN cells
      ON y BETWEEN floor((lat - ${REACH.lat}) * 200) AND floor((lat + ${REACH.lat}) * 200) AND x BETWEEN floor((lon - ${REACH.lon}) * 200) AND floor((lon + ${REACH.lon}) * 200)
    GROUP BY city HAVING coalesce(sum(n), 0) < ${EMPTY_CITY_ADDRESSES}`)) {
    const city = cities[Number(row.city)]!
    empty.push({ name: city.name, region: city.admin1, people: city.population, addresses: Number(row.n) })
  }
  const found = empty.length * 2 > cities.length ? null : empty.sort((a, b) => b.people - a.people || a.name.localeCompare(b.name))
  mkdirSync(dirname(emptyCitiesFile(buildDir, country)), { recursive: true })
  writeFileSync(emptyCitiesFile(buildDir, country), `${JSON.stringify(found, null, 2)}\n`)
  return found
}

/** What a build measured for `country`; null when it did not, or no city stands out. */
export function readEmptyCities(buildDir: string, country: string): EmptyCity[] | null {
  const file = emptyCitiesFile(buildDir, country)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as EmptyCity[] | null : null
}

/** One sentence for the release gate, naming the largest; null for none. */
export function emptyCitiesWarning(country: string, cities: readonly EmptyCity[] | null): string | null {
  if (!cities?.length)
    return null
  const people = cities.reduce((n, c) => n + c.people, 0)
  const named = cities.slice(0, 10).map(c => c.name)
  const rest = cities.length - named.length
  return `${country} has almost no houses in ${cities.length === 1 ? 'one city' : `${cities.length} cities`} of more than ${EMPTY_CITY_PEOPLE.toLocaleString('en')} people (${people.toLocaleString('en')} people in all): ${named.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}.`
}
