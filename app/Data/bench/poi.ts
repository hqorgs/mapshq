/**
 * The point-of-interest benchmark (#145): how many Overture places the launch
 * countries have, what each costs in Typesense memory, and how many fit.
 *
 * - Counts come from one aggregate over the places theme (`poiCountSql`),
 *   grouped finely enough to recompute `poiImportance` for every group.
 * - Memory per document is measured as B1 measured streets (#5): real
 *   documents from `toPoiDocument`, stored as `TypesenseStreetIndex` stores
 *   them, imported into a local Typesense in quarters, with the slope fitted
 *   over the readings after the first.
 * - The budget is the page cache Tier 2 does not need on the production box
 *   (ADR 0001, config/cloud.ts): points of interest may take it only if
 *   Typesense's limit grows by the same amount.
 */

import type { BBox } from '../CountryBounds'
import { COUNTRY_BOUNDS } from '../CountryBounds'
import { boxesFilter, poiImportance, poiRowsSql } from '../Pois'
import { quoteSql } from '../Staging'

/** One group of `poiCountSql`. */
export interface PoiCountRow {
  /** The place's address country, `??` when it has none. */
  country: string
  /** `basic_category`, empty when none. */
  category: string
  /** The first element of `taxonomy.hierarchy`, empty when none. */
  top: string
  /** Confidence rounded down to a tenth. */
  conf: number
  branded: boolean
  /** `operating_status`, empty when none. */
  status: string
  nsources: number
  n: number
  name_bytes: number | null
}

/** The rough North America and Europe boxes the count reads (the launch countries and their overseas parts). */
export const COUNT_BOXES: readonly BBox[] = [
  [-180, 5, -50, 84],
  [-32, 27, 45, 84],
  [144, 13, 180, 54],
  [-172, -15, -168, -10],
]

/** The aggregate behind the counts, written to `out` as Parquet. */
export function poiCountSql(input: string, out: string): string {
  const boxes = COUNT_BOXES.map(([w, s, e, n]) => `(bbox.xmin BETWEEN ${w} AND ${e} AND bbox.ymin BETWEEN ${s} AND ${n})`).join('\n     OR ')
  return `COPY (
  SELECT coalesce(addresses[1].country, '??') AS country,
         coalesce(basic_category, '') AS category,
         coalesce(taxonomy.hierarchy[1], '') AS top,
         floor(confidence * 10) / 10 AS conf,
         brand.names."primary" IS NOT NULL OR brand.wikidata IS NOT NULL AS branded,
         coalesce(operating_status, '') AS status,
         len(sources) AS nsources,
         count(*) AS n,
         sum(length(names."primary")) AS name_bytes
  FROM read_parquet('${input.replace(/'/g, '\'\'')}', hive_partitioning=0)
  WHERE ${boxes}
  GROUP BY ALL
) TO '${out.replace(/'/g, '\'\'')}' (FORMAT parquet);`
}

/** Whether a group is what the build keeps at `minConfidence` (app/Data/Pois.ts `poiRowsSql`), apart from the name test. */
export function kept(row: PoiCountRow, minConfidence: number): boolean {
  return (row.status === '' || row.status === 'open') && row.category !== '' && row.conf >= minConfidence
}

/** Documents per importance for the kept groups of `countries`. Confidence is each group's lower bound, so importance is never overstated. */
export function importanceHistogram(rows: readonly PoiCountRow[], countries: ReadonlySet<string>, minConfidence: number): Map<number, number> {
  const histogram = new Map<number, number>()
  for (const row of rows) {
    if (!countries.has(row.country) || !kept(row, minConfidence))
      continue
    const importance = poiImportance({ top: row.top, category: row.category, confidence: row.conf, branded: row.branded, sources: row.nsources })
    histogram.set(importance, (histogram.get(importance) ?? 0) + Number(row.n))
  }
  return histogram
}

/** Documents at or above each importance, highest first. */
export function documentsAtOrAbove(histogram: ReadonlyMap<number, number>, importance: number): number {
  let n = 0
  for (const [value, count] of histogram) {
    if (value >= importance)
      n += count
  }
  return n
}

export interface PoiSample {
  id: string
  label: string
  country: string
  /** Narrows the read to part of the country; the whole country when absent. */
  bounds?: readonly BBox[]
  /** At most this many documents, the first the read yields: enough for the slope, small enough for a laptop. */
  limit: number
}

/**
 * Measured samples: large enough that the allocator's first block does not
 * dominate (B1's lesson), one in a dense European country and one in North
 * America, where names, addresses and categories differ.
 */
export const POI_SAMPLES: readonly PoiSample[] = [
  { id: 'fr', label: 'France', country: 'FR', limit: 1_000_000 },
  { id: 'us-ca', label: 'California', country: 'US', bounds: [[-124.5, 32.5, -114.1, 42.0]], limit: 1_000_000 },
]

/**
 * The memory points of interest may use on the production box (ADR 0001,
 * config/cloud.ts): the page cache left once Tier 2 is fully cached.
 * About 3.8 GB of page cache against 2.83 GB of Tier 2 with the gap
 * countries; the rest is all Tier 1 may grow by without evicting Tier 2.
 */
export const PAGE_CACHE_BYTES = 3.8e9
export const TIER2_BYTES = 2.83e9
export const POI_BUDGET_BYTES = PAGE_CACHE_BYTES - TIER2_BYTES

/** The cut-offs the report tabulates. */
export const CONFIDENCE_CUTOFFS = [0, 0.5, 0.6, 0.7, 0.8, 0.9] as const

/** A golden row of tests/golden/poi.jsonl, as far as the fixture needs it. */
export interface PoiGoldenTarget { country: string, expectText?: string }

/**
 * The places behind the points-of-interest golden rows: every place in the
 * row's country whose primary name contains the row's `expectText`, so the
 * fixture holds the landmark and every same-name competitor (the Tivoli
 * cafés of Denmark, the Arena bars of Croatia). Read at any confidence; the
 * test applies the build's own cut-off.
 */
export function poiGoldenFixtureSql(input: string, targets: readonly PoiGoldenTarget[]): string {
  const terms = targets.filter(t => t.expectText && COUNTRY_BOUNDS[t.country])
  if (!terms.length)
    throw new Error('no golden rows with expectText in a known country')
  const countries = [...new Set(terms.map(t => t.country))]
  const names = terms.map(t => `(${boxesFilter(COUNTRY_BOUNDS[t.country]!)} AND names."primary" ILIKE ${quoteSql(`%${t.expectText!.replace(/[%_\\]/g, '\\$&')}%`)} ESCAPE '\\')`)
  return `${poiRowsSql(input, countries, 0)}\n  AND (${names.join('\n    OR ')})\nORDER BY id`
}
