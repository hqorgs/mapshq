/**
 * A release built on another machine, recorded on this host when it goes live.
 *
 * A build records itself as it runs: its `IndexBuild` row and one
 * `CountryCoverage` row per country, written by its jobs into the database
 * of the machine that builds it. A release built on the builder machine
 * (#38) wrote those rows into the builder's own database, which goes with
 * the machine; at most a build row on this host follows the run
 * (`startRemoteBuild`, `mirrorRun`), and none for a run started by hand.
 * Everything that reads coverage on this host (the changelog of data
 * refreshes, the coverage pages, data health) would find nothing.
 *
 * The release carries what those rows hold: `manifest.json` has each
 * country's counts and the release's sources, `coverage.json` each
 * country's level and round trip, `gate.json` the gate's report. Publishing
 * records them here before the switch, so the listeners of
 * `release:activated` read a release whose build is on record. A build that
 * already has coverage rows (one built on this host) is left as it is.
 */

import type { CoverageQaReport } from '../Coverage/qa'
import type { ReleaseManifest } from './Manifest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { coverageLevel } from '../Coverage/level'
import { COVERAGE_QA_FILE } from '../Coverage/qa'
import CountryCoverage from '../Models/CountryCoverage'
import IndexBuild from '../Models/IndexBuild'

export interface RecordedRelease {
  buildId: number
  /** Whether this host had no build row for the release until now. */
  createdBuild: boolean
  /** Coverage rows written; 0 when the build already had its own. */
  countries: number
}

/** The database's timestamp form of an ISO time. */
function timestamp(iso: string): string {
  return new Date(iso).toISOString().replace('T', ' ').slice(0, 19)
}

function readJson<T>(path: string): T | null {
  if (!existsSync(path))
    return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  }
  catch {
    return null
  }
}

/** Each country's sources among the release's: the approved `DataSource` rows of that country. */
async function sourcesByCountry(manifest: ReleaseManifest): Promise<Map<string, string[]>> {
  const slugs = manifest.sources.map(s => s.slug)
  const out = new Map<string, string[]>()
  if (!slugs.length)
    return out
  const rows = await db.selectFrom('data_sources').select(['slug', 'country']).where('slug', 'in', slugs).execute() as Array<{ slug: string, country: string }>
  for (const row of rows) {
    const country = String(row.country).toUpperCase()
    out.set(country, [...(out.get(country) ?? []), String(row.slug)].sort())
  }
  return out
}

/**
 * Make sure `release` has its build row and coverage rows on this host,
 * from the release directory `dir` and its manifest.
 */
export async function recordReleaseBuild(release: string, dir: string, manifest: ReleaseManifest): Promise<RecordedRelease> {
  const gate = readJson<unknown>(join(dir, 'gate.json'))
  let build = await IndexBuild.where('release', release).first()
  const createdBuild = !build
  if (!build) {
    const at = timestamp(manifest.builtAt)
    build = await IndexBuild.create({ release, status: 'uploaded', trigger: 'manual', startedAt: at, finishedAt: at, ...(gate ? { gate: JSON.stringify(gate) } : {}) })
  }
  else if (gate && !build.gate) {
    await build.update({ gate: JSON.stringify(gate) })
  }
  const buildId = Number(build.id)

  const existing = await db.selectFrom('country_coverages').select(['country']).where('index_build_id', '=', buildId).execute() as Array<{ country: string }>
  if (existing.length) {
    log.info(`[publish] build ${release} already has coverage for ${existing.length} countries on this host`)
    return { buildId, createdBuild, countries: 0 }
  }

  const qa = readJson<CoverageQaReport>(join(dir, COVERAGE_QA_FILE))
  const qaByCountry = new Map((qa?.release === release ? qa.countries : []).map(c => [c.code.toUpperCase(), c]))
  const sources = await sourcesByCountry(manifest)
  const countries = Object.keys(manifest.countries).sort()
  for (const country of countries) {
    const counts = manifest.countries[country]!
    const checked = qaByCountry.get(country)
    await CountryCoverage.create({
      index_build_id: buildId,
      country,
      addressPoints: counts.addressPoints,
      interpolated: counts.interpolated,
      streets: counts.streets,
      places: counts.places,
      postcodes: counts.postcodes,
      // The level the build reported; from the counts, as the build sets it, when the report has none.
      level: checked?.level ?? coverageLevel(country, counts),
      sources: JSON.stringify(sources.get(country) ?? []),
      ...(checked?.regions?.length ? { regions: JSON.stringify(checked.regions) } : {}),
      ...(checked?.roundTrip ? { roundTrip: JSON.stringify(checked.roundTrip) } : {}),
    })
  }
  log.info(`[publish] recorded build ${release} on this host${createdBuild ? ' (built elsewhere)' : ''}: coverage for ${countries.length} countries`)
  return { buildId, createdBuild, countries: countries.length }
}
