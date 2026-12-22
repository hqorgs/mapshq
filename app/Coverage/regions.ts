/**
 * Coverage inside a country (#23, #25): how many addresses each US state and
 * German Land has against its homes. A country can read `rooftop` while one
 * of its regions has almost nothing (Bavaria, New Hampshire); this is what
 * shows it. Measured from the conflated addresses, so a home two sources both
 * give counts once, and kept on the build's `CountryCoverage` row, in
 * coverage.json and on the public coverage page.
 */

import { existsSync } from 'node:fs'
import { conflatedFile } from '../Data/Conflation'
import { duckdbRows } from '../Data/duckdb'
import { DE_LAENDER, resolveDeLandCode } from '../Data/sources/de-coverage'
import { US_STATE_HOUSING_UNITS } from '../Data/sources/us-nad'
import { quoteSql } from '../Data/Staging'
import us from '../Search/profiles/us'
import { dbJson } from '../Support/dbValues'

export interface RegionCoverage {
  /** ISO 3166-2, `US-TX`. */
  code: string
  name: string
  addresses: number
  /** Housing units (US Census) or households (Destatis): what the addresses are measured against. */
  homes: number
  /** Addresses per home. Above 1 where a source also lists businesses and units. */
  ratio: number
}

interface RegionBaseline {
  regions: ReadonlyArray<{ code: string, name: string, homes: number }>
  /** The region a source's own value means; undefined for one it does not know. */
  resolve: (raw: string) => string | undefined
}

const US_CODES = new Map(Object.keys(US_STATE_HOUSING_UNITS).flatMap(state => [[state, `US-${state}`], [String(us.regions[state]).toUpperCase(), `US-${state}`]]))

const BASELINES: Readonly<Record<string, RegionBaseline>> = {
  US: {
    regions: Object.entries(US_STATE_HOUSING_UNITS).map(([state, homes]) => ({ code: `US-${state}`, name: String(us.regions[state]), homes })),
    resolve: raw => US_CODES.get(raw.trim().toUpperCase()),
  },
  DE: {
    regions: DE_LAENDER.map(land => ({ code: land.code, name: land.name, homes: land.households })),
    resolve: resolveDeLandCode,
  },
}

/** The countries measured by region. */
export const REGION_COUNTRIES = Object.keys(BASELINES)

/** Every region of `country`, the least covered first; null for a country without baselines. */
export function regionCoverage(country: string, counts: Readonly<Record<string, number>>): RegionCoverage[] | null {
  const baseline = BASELINES[country.toUpperCase()]
  if (!baseline)
    return null
  const addresses = new Map<string, number>()
  for (const [raw, n] of Object.entries(counts)) {
    const code = baseline.resolve(raw)
    if (code)
      addresses.set(code, (addresses.get(code) ?? 0) + n)
  }
  return baseline.regions
    .map((region) => {
      const n = addresses.get(region.code) ?? 0
      return { ...region, addresses: n, ratio: Math.round(n / region.homes * 1000) / 1000 }
    })
    .sort((a, b) => a.ratio - b.ratio || a.code.localeCompare(b.code))
}

/** `regionCoverage` of a build's conflated addresses; null without baselines or without the file. */
export async function measureRegions(buildDir: string, country: string): Promise<RegionCoverage[] | null> {
  const file = conflatedFile(buildDir, country)
  if (!BASELINES[country.toUpperCase()] || !existsSync(file))
    return null
  const counts: Record<string, number> = {}
  for await (const row of duckdbRows<{ region: string, n: number | bigint }>(`
    SELECT region, count(*) AS n FROM read_parquet(${quoteSql(file)})
    WHERE NOT duplicate AND number IS NOT NULL AND region IS NOT NULL GROUP BY region`))
    counts[row.region] = Number(row.n)
  return regionCoverage(country, counts)
}

/** The regions a `country_coverages.regions` value holds; empty for none. */
export function parseRegions(raw: unknown): RegionCoverage[] {
  const value = dbJson(raw)
  return Array.isArray(value) ? value as RegionCoverage[] : []
}
