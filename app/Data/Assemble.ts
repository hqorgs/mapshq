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
import { releaseDir, streetFiles, writeReleaseInfo } from '../Search/release'
import { prefixIndexFileName } from '../Search/SqlitePrefixStreetIndex'
import { manifestFileName, storeFileName } from '../Search/tier2/build'
import { fetchRelease } from './Artifacts'
import { buildBoundaryIndex } from './Boundaries'
import { buildConfig, buildDir, loadBuild, reportProgress } from './BuildProgress'
import { emitShards, readClusterReport } from './Clustering'
import { buildCountryShapes } from './CountryShapes'
import { duckdbRows } from './duckdb'
import { buildCountryPostcodes } from './Postcodes'
import { poiSourceSlug } from './Pois'
import { readBusinessReport } from './BusinessHouses'
import { previousRelease } from './Publish'
import { quoteSql, readStageReport } from './Staging'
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

/** What `assemble-index.worker.ts` is asked to write, and its answer. */
export interface AssembleIndexMessage {
  index: 'prefix' | 'tier1'
  /** The release directory with the street shards. */
  dir: string
  release: string
  /** Where the prefix index goes; the Tier 1 file names itself. */
  file: string
}
export type AssembleIndexReply = { ready: true } | { imported: number } | { error: string }

/** Writes one search file on a thread of its own; answers how many documents it holds. */
export async function writeIndex(message: AssembleIndexMessage): Promise<number> {
  const started = performance.now()
  const worker = new Worker(new URL('./assemble-index.worker.ts', import.meta.url).href)
  try {
    const done = Promise.withResolvers<number>()
    // Asked once it listens: what was sent while a worker still loaded its modules was lost in 6 of 40 tries.
    worker.onmessage = ({ data }: MessageEvent<AssembleIndexReply>) => {
      if ('ready' in data)
        worker.postMessage(message)
      else if ('error' in data)
        done.reject(new Error(data.error))
      else
        done.resolve(data.imported)
    }
    worker.onerror = event => done.reject(new Error(`the ${message.index} index was not written: ${event.message || 'worker error'}`))
    worker.addEventListener('close', () => done.reject(new Error(`the ${message.index} index was not written: its worker ended`)))
    const imported = await done.promise
    log.info(`[assemble] ${message.index} index: ${imported.toLocaleString()} documents in ${Math.round((performance.now() - started) / 1000)} s`)
    return imported
  }
  finally {
    worker.terminate()
  }
}

/**
 * Every document of a release needs an id of its own: streets, postcodes, places and points of interest share
 * one index. The street keys are checked country by country, and the others only meet here. Without this the
 * search files refuse the second one after most of an hour, and do not say which it is. Answers how many there are.
 */
export async function assertOwnIds(dir: string): Promise<number> {
  const files = streetFiles(dir)
  if (!files.length)
    return 0
  const read = (columns: string): string => `read_json([${files.map(file => quoteSql(file)).join(', ')}], format = 'newline_delimited', columns = ${columns}, filename = true)`
  const twice = await Array.fromAsync(duckdbRows<{ id: string }>(`SELECT id::VARCHAR AS id FROM ${read('{id: \'UBIGINT\'}')} GROUP BY id HAVING count(*) > 1 ORDER BY id LIMIT 20`))
  if (twice.length) {
    const documents = await Array.fromAsync(duckdbRows<{ id: string, what: string }>(`
SELECT id, concat_ws(', ', d_street, d_locality, d_region, country) || ' (' || parse_filename(filename) || ')' AS what
FROM ${read('{id: \'VARCHAR\', d_street: \'VARCHAR\', d_locality: \'VARCHAR\', d_region: \'VARCHAR\', country: \'VARCHAR\'}')}
WHERE id IN (${twice.map(({ id }) => quoteSql(id)).join(', ')}) ORDER BY id, what`))
    const said = [...Map.groupBy(documents, doc => doc.id)].map(([id, all]) => `${id} is ${all.map(doc => doc.what).join(' and ')}`)
    throw new Error(`Documents of the release share an id: ${said.slice(0, 5).join('; ')}`)
  }
  const [row] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*)::BIGINT AS n FROM ${read('{id: \'UBIGINT\'}')}`))
  return Number(row!.n)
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
  // How long each step took goes to the log: the steps run on one core each, and a full build spends over an hour here (#369).
  let step: { message: string, started: number } | null = null
  const progress = (percent: number, message: string): Promise<void> => {
    if (step)
      log.info(`[assemble] ${step.message}: ${Math.round((performance.now() - step.started) / 1000)} s`)
    step = { message, started: performance.now() }
    return reportProgress(buildId, percent, `assembling ${message}`)
  }

  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })

  const redirectsFromPrevious = async (): Promise<AssembleResult['redirects']> => {
    const previous = await previousReleaseDir(build, work)
    if (!previous)
      return null
    const counts = await buildRedirects(previous.dir, out, { release, previous: previous.release })
    return { previous: previous.release, kept: counts.kept, moved: counts.moved, corrected: counts.corrected, gone: counts.gone }
  }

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
    const places = await buildPlaces({ countries: ['*'], outDir: join(work, 'places'), cacheDir: sourcesCache('geonames'), indexBuildId: buildId, streetsDir: out })
    copyFileSync(places.file, join(out, 'places.jsonl.zst'))
    const downloaded = places.builtAt.slice(0, 10)
    placeCountries = Object.keys(places.counts)
    for (const slug of new Set([...Object.values(places.sourcesByCountry), ...Object.values(places.gazetteers).flat()]))
      dates[slug] = { version: downloaded, downloaded }
    log.info(`[assemble] towns only streets name: ${places.streetTowns.added.toLocaleString()} places of their own, ${places.streetTowns.named.toLocaleString()} more names for places`)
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

  await progress(83, 'check of the ids')
  await assertOwnIds(out)

  writeReleaseInfo(out, { release, builtAt: new Date().toISOString(), sources: dates })

  // Three files made from the assembled Tier 1 shards, none of which needs another, so at once (#369):
  // the degraded-mode prefix index (ADR 0002, #9), Tier 1 as one SQLite file for hosts on
  // MAPS_ENGINE=sqlite to adopt instead of importing (#224), and what became of the previous
  // release's ids (#58).
  await progress(85, 'search files and id redirects')
  const files = [
    without.has('prefix') ? null : writeIndex({ index: 'prefix', dir: out, release, file: join(out, prefixIndexFileName(release)) }),
    config.mapshq.sqlite.artifact && !without.has('tier1') ? writeIndex({ index: 'tier1', dir: out, release, file: '' }) : null,
    redirectsFromPrevious(),
  ] as const
  // One that fails fails the build once the others have ended: a retry writes the same files.
  await Promise.allSettled(files)
  const [prefix, tier1, redirects] = await Promise.all(files)
  if (prefix !== null)
    parts.push(`${prefix.toLocaleString()} degraded-prefix docs`)
  if (tier1 !== null)
    parts.push(`${tier1.toLocaleString()} tier-1 sqlite docs`)

  await progress(100, 'done')
  return { dir: out, shards: shards.map(s => s.shard), parts, redirects }
}
