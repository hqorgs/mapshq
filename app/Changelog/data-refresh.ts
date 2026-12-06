/**
 * The data-refresh entries of the public changelog (#129).
 *
 * When a release goes live (`release:activated`), its per-country coverage is
 * compared with the release it replaced, and the result is kept as one
 * `ChangelogEntry`. Both sides come from the `CountryCoverage` rows of the two
 * builds, the same counts the coverage pages show (#128), so the changelog and
 * the coverage page cannot disagree about what a refresh did.
 */
import { db } from '@stacksjs/database'
import matrix from '../../database/data/coverage-matrix.json'

/** One country's counts in a refresh. */
export interface DataRefreshCountry {
  country: string
  name: string
  /** `added`: new in this release; `removed`: in the previous release and not this one. */
  change: 'added' | 'removed' | 'changed' | 'unchanged'
  level: string | null
  previousLevel: string | null
  addressPoints: number
  previousAddressPoints: number | null
}

export interface DataRefresh {
  release: string
  previousRelease: string | null
  publishedAt: string
  addressPoints: number
  countries: DataRefreshCountry[]
}

interface CoverageRow { country: string, level: string, address_points: number | string }

const NAMES = new Map(matrix.countries.map(c => [c.code, c.name]))

/** A country's name from the coverage matrix, or its code when it is outside it. */
export function countryName(code: string): string {
  return NAMES.get(code) ?? code
}

async function coverageOfRelease(release: string | null): Promise<CoverageRow[] | null> {
  if (!release)
    return null
  const build = await db.selectFrom('index_builds').select(['id']).where('release', '=', release).executeTakeFirst() as { id: number } | undefined
  if (!build)
    return null
  return await db.selectFrom('country_coverages').select(['country', 'level', 'address_points']).where('index_build_id', '=', build.id).orderBy('country').execute() as CoverageRow[]
}

/** Per country, this release's coverage against the previous one's: every country in either, by name. */
export function compareRefresh(current: readonly CoverageRow[], previous: readonly CoverageRow[] | null): DataRefreshCountry[] {
  const before = new Map((previous ?? []).map(r => [r.country, r]))
  const now = new Map(current.map(r => [r.country, r]))
  // By name, as the coverage pages list countries.
  const codes = [...new Set([...now.keys(), ...before.keys()])].sort((a, b) => countryName(a).localeCompare(countryName(b), 'en') || a.localeCompare(b))
  return codes.map((country) => {
    const row = now.get(country)
    const prior = before.get(country)
    const addressPoints = row ? Number(row.address_points) : 0
    const previousAddressPoints = prior ? Number(prior.address_points) : null
    const change: DataRefreshCountry['change'] = !prior ? 'added' : !row ? 'removed' : (row.level !== prior.level || addressPoints !== previousAddressPoints) ? 'changed' : 'unchanged'
    return {
      country,
      name: countryName(country),
      change,
      level: row?.level ?? null,
      previousLevel: prior?.level ?? null,
      addressPoints,
      previousAddressPoints,
    }
  })
}

/**
 * Record the refresh `release` made, once. Returns null when the release has
 * no recorded build (a release directory loaded by hand has no counts to
 * report) or already has its entry.
 */
export async function recordDataRefresh(event: { release: string, previous: string | null, activatedAt: string }): Promise<DataRefresh | null> {
  const existing = await db.selectFrom('changelog_entries').select(['id']).where('release', '=', event.release).executeTakeFirst()
  if (existing)
    return null
  const current = await coverageOfRelease(event.release)
  if (!current || current.length === 0)
    return null
  const countries = compareRefresh(current, await coverageOfRelease(event.previous))
  const refresh: DataRefresh = {
    release: event.release,
    previousRelease: event.previous,
    publishedAt: event.activatedAt,
    addressPoints: current.reduce((sum, row) => sum + Number(row.address_points), 0),
    countries,
  }
  const now = new Date().toISOString()
  await db.insertInto('changelog_entries').values({
    release: refresh.release,
    previous_release: refresh.previousRelease,
    published_at: refresh.publishedAt,
    address_points: refresh.addressPoints,
    countries: JSON.stringify(refresh.countries),
    created_at: now,
    updated_at: now,
  }).execute()
  return refresh
}

interface EntryRow { release: string, previous_release: string | null, published_at: string, address_points: number | string, countries: unknown }

/** The recorded refreshes, newest first. */
export async function dataRefreshes(limit = 50): Promise<DataRefresh[]> {
  const rows = await db.selectFrom('changelog_entries')
    .select(['release', 'previous_release', 'published_at', 'address_points', 'countries'])
    .orderBy('published_at', 'desc')
    .limit(limit)
    .execute() as EntryRow[]
  return rows.map((row) => {
    let countries: DataRefreshCountry[] = []
    try {
      const parsed = typeof row.countries === 'string' ? JSON.parse(row.countries) as unknown : row.countries
      countries = Array.isArray(parsed) ? parsed as DataRefreshCountry[] : []
    }
    catch {
      // A damaged snapshot shows the entry without its countries rather than breaking the page.
    }
    return {
      release: row.release,
      previousRelease: row.previous_release,
      publishedAt: new Date(row.published_at).toISOString(),
      addressPoints: Number(row.address_points),
      countries,
    }
  })
}
