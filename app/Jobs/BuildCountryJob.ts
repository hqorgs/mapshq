import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { assertNotCancelled, buildDir, failBuild, loadBuild, markStep, parseSteps, reportProgress } from '../Data/BuildProgress'
import { businessHousesFile } from '../Data/BusinessHouses'
import { streetOnlyFile, tier2InputFile } from '../Data/Clustering'
import { duckdbRows } from '../Data/duckdb'
import { hashFile } from '../Data/Manifest'
import { buildCountryPostcodes, readPostcodeUnits } from '../Data/Postcodes'
import { rangesFile } from '../Data/TigerRanges'
import { buildAddressStore, groupStagedRows, manifestFileName, stagedRowsSql, storeFileName, streetPointsOf, streetPointsSql } from '../Search/tier2/build'
import BuildBusinessHousesJob from './BuildBusinessHousesJob'
import BuildLocalitiesJob from './BuildLocalitiesJob'
import ClusterStreetsJob from './ClusterStreetsJob'
import ConflateCountryJob from './ConflateCountryJob'
import BuildPostcodesJob from './BuildPostcodesJob'
import BuildRangesJob from './BuildRangesJob'
import StageSourceJob from './StageSourceJob'
import StageStreetGapsJob from './StageStreetGapsJob'

export interface BuildCountryPayload {
  indexBuildId: number
  country: string
  /**
   * One staging run per mapping of the country (app/Data/Orchestration.ts):
   * the pinned source release, and a local copy of its files to read instead
   * of the release path when the builder has one.
   */
  stages: Array<{ sourceReleaseId: number, input?: string }>
  /** The build's Overture release (`--overture`), for its business addresses (#322). */
  overtureRelease?: string
}

/** Where a build keeps its countries' Tier 2 stores until the release is assembled. */
export function tier2Dir(dir: string): string {
  return join(dir, 'tier2')
}

/** What a country's Tier 2 store was built from: a store is rebuilt when any input changes. */
interface StoreInputs { release: string, addresses: string, streets: string, units: string | null, ranges: string | null, businesses: string | null }

function storeInputsFile(dir: string, shard: string): string {
  return join(tier2Dir(dir), `addr-${shard}.inputs.json`)
}

/**
 * Builds `addr-<cc>.sqlite` (#35) from the country's clustered addresses,
 * address ranges (#28), business addresses (#322), streets without addresses (#275) and unit postcodes into the build's `tier2/` directory, unless a store built
 * from the same inputs is already there.
 */
async function buildCountryStore(build: ReturnType<typeof loadBuild>, country: string): Promise<{ skipped: boolean, addresses: number }> {
  const dir = buildDir(build.release as string)
  const shard = country.toLowerCase()
  const out = tier2Dir(dir)
  const { report: postcodes } = await buildCountryPostcodes({ buildDir: dir, country })
  const ranges = country === 'US' && existsSync(rangesFile(dir)) ? rangesFile(dir) : undefined
  const businesses = existsSync(businessHousesFile(dir, country)) ? businessHousesFile(dir, country) : undefined
  const inputs: StoreInputs = {
    release: String(build.release),
    addresses: (await hashFile(tier2InputFile(dir, country))).sha256,
    streets: (await hashFile(streetOnlyFile(dir, country))).sha256,
    units: postcodes.unitsFile ? (await hashFile(postcodes.unitsFile)).sha256 : null,
    ranges: ranges ? (await hashFile(ranges)).sha256 : null,
    businesses: businesses ? (await hashFile(businesses)).sha256 : null,
  }
  const manifestPath = join(out, manifestFileName(shard))
  const recorded = existsSync(storeInputsFile(dir, shard)) ? JSON.parse(readFileSync(storeInputsFile(dir, shard), 'utf8')) as StoreInputs : null
  if (recorded && existsSync(join(out, storeFileName(shard))) && existsSync(manifestPath)
    && recorded.release === inputs.release && recorded.addresses === inputs.addresses && recorded.streets === inputs.streets && recorded.units === inputs.units && (recorded.ranges ?? null) === inputs.ranges && (recorded.businesses ?? null) === inputs.businesses)
    return { skipped: true, addresses: Number((JSON.parse(readFileSync(manifestPath, 'utf8')) as { addresses: number }).addresses) }

  const { manifest } = await buildAddressStore(groupStagedRows(duckdbRows(stagedRowsSql(tier2InputFile(dir, country), ranges, businesses))), {
    outDir: out,
    shard,
    release: String(build.release),
    verify: true,
    collectSizes: false,
    streetPoints: streetPointsOf(duckdbRows(streetPointsSql(streetOnlyFile(dir, country)))),
    ...(postcodes.unitsFile ? { postcodes: readPostcodeUnits(postcodes.unitsFile) } : {}),
    onProgress: (streets, addresses) => reportProgress(build.id as number, 90, `addresses ${country}: ${streets.toLocaleString()} streets, ${addresses.toLocaleString()} addresses`),
  })
  writeFileSync(storeInputsFile(dir, shard), `${JSON.stringify(inputs, null, 2)}\n`)
  return { skipped: false, addresses: manifest.addresses }
}

/**
 * One country of an orchestrated build (#37): stage each pinned source and
 * the streets no address names (#270), conflate, find each street's municipalities (#29), cluster (shards are emitted once, when the release is
 * assembled), postcodes, address ranges (#28), business addresses (#322), then the Tier 2 store. Every step writes its own
 * output and skips itself when that output is current, so a retry or a
 * `maps:build --resume` picks up where the country stopped. Each step
 * records its state in `IndexBuild.steps`; a failure marks the step and the
 * build failed and is rethrown, so the batch counts the country as failed
 * while the other countries go on.
 */
export default new Job({
  name: 'BuildCountryJob',
  description: 'Run every build step of one country',
  queue: 'builds',
  tries: 2,
  backoff: [300],
  // Sized to the largest country (the US: about 126M addresses through six steps).
  // The queue renews the lease of a running job (stacksjs/stacks#3572), so a long step is not handed to another worker.
  timeout: 16 * 60 * 60,

  async handle(payload: BuildCountryPayload) {
    const build = loadBuild(payload.indexBuildId)
    const id = build.id as number
    const country = payload.country.toUpperCase()
    const started = performance.now()

    // A cancelled build (#126) stops at the next step boundary.
    for (const stage of payload.stages) {
      assertNotCancelled(id)
      await StageSourceJob.dispatchNow({ indexBuildId: id, sourceReleaseId: stage.sourceReleaseId, countries: [country], ...(stage.input ? { input: stage.input } : {}) })
    }
    assertNotCancelled(id)
    await StageStreetGapsJob.dispatchNow({ indexBuildId: id, country, ...(payload.overtureRelease ? { overtureRelease: payload.overtureRelease } : {}) })
    assertNotCancelled(id)
    await ConflateCountryJob.dispatchNow({ indexBuildId: id, country, ...(payload.overtureRelease ? { overtureRelease: payload.overtureRelease } : {}) })
    assertNotCancelled(id)
    await BuildLocalitiesJob.dispatchNow({ indexBuildId: id, country })
    assertNotCancelled(id)
    await ClusterStreetsJob.dispatchNow({ indexBuildId: id, country, skipEmit: true, ...(payload.overtureRelease ? { overtureRelease: payload.overtureRelease } : {}) })
    assertNotCancelled(id)
    await BuildPostcodesJob.dispatchNow({ indexBuildId: id, country })
    assertNotCancelled(id)
    await BuildRangesJob.dispatchNow({ indexBuildId: id, country })
    assertNotCancelled(id)
    await BuildBusinessHousesJob.dispatchNow({ indexBuildId: id, country, ...(payload.overtureRelease ? { overtureRelease: payload.overtureRelease } : {}) })

    assertNotCancelled(id)
    const prior = parseSteps(loadBuild(id).steps)[country]?.addresses
    await markStep(build, country, 'addresses', 'running')
    try {
      const { skipped, addresses } = await buildCountryStore(loadBuild(id), country)
      await markStep(build, country, 'addresses', 'done')
      log.info(`[job] BuildCountryJob ${country}: Tier 2 store ${skipped && prior === 'done' ? 'current, kept' : 'built'} with ${addresses.toLocaleString()} addresses; country done in ${((performance.now() - started) / 1000).toFixed(0)} s`)
    }
    catch (error) {
      await markStep(build, country, 'addresses', 'failed')
      await failBuild(build, error)
      throw error
    }
    await reportProgress(id, 100, `${country} done`)
  },
})
