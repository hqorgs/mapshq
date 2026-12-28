/**
 * The public coverage report (#128): per country, how good the live data is,
 * where it comes from and under which licence. One report feeds the coverage
 * pages and `GET /api/coverage.json`, so the two cannot disagree.
 *
 * It is generated, never edited:
 * - the counts and the level come from the `CountryCoverage` rows of the build
 *   whose release is live (the release pointer, app/Search/runtime.ts);
 * - the sources, licences and credit lines from `DataSource`, as
 *   `GET /v1/attribution` shows them (#44);
 * - the expected level, the known gaps and the blocked sources from the
 *   country matrix the data-sources ADR decided (database/data/coverage-matrix.json, #11).
 *
 * Honesty is the point. A launch country the live release has no rows for is
 * `not_covered`, and so is one whose only sources the licence review blocked:
 * the page says so instead of hiding the distinction. The report is cached per
 * release, so a release swap shows on the next request without a deploy, and
 * for at most `CACHE_MS` after a credit line is edited.
 */

import type { CountryShapes, ShapeGeometry } from '../Data/CountryShapes'
import type { RegionCoverage } from './regions'
import type { CountryRoundTrip } from './roundTrip'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import matrix from '../../database/data/coverage-matrix.json'
import type { CoverageCountry, CoverageMatrix, CoverageRegion, CoverageSource } from '../../database/data/coverage-matrix.schema'
import { COVERAGE_LEVELS } from '../Models/CountryCoverage'
import { parseRegions } from './regions'
import type { SourceCredit, SourceDates } from '../Search/attribution'
import { creditLine, fillCredit } from '../Search/attribution'
import { NATURAL_EARTH_CREDIT, readCountryShapes } from '../Data/CountryShapes'
import { dbJson, dbTime } from '../Support/dbValues'
import { readPointer } from '../Search/release'
import { boundaryLookup } from '../Search/Lookup/BoundaryLookup'
import { activeRelease, sourceCredits } from '../Search/runtime'

export const COVERAGE_REPORT_VERSION = 1
export const COVERAGE_SCHEMA_PATH = '/api/coverage.schema.json'
/** What a country's data reaches (app/Coverage/level.ts), or nothing yet. */
export const REPORT_LEVELS = [...COVERAGE_LEVELS, 'not_covered'] as const
export type ReportLevel = typeof REPORT_LEVELS[number]
const CACHE_MS = 60_000

const MATRIX = matrix as unknown as CoverageMatrix

export interface ReportSource {
  slug: string
  name: string
  /** What the source gives: address points, streets, places or postcodes. */
  tier: string
  license: string | null
  licenseUrl: string | null
  credit: string
}

export interface CountryReport {
  code: string
  name: string
  /** `north-america`, `europe-overture`, `europe-gap` or `asia-pacific` (the matrix's groups); `other` for a country outside it. */
  group: string
  level: ReportLevel
  /** The level the data-sources ADR expects once every planned source is in. */
  expectedLevel: string | null
  addressPoints: number
  streets: number
  places: number
  postcodes: number
  /** The sources the live release used for this country. */
  sources: ReportSource[]
  /** Plain statements of what is missing, from the matrix; a blocked source or an empty release adds its own. */
  knownGaps: string[]
  /** The administrative levels the live release's boundary index has for the country (#155), largest first; empty without one. */
  adminLevels: string[]
  /** Regions the matrix records separately (German Länder): what the live release reaches there, and the level planned. */
  regions: Array<{ code: string, name: string, level: string, expectedLevel: string, note: string | null }>
  /** The live release's addresses against homes per US state or German Land, lowest first; empty for other countries (#23, #25). */
  regionCoverage: RegionCoverage[]
  /**
   * The coverage round trip of the live release (#43): how many sampled
   * records suggest found first and in the top five, and whether the
   * confidences it returned bear the level out. Null before a build has run it.
   */
  roundTrip: RoundTripSummary | null
  /** When the build that produced these counts finished. */
  updatedAt: string | null
}

export interface RoundTripSummary {
  sampled: number
  top1: number
  top5: number
  levelVerified: boolean
}

export interface CoverageReport {
  $schema: string
  version: number
  /** The live release id, or null when no release is live. */
  release: string | null
  /** When the live release's build finished. */
  refreshedAt: string | null
  /** The one-line credit for every source in the release, exactly as `GET /v1/attribution?format=text` gives it. */
  attribution: string
  countries: CountryReport[]
  /** Where to report a coverage problem. */
  reportProblem: { url: string }
}

interface CoverageRow {
  country: string
  address_points: number | string
  streets: number | string
  places: number | string
  postcodes: number | string
  level: string
  /** JSON text on SQLite; already decoded on Postgres, where the column is `jsonb`. */
  sources: unknown
  round_trip: unknown
  regions: unknown
}

interface BuildRow {
  id: number
  /** Text on SQLite, a `Date` on Postgres. */
  finished_at: unknown
}

let cached: { key: string, at: number, value: Promise<CoverageReport> } | undefined

/** The report for the live release; rebuilt when the release changes and after `CACHE_MS`. */
export function coverageReport(now = Date.now()): Promise<CoverageReport> {
  const key = activeRelease()?.id ?? ''
  if (!cached || cached.key !== key || now - cached.at >= CACHE_MS) {
    const value = buildCoverageReport()
    const entry = { key, at: now, value }
    cached = entry
    value.catch(() => {
      if (cached === entry)
        cached = undefined
    })
  }
  return cached.value
}

/** Forget the cached report and outlines (tests, and the release swap if it wants to be eager). */
export function clearCoverageReport(): void {
  cached = undefined
  shapes = undefined
}

/** One country's entry, or null when the code is neither a launch country nor in the release. */
export async function countryReport(code: string): Promise<CountryReport | null> {
  const wanted = code.trim().toUpperCase()
  return (await coverageReport()).countries.find(c => c.code === wanted) ?? null
}

const displayNames = new Intl.DisplayNames(['en'], { type: 'region' })

function countryName(code: string): string {
  try {
    return displayNames.of(code) ?? code
  }
  catch {
    return code
  }
}

/** The source slugs a coverage row names. */
export function parseSlugs(raw: unknown): string[] {
  const value = dbJson(raw)
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function presentSource(slug: string, credit: SourceCredit | undefined, matrixSource: CoverageSource | undefined, dates: ReadonlyMap<string, SourceDates> | undefined): ReportSource {
  const name = credit?.name ?? matrixSource?.name ?? slug
  return {
    slug,
    name,
    tier: matrixSource?.tier ?? (slug.startsWith('geonames-') ? 'place' : 'address'),
    license: credit?.licenseSpdx ?? credit?.licenseName ?? matrixSource?.licenseSpdx ?? matrixSource?.licenseName ?? null,
    licenseUrl: credit?.licenseUrl ?? matrixSource?.licenseUrl ?? null,
    credit: fillCredit(credit?.attributionText || matrixSource?.attributionText || name, dates?.get(slug)),
  }
}

async function liveBuild(release: string): Promise<BuildRow | null> {
  const row = await db.selectFrom('index_builds').select(['id', 'finished_at']).where('release', '=', release).executeTakeFirst() as BuildRow | undefined
  return row ?? null
}

async function coverageRows(buildId: number): Promise<CoverageRow[]> {
  return await db.selectFrom('country_coverages')
    .select(['country', 'address_points', 'streets', 'places', 'postcodes', 'level', 'sources', 'round_trip', 'regions'])
    .where('index_build_id', '=', buildId)
    .execute() as CoverageRow[]
}

/** The public part of a stored round trip; null when there is none or the level is not covered. */
export function roundTripSummary(raw: unknown): RoundTripSummary | null {
  const rt = dbJson(raw) as Partial<CountryRoundTrip> | null | undefined
  if (!rt || typeof rt !== 'object') return null
  const full = rt.variants?.full
  if (!full || typeof rt.sampled !== 'number') return null
  return { sampled: rt.sampled, top1: full.top1, top5: full.top5, levelVerified: rt.levelVerified === true }
}

/** The address and street sources the matrix plans for a country. */
function plannedSources(plan: CoverageCountry | undefined): string[] {
  return plan ? [...new Set([...plan.address.sources, ...plan.street.sources])] : []
}

const isIngested = (source: CoverageSource | undefined): boolean => source?.status === 'approved' || source?.status === 'conditional'

/** A region reaches its planned level once the live release has one of its sources; until then it has its places. */
function regionLevel(region: CoverageRegion, country: ReportLevel, live: readonly string[]): string {
  if (country === 'not_covered')
    return country
  return [...region.address.sources, ...region.street?.sources ?? []].some(slug => live.includes(slug)) ? region.expectedLevel : 'place'
}

async function buildCoverageReport(): Promise<CoverageReport> {
  const release = activeRelease()
  const credits = await sourceCredits()
  const build = release ? await liveBuild(release.id) : null
  const rows = build ? await coverageRows(build.id) : []
  const byCountry = new Map(rows.map(row => [row.country.toUpperCase(), row]))
  const matrixSources = new Map(MATRIX.sources.map(s => [s.slug, s]))
  const updatedAt = dbTime(build?.finished_at)
  const boundaries = boundaryLookup()

  const codes = [...new Set([...MATRIX.countries.map(c => c.code), ...byCountry.keys()])]
  const planned = new Map<string, CoverageCountry>(MATRIX.countries.map(c => [c.code, c]))

  const countries = codes.map((code): CountryReport => {
    const plan = planned.get(code)
    const row = byCountry.get(code)
    const named = row ? parseSlugs(row.sources) : []
    // Only sources the licence review let through count: a blocked one is never
    // shown as coverage, even if a row names it.
    const usable = named.filter(slug => credits.has(slug))
    const level: ReportLevel = row && usable.length > 0 && (COVERAGE_LEVELS as readonly string[]).includes(row.level)
      ? row.level as ReportLevel
      : 'not_covered'

    // The matrix describes the next build: what it says of a source holds once the live release has it.
    const knownGaps = [
      ...(plan?.knownGaps ?? []),
      ...(plan?.sourceGaps ?? []).filter(gap => gap.sources.every(slug => usable.includes(slug))).map(gap => gap.text),
    ]
    const blocked = named.filter(slug => !credits.has(slug))
    if (blocked.length)
      knownGaps.push(`Left out because the licence review did not approve them: ${blocked.map(s => matrixSources.get(s)?.name ?? s).join(', ')}.`)
    // The matrix is what the next build reads. A source added since the live
    // release is not in it, and the page must not claim it is.
    const waiting = level === 'not_covered' ? [] : plannedSources(plan).filter(slug => !named.includes(slug) && isIngested(matrixSources.get(slug)))
    if (waiting.length)
      knownGaps.push(`Not in the live release yet: ${waiting.map(s => matrixSources.get(s)!.name).join('; ')}.`)
    if (!row && release)
      knownGaps.push('The live release has no data for this country yet.')

    return {
      code,
      name: plan?.name ?? countryName(code),
      group: plan?.group ?? 'other',
      level,
      expectedLevel: plan?.expectedLevel ?? null,
      addressPoints: level === 'not_covered' ? 0 : Number(row?.address_points ?? 0),
      streets: level === 'not_covered' ? 0 : Number(row?.streets ?? 0),
      places: level === 'not_covered' ? 0 : Number(row?.places ?? 0),
      postcodes: level === 'not_covered' ? 0 : Number(row?.postcodes ?? 0),
      sources: usable.map(slug => presentSource(slug, credits.get(slug), matrixSources.get(slug), release?.dates)),
      knownGaps,
      adminLevels: boundaries?.levelsFor(code) ?? [],
      regions: (plan?.regions ?? []).map(r => ({ code: r.code, name: r.name, level: regionLevel(r, level, usable), expectedLevel: r.expectedLevel, note: r.note ?? null })),
      regionCoverage: level === 'not_covered' ? [] : parseRegions(row?.regions),
      roundTrip: level === 'not_covered' ? null : roundTripSummary(row?.round_trip),
      updatedAt: row ? updatedAt : null,
    }
  }).sort((a, b) => a.name.localeCompare(b.name, 'en'))

  return {
    $schema: COVERAGE_SCHEMA_PATH,
    version: COVERAGE_REPORT_VERSION,
    release: release?.id ?? null,
    refreshedAt: updatedAt,
    // The same line as `GET /v1/attribution?format=text`: every source the release was built from.
    attribution: creditLine(release?.sources ?? [], credits, release?.dates),
    countries,
    reportProblem: { url: config.mapshq.coverage.reportUrl },
  }
}

export interface CoverageMapFeature {
  type: 'Feature'
  properties: {
    code: string
    name: string
    level: ReportLevel
    addressPoints: number
    streets: number
    places: number
    postcodes: number
    expectedLevel: string | null
  }
  geometry: ShapeGeometry
}

/** The coverage map's data: one outline per reported country, with its level. */
export interface CoverageMap {
  type: 'FeatureCollection'
  release: string | null
  /** Where the outlines come from. */
  source: string
  /** The credit the outlines' source asks for. */
  credit: string
  features: CoverageMapFeature[]
}

let shapes: { key: string, value: CountryShapes | null } | undefined

/** The live release's country outlines (`countries.geojson`), read once per release. */
function releaseShapes(): CountryShapes | null {
  const pointer = readPointer()
  // `activatedAt` too: a release rebuilt under the same id (`maps:sample --load`) is a new pointer.
  const key = pointer ? `${pointer.release}|${pointer.dir}|${pointer.activatedAt}` : ''
  if (!shapes || shapes.key !== key) {
    let value: CountryShapes | null = null
    try {
      value = pointer ? readCountryShapes(pointer.dir) : null
    }
    catch (error) {
      log.error(`[coverage] could not read the country outlines of release ${pointer?.release}`, error)
    }
    shapes = { key, value }
  }
  return shapes.value
}

/**
 * Whether the live release has country outlines, so the coverage page draws
 * its map only when there is one to draw rather than asking for data that
 * would answer 404.
 */
export function hasCoverageOutlines(): boolean {
  return releaseShapes() !== null
}

/** The map for the live release, or null when the release has no outlines. */
export async function coverageMap(): Promise<CoverageMap | null> {
  const outlines = releaseShapes()
  if (!outlines)
    return null
  const report = await coverageReport()
  const byCode = new Map(report.countries.map(c => [c.code, c]))
  const features: CoverageMapFeature[] = []
  for (const feature of outlines.features) {
    const country = byCode.get(feature.properties.code)
    if (country) {
      features.push({
        type: 'Feature',
        properties: {
          code: country.code,
          name: country.name,
          level: country.level,
          addressPoints: country.addressPoints,
          streets: country.streets,
          places: country.places,
          postcodes: country.postcodes,
          expectedLevel: country.expectedLevel,
        },
        geometry: feature.geometry,
      })
    }
  }
  return { type: 'FeatureCollection', release: report.release, source: outlines.source, credit: NATURAL_EARTH_CREDIT, features }
}
