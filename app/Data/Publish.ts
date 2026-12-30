/**
 * From an assembled release to `latest.json` (#39, #40): write the manifest,
 * run the release gate with the coverage round trip (#43), add their reports
 * to the release, upload, and move the pointer, recording each step on the
 * `IndexBuild` and each country's round trip on its `CountryCoverage` row.
 *
 *   gating ──gate fails, no override──▶ failed
 *      │
 *      └─passes (or override with a reason)─▶ upload ─▶ uploaded, latest.json moves, old releases pruned
 *
 * Without a bucket (`MAPS_ARTIFACTS_BUCKET` unset, a local build) the gate
 * still runs and is recorded; nothing is uploaded and the build stays at
 * `gating`, to be loaded locally with `buddy maps:load`.
 */

import type { CountryCounts, ManifestSource, ReleaseManifest } from './Manifest'
import type { GateReport } from './Gate'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { emptyCitiesWarning, readEmptyCities } from '../Coverage/cities'
import { COVERAGE_QA_FILE, buildRegions, coverageHistory, recordRoundTrips, writeCoverageQa } from '../Coverage/qa'
import { fillCredit } from '../Search/attribution'
import { createStreetIndex } from '../Search/engine'
import { GOLDEN_BASELINE } from '../Search/goldenSearch'
import { readReleaseInfo } from '../Search/release'
import BuildArtifact from '../Models/BuildArtifact'
import CountryCoverage from '../Models/CountryCoverage'
import DataSource from '../Models/DataSource'
import IndexBuild from '../Models/IndexBuild'
import { artifactKey, publishLatest, pruneReleases, readLatest, readRemoteManifest, uploadRelease } from './Artifacts'
import { buildableCountries } from './Orchestration'
import { buildDir, enterStatus, failBuild, loadBuild, stepTimes } from './BuildProgress'
import { assertNoBuildCollisions, BuildIdCollisionError } from './Conflation'
import { countryName, GATE_MARKDOWN_FILE, GATE_REPORT_FILE, gateAccepts, runGate, writeGateReport } from './Gate'
import { buildManifest, withFiles, writeManifest } from './Manifest'

type Build = ReturnType<typeof loadBuild>

/** Each country's counts as the build recorded them in `CountryCoverage`. */
export function buildCounts(buildId: number): Record<string, CountryCounts> {
  const counts: Record<string, CountryCounts> = {}
  for (const row of CountryCoverage.where('index_build_id', buildId).get()) {
    counts[String(row.country)] = {
      addressPoints: Number(row.addressPoints ?? 0),
      interpolated: Number(row.interpolated ?? 0),
      streets: Number(row.streets ?? 0),
      places: Number(row.places ?? 0),
      postcodes: Number(row.postcodes ?? 0),
    }
  }
  return counts
}

/** The release's sources (`release.json`), with the licence and credit line each `DataSource` carries. */
export function releaseSources(dir: string): ManifestSource[] {
  const info = readReleaseInfo(dir)
  if (!info)
    return []
  const bySlug = new Map(DataSource.all().map(s => [String(s.slug), s]))
  return Object.entries(info.sources).map(([slug, dates]) => {
    const source = bySlug.get(slug)
    const credit = source?.attributionText ? fillCredit(String(source.attributionText), dates) : null
    return {
      slug,
      version: dates.version ?? '',
      ...(dates.updated ? { updated: dates.updated } : {}),
      ...(dates.downloaded ? { downloaded: dates.downloaded } : {}),
      licence: source?.licenseSpdx ? String(source.licenseSpdx) : null,
      credit,
    }
  })
}

/** Writes the release's `manifest.json` from its files and the build's counts. */
/**
 * Takes only what it reads, so any IndexBuild record will do: one from
 * `loadBuild` and one from a query are typed differently by the ORM.
 */
export async function writeReleaseManifest(build: Pick<Build, 'id' | 'release'>, dir: string): Promise<ReleaseManifest> {
  const manifest = await buildManifest(dir, { release: String(build.release), countries: buildCounts(build.id as number), sources: releaseSources(dir) })
  writeManifest(dir, manifest)
  return manifest
}

/** The published release the gate compares with: `latest.json` when there is a bucket, else the last uploaded build. */
export async function previousRelease(build: Build): Promise<{ release: string, countries: Record<string, CountryCounts>, manifest: ReleaseManifest | null } | null> {
  if (config.mapshq.artifacts.bucket) {
    const latest = await readLatest()
    if (latest && latest.release !== build.release) {
      const manifest = await readRemoteManifest(latest.release)
      if (manifest)
        return { release: manifest.release, countries: manifest.countries, manifest }
    }
    return null
  }
  const prior = IndexBuild.whereIn('status', ['uploaded', 'published']).orderBy('finished_at', 'desc').get().find(b => b.id !== build.id)
  return prior ? { release: String(prior.release), countries: buildCounts(prior.id as number), manifest: null } : null
}

/** One `BuildArtifact` row per uploaded file, keyed by the object key. */
export async function recordArtifacts(buildId: number, manifest: ReleaseManifest): Promise<void> {
  for (const file of manifest.files) {
    const row = { index_build_id: buildId, kind: file.kind, shard: file.shard, path: artifactKey(manifest.release, file.path), bytes: file.bytes, sha256: file.sha256, rows: file.rows ?? 0, contentHash: file.contentHash }
    const prior = BuildArtifact.where('index_build_id', buildId).where('kind', file.kind).where('shard', file.shard).first()
    if (prior) await prior.update(row)
    else await BuildArtifact.create(row)
  }
}

export interface PublishOptions {
  /** The release directory; the build's assembled release by default. */
  dir: string
  /** The countries the build was asked for. */
  countries: readonly string[]
  /** Accept a failing gate; the reason is recorded. */
  override?: string
  /** Run the golden queries (default true). */
  golden?: boolean
  /** Run the coverage round trip (default true, #43). */
  coverage?: boolean
  /** Upload and move `latest.json` when there is a bucket (default true). */
  upload?: boolean
}

export interface PublishResult {
  report: GateReport
  manifest: ReleaseManifest
  uploaded: boolean
}

/**
 * The countries people would lose if this release replaced the previous one:
 * it had their streets, this one has none of them, and they can still be
 * built. That is a trial of some countries (`maps:build --countries`), however
 * good it is, so it is never published. A country whose source was withdrawn
 * may go.
 */
export function countriesLeftOut(current: Record<string, CountryCounts>, previous: Record<string, CountryCounts> | null, buildable: readonly string[]): string[] {
  const covered = (counts: CountryCounts | undefined): boolean => !!counts && (counts.addressPoints > 0 || counts.streets > 0)
  return Object.keys(previous ?? {}).filter(country => buildable.includes(country) && covered(previous![country]) && !covered(current[country])).sort()
}

/**
 * Keeps a release that will not be published in the bucket, apart from the
 * published ones: the builder's disk goes with the machine, and a refused
 * release is the one somebody has to look at. Failing to keep it changes
 * nothing about the build's outcome.
 */
async function keepRefused(dir: string, manifest: ReleaseManifest, previous: ReleaseManifest | null, options: PublishOptions): Promise<void> {
  if (options.upload === false || !config.mapshq.artifacts.bucket)
    return
  try {
    const { bytes } = await uploadRelease(dir, manifest, { previous, area: 'refused' })
    log.info(`[gate] ${manifest.release} is kept for 30 days to look at (${(bytes / 1e6).toFixed(1)} MB): buddy maps:fetch --refused --release ${manifest.release}`)
  }
  catch (error) {
    log.warn(`[gate] ${manifest.release} could not be kept: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Gate the release in `dir` and, when it is accepted and there is a bucket, publish it. */
export async function gateAndPublish(buildId: number, options: PublishOptions): Promise<PublishResult> {
  let build = loadBuild(buildId)
  const dir = options.dir
  // What to keep when the build fails before its release is on its way to the published ones.
  let unpublished: { manifest: ReleaseManifest, previous: ReleaseManifest | null } | null = null
  try {
    await enterStatus(build, 'gating')
    // A rerun gates afresh: an earlier report is not part of the release being checked.
    for (const name of [GATE_REPORT_FILE, GATE_MARKDOWN_FILE, COVERAGE_QA_FILE]) rmSync(join(dir, name), { force: true })
    let manifest = await writeReleaseManifest(build, dir)

    const structure: string[] = []
    const work = buildDir(String(build.release))
    if (existsSync(join(work, 'conflate'))) {
      try {
        await assertNoBuildCollisions(work, [join(work, 'cluster', 'country=*', 'split-keys.parquet')])
      }
      catch (error) {
        if (!(error instanceof BuildIdCollisionError)) throw error
        structure.push(error.message)
      }
    }

    const previous = await previousRelease(build)
    unpublished = { manifest, previous: previous?.manifest ?? null }
    const baseline = existsSync(GOLDEN_BASELINE) ? JSON.parse(await Bun.file(GOLDEN_BASELINE).text()) : {}
    const index = createStreetIndex(config.mapshq.engine)
    const report = await runGate({
      dir,
      manifest,
      previous,
      expected: options.countries,
      counts: { maxDrop: config.mapshq.gate.maxDrop, warnRise: config.mapshq.gate.warnRise, metrics: config.mapshq.gate.metrics },
      maxIdsGone: config.mapshq.gate.maxIdsGone,
      golden: options.golden === false ? null : { index, thresholds: config.mapshq.golden.thresholds, baseline, tolerance: config.mapshq.golden.tolerance },
      coverage: options.coverage === false ? null : { index, settings: config.mapshq.coverage.roundTrip, history: await coverageHistory(buildId, Object.keys(manifest.countries)), regions: await buildRegions(buildId) },
      notes: Object.keys(manifest.countries).sort().flatMap(country => emptyCitiesWarning(countryName(country), readEmptyCities(work, country)) ?? []),
      structure,
      concurrency: config.mapshq.gate.queries,
      override: options.override,
    })
    const times = stepTimes(manifest.release)
    if (times.length) report.times = times
    const written = writeGateReport(dir, report)
    if (report.coverage) {
      written.push(writeCoverageQa(dir, report.coverage))
      await recordRoundTrips(buildId, report.coverage)
    }
    manifest = await withFiles(dir, manifest, written)
    writeManifest(dir, manifest)
    unpublished.manifest = manifest
    build = loadBuild(buildId)
    await build.update({ gate: JSON.stringify(report) })

    if (!gateAccepts(report)) {
      await failBuild(build, new Error(`Release gate failed: ${report.failures.slice(0, 3).join(' ')}${report.failures.length > 3 ? ` (and ${report.failures.length - 3} more, see gate.md)` : ''}`))
      await keepRefused(dir, manifest, unpublished.previous, options)
      return { report, manifest, uploaded: false }
    }
    if (report.override)
      log.warn(`[gate] ${manifest.release} failed the gate and is accepted by override: ${report.override.reason}`)

    const leftOut = countriesLeftOut(manifest.countries, previous?.countries ?? null, buildableCountries(config.mapshq.countries))
    if (leftOut.length && options.upload !== false) {
      await failBuild(build, new Error(`${manifest.release} passed the gate and is not published: it is a trial without ${leftOut.map(countryName).join(', ')}, which ${previous!.release} has`))
      await keepRefused(dir, manifest, unpublished.previous, options)
      return { report, manifest, uploaded: false }
    }

    if (options.upload === false || !config.mapshq.artifacts.bucket) {
      log.info(`[gate] ${manifest.release} passed; not uploaded (${options.upload === false ? 'upload off' : 'MAPS_ARTIFACTS_BUCKET is not set'}), load it locally with buddy maps:load --release ${manifest.release}`)
      return { report, manifest, uploaded: false }
    }
    unpublished = null
    const upload = await uploadRelease(dir, manifest, { previous: previous?.manifest ?? null })
    await recordArtifacts(buildId, manifest)
    build = loadBuild(buildId)
    await enterStatus(build, 'uploaded')
    await loadBuild(buildId).update({ finishedAt: new Date().toISOString() })
    await publishLatest(manifest, { passed: report.passed, at: report.at, ...(report.override ? { override: report.override } : {}) })
    const pruned = await pruneReleases()
    log.info(`[gate] ${manifest.release} published: ${upload.uploaded.length} files uploaded (${(upload.bytes / 1e6).toFixed(1)} MB), ${upload.copied.length} unchanged and copied; latest.json moved; ${pruned.removed.length ? `pruned ${pruned.removed.join(', ')}` : 'nothing to prune'}`)
    return { report, manifest, uploaded: true }
  }
  catch (error) {
    await failBuild(loadBuild(buildId), error)
    if (unpublished)
      await keepRefused(dir, unpublished.manifest, unpublished.previous, options)
    throw error
  }
}
