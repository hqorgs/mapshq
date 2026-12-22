/**
 * The coverage round trip (#43) for an assembled release, on its own: the
 * release gate runs the same check on every build, and this reruns it
 * (`buddy maps:coverage`, CoverageReportJob) for some countries or a
 * different sample size. Each country's figures go on its `CountryCoverage`
 * row. When every country was checked and the release has not been uploaded
 * yet, `coverage.json` is rewritten and the manifest updated to match.
 */

import type { CoverageQaReport } from './qa'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { withReleaseSearch } from '../Data/Gate'
import { MANIFEST_FILE, readManifest, withFiles, writeManifest } from '../Data/Manifest'
import { buildCounts } from '../Data/Publish'
import IndexBuild from '../Models/IndexBuild'
import { createStreetIndex } from '../Search/engine'
import { releaseDir } from '../Search/release'
import { buildRegions, coverageHistory, recordRoundTrips, runCoverageQa, writeCoverageQa } from './qa'

export interface CoverageRerun {
  indexBuildId: number
  /** Only these countries; every country of the release when absent. */
  countries?: string[]
  /** The release directory; the build's release under the artifacts path by default. */
  dir?: string
  /** Records per country; `config.mapshq.coverage.roundTrip.sample` by default. */
  sample?: number
}

export interface CoverageRerunResult {
  report: CoverageQaReport
  /** Where `coverage.json` was rewritten, or null when the run was partial or the release is sealed. */
  file: string | null
}

/** A release whose files can no longer change: it has been handed to the bucket. */
const SEALED = ['uploaded', 'published', 'rolled_back']

export async function rerunCoverage(payload: CoverageRerun): Promise<CoverageRerunResult> {
  const build = IndexBuild.find(payload.indexBuildId)
  if (!build)
    throw new Error(`IndexBuild ${payload.indexBuildId} not found`)
  const release = String(build.release)
  const dir = payload.dir ?? releaseDir(release)
  const hasManifest = existsSync(join(dir, MANIFEST_FILE))
  const all = hasManifest ? readManifest(dir).countries : buildCounts(build.id as number)
  const wanted = payload.countries?.length ? payload.countries.map(c => c.toUpperCase()) : Object.keys(all)
  const missing = wanted.filter(c => !all[c])
  if (missing.length)
    throw new Error(`release ${release} has no counts for ${missing.join(', ')}`)
  const countries = Object.fromEntries(wanted.map(c => [c, all[c]!]))
  const settings = { ...config.mapshq.coverage.roundTrip, ...(payload.sample ? { sample: payload.sample } : {}) }

  const history = await coverageHistory(build.id as number, wanted)
  const regions = await buildRegions(build.id as number)
  const report = await withReleaseSearch(createStreetIndex(config.mapshq.engine), `coverage-${release}`, dir, search => runCoverageQa({
    dir,
    release,
    countries,
    search: (q, country) => search(q, { countries: [country] }),
    settings,
    history,
    regions,
  }))
  await recordRoundTrips(build.id as number, report)

  const complete = wanted.length === Object.keys(all).length
  let file: string | null = null
  if (complete && hasManifest && !SEALED.includes(String(build.status))) {
    file = writeCoverageQa(dir, report)
    writeManifest(dir, await withFiles(dir, readManifest(dir), [file]))
  }
  for (const line of report.flagged) log.warn(`coverage ${release}: ${line}`)
  log.info(`coverage ${release}: ${report.countries.length} countries, ${report.flagged.length} flagged`)
  return { report, file }
}
