import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { parseGeoNamesCities } from 'ts-maps/gazetteer'
import { emptyCitiesWarning, measureEmptyCities } from '../Coverage/cities'
import { coverageLevel } from '../Coverage/level'
import { measureRegions } from '../Coverage/regions'
import { b0Counts } from '../Data/b0'
import { buildConfig, buildDir, enterStatus, failBuild, loadBuild, markStep, reportProgress } from '../Data/BuildProgress'
import { clusterCountry, clusterDir, emitShards, shardOf } from '../Data/Clustering'
import { businessSourceRelease } from '../Data/BusinessHouses'
import { assertNoBuildCollisions, readConflateReport } from '../Data/Conflation'
import { geonamesSourceFor, geonamesTables } from '../Data/GeoNames'
import { knownStreetsOf } from '../Data/KnownStreets'
import { findOtherNames, otherNamesFile } from '../Data/OtherNames'
import { LocalityPopulations } from '../Data/Populations'
import { previousStreets } from '../Data/PreviousStreets'
import { stagedSources } from '../Data/Staging'
import { roadExtentsOf } from '../Data/RoadExtents'
import { streetNamesFor } from '../Data/StreetNames'
import BuildArtifact from '../Models/BuildArtifact'
import CountryCoverage from '../Models/CountryCoverage'
import DataSource from '../Models/DataSource'
import { INGESTED_STATUSES } from './StageSourceJob'

export interface ClusterStreetsPayload {
  indexBuildId: number
  country: string
  /** Countries whose shards are re-emitted afterwards; defaults to every clustered country passed so far in this run. */
  emitCountries?: string[]
  /** Skip shard emission until the final country in a multi-country batch finishes clustering. */
  skipEmit?: boolean
  /** The Overture release whose places name streets otherwise; the pinned one without it. */
  overtureRelease?: string
}

/** What else people call the country's streets (#391), while its places source may be ingested. */
async function otherNamesFor(dir: string, country: string, overtureRelease: string): Promise<{ file: string, sha256: string, names: number } | undefined> {
  if (await businessSourceRelease(country, overtureRelease) === null)
    return undefined
  const { report, skipped } = await findOtherNames({ buildDir: dir, country, overtureRelease })
  const doubtful = report.doubtful.length ? `; ${report.doubtful.length} streets collect names of others: ${report.doubtful.slice(0, 5).map(d => `${d.street}, ${d.locality ?? 'no town'} (${d.names})`).join('; ')}` : ''
  log.info(`[job] ClusterStreetsJob ${country}: ${report.names.toLocaleString()} other names for ${report.streets.toLocaleString()} streets${skipped ? ' (current, kept)' : ` from ${report.atHouse.toLocaleString()} of ${report.businesses.toLocaleString()} businesses at a house of their number, ${report.seconds} s`}${doubtful}`)
  return { file: otherNamesFile(dir, country), sha256: report.sha256, names: report.names }
}

/** GeoNames' cities (#36), when the country has a GeoNames source that may be ingested. */
async function countryCities(country: string, approved: ReadonlySet<string>): Promise<ReturnType<typeof parseGeoNamesCities> | undefined> {
  if (!geonamesSourceFor(country, approved))
    return undefined
  const tables = await geonamesTables(join(buildConfig().dir, 'sources', 'geonames'))
  return parseGeoNamesCities(tables.cities)
}

/**
 * Clusters one country's conflated addresses into Tier 1 street documents
 * and the Tier 2 input (#34), checks ids of split streets against the whole
 * build, writes the country's counts to `CountryCoverage`, and emits the
 * regional shards with their content hashes as `BuildArtifact` rows.
 */
export default new Job({
  name: 'ClusterStreetsJob',
  description: 'Cluster one country into Tier 1 street documents and emit the shards',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 4 * 60 * 60,

  async handle(payload: ClusterStreetsPayload) {
    const build = loadBuild(payload.indexBuildId)
    const country = payload.country.toUpperCase()
    const dir = buildDir(build.release as string)

    await enterStatus(build, 'clustering')
    await markStep(build, country, 'clustering', 'running')
    try {
      const approved = new Set(DataSource.whereIn('status', [...INGESTED_STATUSES]).get().map(s => s.slug as string))
      const streetNames = await streetNamesFor(country, approved, join(buildConfig().dir, 'sources', 'street-names'))
      const cities = await countryCities(country, approved)
      const extents = await roadExtentsOf(country)
      const otherNames = await otherNamesFor(dir, country, payload.overtureRelease ?? buildConfig().overtureRelease)
      const previous = await previousStreets(build, shardOf(country), country, join(clusterDir(dir, country), 'previous'))
      const { report, skipped } = await clusterCountry({
        buildDir: dir,
        country,
        populations: cities && new LocalityPopulations(country, cities),
        streetNames,
        knownStreets: knownStreetsOf(country),
        ...(otherNames ? { otherNames } : {}),
        ...(extents ? { extents } : {}),
        ...(previous ? { previous } : {}),
        onProgress: (percent, message) => reportProgress(build.id as number, percent, `clustering ${message}`),
      }).finally(() => previous?.close())
      const ids = await assertNoBuildCollisions(dir, [join(dir, 'cluster', 'country=*', 'split-keys.parquet')])
      await markStep(build, country, 'clustering', 'done')

      const b0 = b0Counts(country)?.streetKeys
      const vsB0 = b0 ? `, ${((report.documents / b0 - 1) * 100).toFixed(1)}% against B0's ${b0.toLocaleString()} street keys` : ''
      log.info(`[job] ClusterStreetsJob ${country}${skipped ? ' (already clustered, skipped)' : ''}: ${report.documents.toLocaleString()} documents from ${report.streetKeys.toLocaleString()} street keys (${report.splitStreets.toLocaleString()} split, ${report.villageDocuments.toLocaleString()} villages)${vsB0}; ${report.addresses.toLocaleString()} addresses; ${ids.toLocaleString()} ids in the build, no collision${report.previousRelease ? `; ${(report.keptIds ?? 0).toLocaleString()} kept the id ${report.previousRelease} gave them where the rule for a first release would have changed it` : ''}`)

      const conflated = await readConflateReport(dir, country)
      const staged = await stagedSources(dir, country)
      const existing = CountryCoverage.where('index_build_id', build.id).where('country', country).first()
      const counts = {
        addressPoints: conflated?.addresses ?? report.addresses,
        // A report from before #128 counted no placements: its addresses read as rooftop, as they always did.
        interpolated: conflated?.interpolated ?? 0,
        streets: report.documents,
        // Postcodes and places are counted by their own steps; a re-run keeps what they found.
        postcodes: Number(existing?.postcodes ?? 0),
        places: Number(existing?.places ?? 0),
      }
      const regions = await measureRegions(dir, country)
      if (regions)
        log.info(`[job] ClusterStreetsJob ${country} addresses per home, lowest first: ${regions.slice(0, 5).map(r => `${r.name} ${r.ratio}`).join(', ')}`)
      const empty = cities ? emptyCitiesWarning(country, await measureEmptyCities(dir, country, cities)) : null
      if (empty)
        log.warn(`[job] ClusterStreetsJob ${empty}`)
      const coverage = { index_build_id: build.id as number, country, addressPoints: counts.addressPoints, interpolated: counts.interpolated, streets: counts.streets, level: coverageLevel(country, counts), sources: JSON.stringify(clusterSources([...staged, ...(streetNames ? [streetNames.slug] : [])], existing?.sources)), ...(regions ? { regions: JSON.stringify(regions) } : {}) }
      if (existing) await existing.update(coverage)
      else await CountryCoverage.create(coverage)

      if (!payload.skipEmit) {
        await enterStatus(loadBuild(build.id as number), 'emitting')
        const countries = [...new Set([...(payload.emitCountries ?? []), country])]
        for (const shard of await emitShards(dir, countries)) {
          const row = { index_build_id: build.id as number, kind: 'streets' as const, shard: shard.shard, path: shard.file, bytes: shard.bytes, sha256: shard.sha256, rows: shard.documents, contentHash: shard.contentHash }
          const prior = BuildArtifact.where('index_build_id', build.id).where('kind', 'streets').where('shard', shard.shard).first()
          if (prior) await prior.update(row)
          else await BuildArtifact.create(row)
          log.info(`[job] ClusterStreetsJob shard ${shard.shard} (${shard.countries.join(', ')}): ${shard.documents.toLocaleString()} documents, ${(shard.bytes / 1e6).toFixed(1)} MB, content ${shard.contentHash.slice(0, 16)}`)
        }
      }
    }
    catch (error) {
      await markStep(build, country, 'clustering', 'failed')
      await failBuild(build, error)
      throw error
    }
  },
})

/**
 * The sources a country's coverage row names after clustering: what was
 * staged, plus a GeoNames source `maps:places` already credited for the
 * country's places (#128), which staging knows nothing about.
 */
function clusterSources(staged: string[], existing: unknown): string[] {
  const prior = typeof existing === 'string' ? JSON.parse(existing) as unknown : existing
  const places = Array.isArray(prior) ? prior.filter((slug): slug is string => typeof slug === 'string' && slug.startsWith('geonames-')) : []
  return [...new Set([...staged, ...places])]
}
