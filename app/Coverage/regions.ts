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
  /** Named streets, and those of them no address names (#270). Absent on a build from before they were counted. */
  streets?: number
  streetsWithoutAddresses?: number
  /** `street` where most streets have no address: a search there finds the street, not the house. */
  level?: 'rooftop' | 'street'
}

export interface RegionStreets {
  streets: number
  withoutAddresses: number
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

/** Every region of `country`, the lowest first; null for a country without baselines. */
export function regionCoverage(country: string, counts: Readonly<Record<string, number>>, streets?: Readonly<Record<string, RegionStreets>>): RegionCoverage[] | null {
  const baseline = BASELINES[country.toUpperCase()]
  if (!baseline)
    return null
  const addresses = new Map<string, number>()
  for (const [raw, n] of Object.entries(counts)) {
    const code = baseline.resolve(raw)
    if (code)
      addresses.set(code, (addresses.get(code) ?? 0) + n)
  }
  const named = new Map<string, RegionStreets>()
  for (const [raw, n] of Object.entries(streets ?? {})) {
    const code = baseline.resolve(raw)
    if (!code)
      continue
    const known = named.get(code)
    named.set(code, { streets: (known?.streets ?? 0) + n.streets, withoutAddresses: (known?.withoutAddresses ?? 0) + n.withoutAddresses })
  }
  return baseline.regions
    .map((region) => {
      const n = addresses.get(region.code) ?? 0
      const row: RegionCoverage = { ...region, addresses: n, ratio: Math.round(n / region.homes * 1000) / 1000 }
      if (!streets)
        return row
      const { streets: all, withoutAddresses } = named.get(region.code) ?? { streets: 0, withoutAddresses: 0 }
      return { ...row, streets: all, streetsWithoutAddresses: withoutAddresses, ...(all > 0 ? { level: withoutAddresses * 2 > all ? 'street' as const : 'rooftop' as const } : {}) }
    })
    .sort((a, b) => a.ratio - b.ratio || a.code.localeCompare(b.code))
}

/** `regionCoverage` of a build's conflated addresses; null without baselines or without the file. */
export async function measureRegions(buildDir: string, country: string): Promise<RegionCoverage[] | null> {
  const file = conflatedFile(buildDir, country)
  if (!BASELINES[country.toUpperCase()] || !existsSync(file))
    return null
  const counts: Record<string, number> = {}
  const streets: Record<string, RegionStreets> = {}
  for await (const row of duckdbRows<{ region: string, addresses: number | bigint, streets: number | bigint, without: number | bigint }>(`
    SELECT region, CAST(sum(n) AS BIGINT) AS addresses, count(*) AS streets, count(*) FILTER (WHERE n = 0) AS without
    FROM (
      SELECT region, street_id, count(number) AS n FROM read_parquet(${quoteSql(file)})
      WHERE NOT duplicate AND region IS NOT NULL GROUP BY region, street_id
    ) GROUP BY region`)) {
    counts[row.region] = Number(row.addresses)
    streets[row.region] = { streets: Number(row.streets), withoutAddresses: Number(row.without) }
  }
  return regionCoverage(country, counts, streets)
}

/** The regions a `country_coverages.regions` value holds; empty for none. */
export function parseRegions(raw: unknown): RegionCoverage[] {
  const value = dbJson(raw)
  return Array.isArray(value) ? value as RegionCoverage[] : []
}
