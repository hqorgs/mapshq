/**
 * Which record wins when sources overlap (#33), and which sources may not
 * be merged with any other (#10, docs/legal/data-licences.md).
 *
 * Starting values, to be tuned against the sampled QA in #43:
 *
 * 1. Placement class: a point placed on the building or its entrance
 *    (`rooftop`, `entrance`) beats one whose placement is not stated
 *    (`unknown`), which beats a parcel centroid, which beats a point on an
 *    address range.
 * 2. Source rank from `DataSource.provider`: a national register first
 *    (Overture's address sources are national and regional registers
 *    republished, so they rank with them), then the US National Address
 *    Database, then OpenAddresses, then the addresses businesses give of
 *    themselves (#396), then TIGER ranges, then OpenStreetMap.
 * 3. Slug, then record id, so the choice never depends on row order.
 */

import { BUSINESS_STREET_SLUGS } from './sources/business-streets'
import { quoteSql } from './Staging'

/** Lower is better. */
export const PROVIDER_RANK: Readonly<Record<string, number>> = {
  // Accepted address corrections (#152) win over every upstream source in conflation.
  corrections: 0,
  national: 1,
  overture: 1,
  nad: 2,
  openaddresses: 3,
  tiger: 5,
  geonames: 6,
  osm: 7,
}

let cachedSlugRank: ReadonlyMap<string, number> | undefined

/**
 * Sources that rank otherwise than their provider: a business's own address is
 * published by Overture as its registers are, but is no register (#396).
 * Resolved lazily to avoid a module-init cycle with `business-streets.ts`.
 */
export function slugRank(slug: string): number | undefined {
  cachedSlugRank ??= new Map(BUSINESS_STREET_SLUGS.map(s => [s, 4]))
  return cachedSlugRank.get(slug)
}

/** Lower is better. */
export const PLACEMENT_RANK: Readonly<Record<string, number>> = {
  rooftop: 0,
  entrance: 0,
  unknown: 1,
  parcel: 2,
  range: 3,
}

/**
 * Providers whose rows form their own cut: deduplicated only among their
 * own rows and never merged, matched or collapsed with another source.
 * The OpenStreetMap gap layer (S31) is the only one.
 */
export const SEPARATE_PROVIDERS: ReadonlySet<string> = new Set(['osm'])

/**
 * A source that is only a copy of another, and the original. Overture's US
 * NAD rows are an earlier NAD compile without its placement or lifecycle, so
 * beside the direct file they would call parcel points `unknown` (served as
 * rooftop) and bring back addresses USDOT has retired. Where the original is
 * staged, conflation leaves the copy out.
 */
export const COPY_OF: Readonly<Record<string, string>> = {
  'overture-us-nad': 'nad-us',
}

/** The copies among the staged sources whose original is staged too. */
export function supersededSources(staged: Iterable<string>): string[] {
  const slugs = new Set(staged)
  return [...slugs].filter(slug => COPY_OF[slug] !== undefined && slugs.has(COPY_OF[slug]!)).sort()
}

export interface SourceInfo {
  slug: string
  provider: string
}

export interface SourceTable {
  /** slug to rank (lower wins). */
  rank: Map<string, number>
  /** slug to cut: `merged` for sources that conflate together, the slug itself for a separate layer. */
  cut: Map<string, string>
}

export function sourceTable(sources: readonly SourceInfo[]): SourceTable {
  const rank = new Map<string, number>()
  const cut = new Map<string, string>()
  for (const s of sources) {
    const provider = PROVIDER_RANK[s.provider]
    if (provider === undefined)
      throw new Error(`No source priority for provider ${s.provider} (${s.slug}); add it to app/Data/SourcePriority.ts`)
    rank.set(s.slug, slugRank(s.slug) ?? provider)
    cut.set(s.slug, SEPARATE_PROVIDERS.has(s.provider) ? s.slug : 'merged')
  }
  return { rank, cut }
}

/** A DuckDB table `(source_slug, source_rank, cut)` for the given sources. */
export function sourceTableSql(table: SourceTable): string {
  if (table.rank.size === 0)
    return 'SELECT CAST(NULL AS VARCHAR) AS source_slug, CAST(NULL AS INTEGER) AS source_rank, CAST(NULL AS VARCHAR) AS cut WHERE false'
  return `SELECT * FROM (VALUES ${[...table.rank].map(([slug, rank]) => `(${quoteSql(slug)}, ${rank}, ${quoteSql(table.cut.get(slug)!)})`).join(', ')}) t(source_slug, source_rank, cut)`
}

/** A DuckDB expression ranking a placement column. */
export function placementRankSql(column = 'placement'): string {
  return `CASE ${column} ${Object.entries(PLACEMENT_RANK).map(([p, r]) => `WHEN '${p}' THEN ${r}`).join(' ')} ELSE 9 END`
}
