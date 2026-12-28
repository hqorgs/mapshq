/**
 * The coverage QA report of a release (#43): `coverage.json`, written into
 * the release directory and listed in its manifest. Per country: the counts,
 * the level, the round trip (app/Coverage/roundTrip.ts) and the trend over
 * earlier builds. Checked against `docs/api/coverage-qa.schema.json` before it
 * is written, so a malformed report never ships.
 *
 * The figures are also kept on each country's `CountryCoverage` row
 * (`round_trip`), which is where the trend of later builds and the public
 * coverage page (#128) read them.
 */

import type { CoverageLevel } from '../Models/CountryCoverage'
import type { CountryCounts } from '../Data/Manifest'
import type { RegionCoverage } from './regions'
import type { CountryRoundTrip, RoundTripSearch, RoundTripThresholds } from './roundTrip'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { db } from '@stacksjs/database'
import schema from '../../docs/api/coverage-qa.schema.json'
import CountryCoverage from '../Models/CountryCoverage'
import { validateSchema } from '../Support/jsonSchema'
import { coverageLevel } from './level'
import { parseRegions } from './regions'
import { roundTripCountry, roundTripProblem, sampleRoundTrips } from './roundTrip'
import { dbJson } from '../Support/dbValues'

export const COVERAGE_QA_FILE = 'coverage.json'
export const COVERAGE_QA_VERSION = 1
export const COVERAGE_QA_SCHEMA_PATH = '/api/coverage-qa.schema.json'

export interface TrendPoint { release: string, top1: number, top5: number, addressPoints: number }

export interface CoverageQaCountry {
  code: string
  name: string
  level: CoverageLevel
  counts: { addressPoints: number, streets: number, places: number, postcodes: number }
  roundTrip: CountryRoundTrip
  trend: TrendPoint[]
  /** Addresses against homes per region, for a country measured by region. */
  regions?: RegionCoverage[]
}

export interface CoverageQaReport {
  $schema: string
  version: number
  release: string
  at: string
  sample: { count: number, seed: number }
  countries: CoverageQaCountry[]
  /** One sentence per country below its threshold or whose level the round trip does not bear out. */
  flagged: string[]
}

export interface RoundTripSettings {
  /** Records per country. */
  sample: number
  seed: number
  thresholds: RoundTripThresholds
  /** A flagged country fails the release gate instead of warning. */
  failGate: boolean
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
function countryName(code: string): string {
  try {
    return regionNames.of(code) ?? code
  }
  catch {
    return code
  }
}

export interface CoverageQaInput {
  dir: string
  release: string
  /** Counts per country from the release's manifest. */
  countries: Readonly<Record<string, CountryCounts>>
  search: RoundTripSearch
  settings: Omit<RoundTripSettings, 'failGate'>
  /** Earlier builds' figures per country, newest first (`coverageHistory`). */
  history?: Readonly<Record<string, TrendPoint[]>>
  /** The build's region figures per country (`buildRegions`). */
  regions?: Readonly<Record<string, RegionCoverage[]>>
  /** Queries asked at once; 1 by default. The report is the same for any number. */
  concurrency?: number
  now?: Date
}

/** Samples, queries and scores every country of the release. */
export async function runCoverageQa(input: CoverageQaInput): Promise<CoverageQaReport> {
  const codes = Object.keys(input.countries).map(c => c.toUpperCase()).sort()
  const levels: Record<string, CoverageLevel> = {}
  for (const code of codes) levels[code] = coverageLevel(code, input.countries[code]!)
  const samples = await sampleRoundTrips(input.dir, { levels, count: input.settings.sample, seed: input.settings.seed })
  const countries: CoverageQaCountry[] = []
  const flagged: string[] = []
  for (const code of codes) {
    const counts = input.countries[code]!
    const roundTrip = await roundTripCountry(code, levels[code]!, samples.get(code) ?? [], input.search, input.settings.thresholds, input.concurrency)
    const name = countryName(code)
    const problem = roundTripProblem(roundTrip, name)
    if (problem) flagged.push(problem)
    countries.push({
      code,
      name,
      level: levels[code]!,
      counts: { addressPoints: counts.addressPoints, streets: counts.streets, places: counts.places, postcodes: counts.postcodes },
      roundTrip,
      trend: input.history?.[code] ?? [],
      ...(input.regions?.[code]?.length ? { regions: input.regions[code] } : {}),
    })
  }
  return {
    $schema: COVERAGE_QA_SCHEMA_PATH,
    version: COVERAGE_QA_VERSION,
    release: input.release,
    at: (input.now ?? new Date()).toISOString(),
    sample: { count: input.settings.sample, seed: input.settings.seed },
    countries,
    flagged,
  }
}

/** Every way `report` departs from its schema. */
export function coverageQaProblems(report: unknown): string[] {
  return validateSchema(schema as never, report)
}

/** Writes `coverage.json` into the release directory, refusing a report that does not match its schema. */
export function writeCoverageQa(dir: string, report: CoverageQaReport): string {
  const problems = coverageQaProblems(report)
  if (problems.length)
    throw new Error(`coverage.json does not match its schema: ${problems.slice(0, 5).join('; ')}`)
  writeFileSync(join(dir, COVERAGE_QA_FILE), `${JSON.stringify(report, null, 2)}\n`)
  return COVERAGE_QA_FILE
}

/** The round trips of the builds before `buildId`, per country, newest first. */
export async function coverageHistory(buildId: number, countries: readonly string[], limit = 5): Promise<Record<string, TrendPoint[]>> {
  if (!countries.length) return {}
  const rows = await db.selectFrom('country_coverages')
    .innerJoin('index_builds', 'index_builds.id', '=', 'country_coverages.index_build_id')
    .select(['country_coverages.country as country', 'country_coverages.round_trip as roundTrip', 'country_coverages.address_points as addressPoints', 'index_builds.release as release', 'index_builds.id as build'])
    .where('country_coverages.country', 'in', [...countries])
    .where('country_coverages.index_build_id', '<', buildId)
    .where('country_coverages.round_trip', 'is not', null)
    .orderBy('index_builds.id', 'desc')
    .execute() as Array<{ country: string, roundTrip: unknown, addressPoints: number | string, release: string }>
  const out: Record<string, TrendPoint[]> = {}
  for (const row of rows) {
    const list = out[row.country] ??= []
    if (list.length >= limit) continue
    const rt = (dbJson(row.roundTrip) ?? {}) as Partial<CountryRoundTrip>
    const full = rt.variants?.full
    if (full)
      list.push({ release: row.release, top1: full.top1, top5: full.top5, addressPoints: Number(row.addressPoints) })
  }
  return out
}

/** The region figures the build's own rows hold, per country that has them. */
export async function buildRegions(buildId: number): Promise<Record<string, RegionCoverage[]>> {
  const rows = await db.selectFrom('country_coverages').select(['country', 'regions']).where('index_build_id', '=', buildId).where('regions', 'is not', null).execute() as Array<{ country: string, regions: unknown }>
  return Object.fromEntries(rows.map(row => [row.country, parseRegions(row.regions)]))
}

/** Keeps each country's round trip on its coverage row for the build. */
export async function recordRoundTrips(buildId: number, report: CoverageQaReport): Promise<void> {
  for (const country of report.countries) {
    const row = CountryCoverage.where('index_build_id', buildId).where('country', country.code).first()
    if (row) await row.update({ roundTrip: JSON.stringify(country.roundTrip) })
  }
}
