/**
 * Release assembly (#37): once every country of a build is done, the
 * release-wide parts are built and everything is gathered into the release
 * directory the gate (#40) checks and the bucket (#39) receives:
 *
 *   streets-<shard>.jsonl.zst     Tier 1 street documents, one per region (#34)
 *   postcodes-<cc>.jsonl.zst      postcode areas per country (#30)
 *   addr-<cc>.sqlite (+ manifest) Tier 2 stores per country (#35)
 *   places.jsonl.zst              places from GeoNames (#29)
 *   pois.jsonl.zst                points of interest, when they are on (#145)
 *   timezones.sqlite              timezone index (#154)
 *   boundaries.sqlite             boundary index (#155)
 *   countries.geojson             country outlines for the coverage map (#128)
 *   redirects.sqlite              ids of the previous release this one no longer serves (#58)
 *   release.json                  the sources and their dates (#44)
 *
 * The directory is rebuilt from the build's outputs each time, so a rerun
 * never mixes files of two attempts.
 */

import type { SourceDates } from '../Search/attribution'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import matrix from '../../database/data/coverage-matrix.json'
import { buildPlaces } from '../Jobs/BuildPlacesJob'
import { buildPois } from '../Jobs/BuildPoisJob'
import { tier2Dir } from '../Jobs/BuildCountryJob'
import BuildArtifact from '../Models/BuildArtifact'
import { buildRedirects } from '../Search/idStability'
import { releaseDir, streamStreetDocuments, writeReleaseInfo } from '../Search/release'
import { buildPrefixIndex, prefixIndexFileName } from '../Search/SqlitePrefixStreetIndex'
import { buildTier1File } from '../Search/SqliteStreetIndex'
import { manifestFileName, storeFileName } from '../Search/tier2/build'
import { fetchRelease } from './Artifacts'
import { buildBoundaryIndex } from './Boundaries'
import { buildConfig, buildDir, loadBuild, reportProgress } from './BuildProgress'
import { emitShards, readClusterReport } from './Clustering'
import { buildCountryShapes } from './CountryShapes'
import { buildCountryPostcodes } from './Postcodes'
import { poiSourceSlug } from './Pois'
import { readBusinessReport } from './BusinessHouses'
import { previousRelease } from './Publish'
import { readStageReport } from './Staging'
import { SOURCE_MAPPINGS } from './sources'
import { buildTimezoneIndex } from './Timezones'

/** Release-wide parts an operator may leave out of a release (`maps:build --without`). */
export const OPTIONAL_PARTS = ['places', 'pois', 'prefix', 'tier1', 'timezones', 'boundaries', 'shapes'] as const
export type OptionalPart = typeof OPTIONAL_PARTS[number]

export interface AssembleOptions {
  countries: readonly string[]
  /** The Overture release the build pinned. */
  overture: string
  /** Parts to leave out; points of interest are also left out while `config.mapshq.poi.enabled` is off. */
  without?: readonly OptionalPart[]
}

export interface AssembleResult {
  dir: string
  shards: string[]
  parts: string[]
  redirects: { previous: string, kept: number, moved: number, corrected: number, gone: number } | null
}

const sourcesCache = (name: string): string => join(buildConfig().dir, 'sources', name)

/**
 * The previous release's directory with its Tier 1 documents and redirect
 * table, for carrying ids forward: the local copy when it is there, else
 * fetched from the bucket into the build directory. None for a first release.
 */
async function previousReleaseDir(build: ReturnType<typeof loadBuild>, work: string): Promise<{ release: string, dir: string } | null> {
  const previous = await previousRelease(build)
  if (!previous || previous.release === build.release)
    return null
  const local = releaseDir(previous.release)
  if (existsSync(join(local, 'manifest.json')) || existsSync(join(local, 'release.json')))
    return { release: previous.release, dir: local }
  if (!previous.manifest)
    throw new Error(`the previous release ${previous.release} is neither on this machine (${local}) nor in the artifacts bucket, so its ids cannot be carried forward (#58)`)
  const into = join(work, 'previous', previous.release)
  const { fetched, kept } = await fetchRelease(previous.release, into, ['streets', 'places', 'postcodes', 'pois', 'redirects'])
  log.info(`[assemble] previous release ${previous.release}: ${fetched.length} files fetched, ${kept.length} already here`)
  return { release: previous.release, dir: into }
}

/** Assembles the release directory of a build whose countries are all done. */
export async function assembleRelease(buildId: number, options: AssembleOptions): Promise<AssembleResult> {
  const build = loadBuild(buildId)
  const release = String(build.release)
  const work = buildDir(release)
  const out = releaseDir(release)
  const without = new Set(options.without ?? [])
  const countries = [...options.countries].sort()
  const parts: string[] = []
  const progress = (percent: number, message: string): Promise<void> => reportProgress(buildId, percent, `assembling ${message}`)

  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })

  // Tier 1 street shards, emitted once over every country of the build.
  await progress(5, 'street shards')
  const shards = await emitShards(work, countries)
  for (const shard of shards) {
    copyFileSync(shard.file, join(out, `streets-${shard.shard}.jsonl.zst`))
    const row = { index_build_id: buildId, kind: 'streets' as const, shard: shard.shard, path: shard.file, bytes: shard.bytes, sha256: shard.sha256, rows: shard.documents, contentHash: shard.contentHash }
    const prior = BuildArtifact.where('index_build_id', buildId).where('kind', 'streets').where('shard', shard.shard).first()
    if (prior) await prior.update(row)
    else await BuildArtifact.create(row)
  }

  // Per country: postcode areas and the Tier 2 store.
  await progress(15, 'postcodes and Tier 2 stores')
  for (const country of countries) {
    const shard = country.toLowerCase()
    const { report } = await buildCountryPostcodes({ buildDir: work, country })
    copyFileSync(report.docsFile, join(out, `postcodes-${shard}.jsonl.zst`))
    for (const name of [storeFileName(shard), manifestFileName(shard)]) {
      const file = join(tier2Dir(work), name)
      if (!existsSync(file))
        throw new Error(`${country}: ${name} is missing from ${tier2Dir(work)}; rerun the build with --resume`)
      copyFileSync(file, join(out, name))
    }
  }

  // Where every staged row came from, for credit-line dates (#44).
  const dates: Record<string, SourceDates> = {}
  for (const country of countries) {
    for (const mapping of Object.keys(SOURCE_MAPPINGS)) {
      const staged = await readStageReport(work, country, mapping)
      for (const slug of Object.keys(staged?.sources ?? {}))
        dates[slug] = { version: staged!.version, downloaded: staged!.stagedAt.slice(0, 10) }
    }
    const businesses = readBusinessReport(work, country)
    if (businesses?.houses)
      dates[businesses.slug] = { version: businesses.overtureRelease, downloaded: businesses.builtAt.slice(0, 10) }
    if (businesses?.registerHouses && businesses.registerSlug && businesses.registerVersion)
      dates[businesses.registerSlug] = { version: businesses.registerVersion, downloaded: businesses.registerVersion }
    const names = (await readClusterReport(work, country))?.streetNames
    if (names)
      dates[names.slug] = { version: names.downloaded, downloaded: names.downloaded }
  }

  let placeCountries: string[] = []
  if (!without.has('places')) {
    await progress(30, 'places')
    const places = await buildPlaces({ countries: ['*'], outDir: join(work, 'places'), cacheDir: sourcesCache('geonames'), indexBuildId: buildId })
    copyFileSync(places.file, join(out, 'places.jsonl.zst'))
    const downloaded = places.builtAt.slice(0, 10)
    placeCountries = Object.keys(places.counts)
    for (const slug of new Set([...Object.values(places.sourcesByCountry), ...Object.values(places.gazetteers).flat()]))
      dates[slug] = { version: downloaded, downloaded }
    parts.push(`${places.places.toLocaleString()} places across ${placeCountries.length} countries`)
  }

  if (!without.has('pois') && config.mapshq.poi.enabled) {
    await progress(45, 'points of interest')
    const { minConfidence, maxDocuments } = config.mapshq.poi
    const pois = await buildPois({ countries, overtureRelease: options.overture, outDir: join(work, 'pois'), minConfidence, maxDocuments })
    copyFileSync(pois.file, join(out, 'pois.jsonl.zst'))
    for (const code of Object.keys(pois.counts))
      dates[poiSourceSlug(code)] = { version: options.overture, downloaded: pois.builtAt.slice(0, 10) }
    parts.push(`${pois.pois.toLocaleString()} points of interest`)
  }

  if (!without.has('timezones')) {
    await progress(60, 'timezone index')
    const timezones = await buildTimezoneIndex({ outDir: out, cacheDir: sourcesCache('timezones') })
    parts.push(`${timezones.zones} timezones`)
  }

  if (!without.has('boundaries')) {
    await progress(70, 'boundary index')
    const boundaries = await buildBoundaryIndex({ outDir: out, cacheDir: sourcesCache('boundaries'), release: options.overture, countries })
    parts.push(`${boundaries.divisions.toLocaleString()} boundaries`)
  }

  if (!without.has('shapes')) {
    await progress(80, 'country outlines')
    const codes = (matrix as { countries: Array<{ code: string }> }).countries.map(c => c.code)
    const shapes = await buildCountryShapes({ codes: [...codes, ...countries, ...placeCountries], outDir: out, cacheDir: sourcesCache('natural-earth') })
    if (shapes.missing.length)
      log.warn(`[assemble] no Natural Earth outline for ${shapes.missing.join(', ')}; the coverage map leaves them out`)
    parts.push(`${shapes.countries} country outlines`)
  }

  writeReleaseInfo(out, { release, builtAt: new Date().toISOString(), sources: dates })

  // Degraded-mode SQLite FTS5 prefix index (ADR 0002, #9), built from the assembled Tier 1 shards.
  if (!without.has('prefix')) {
    await progress(85, 'degraded prefix index')
    const prefix = await buildPrefixIndex(join(out, prefixIndexFileName(release)), streamStreetDocuments(out), release)
    parts.push(`${prefix.imported.toLocaleString()} degraded-prefix docs`)
  }

  // Tier 1 as one SQLite file (#224), for hosts on MAPS_ENGINE=sqlite to adopt instead of importing.
  if (config.mapshq.sqlite.artifact && !without.has('tier1')) {
    await progress(87, 'tier-1 sqlite index')
    const tier1 = await buildTier1File(out, release, streamStreetDocuments(out))
    if (tier1.failed)
      throw new Error(`${tier1.failed} documents did not go into ${tier1.file}: ${tier1.errors.slice(0, 3).join('; ')}`)
    parts.push(`${tier1.imported.toLocaleString()} tier-1 sqlite docs`)
  }

  // Ids of the previous release this one no longer serves (#58), once every Tier 1 file is in place.
  await progress(90, 'id redirects')
  let redirects: AssembleResult['redirects'] = null
  const previous = await previousReleaseDir(build, work)
  if (previous) {
    const counts = await buildRedirects(previous.dir, out, { release, previous: previous.release })
    redirects = { previous: previous.release, kept: counts.kept, moved: counts.moved, corrected: counts.corrected, gone: counts.gone }
  }

  await progress(100, 'done')
  return { dir: out, shards: shards.map(s => s.shard), parts, redirects }
}
