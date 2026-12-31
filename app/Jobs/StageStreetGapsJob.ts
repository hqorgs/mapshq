import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { assertNotCancelled, buildConfig, buildDir, failBuild, loadBuild, markStep, reportProgress, sourceCacheDir } from '../Data/BuildProgress'
import { businessSourceRelease, clearedRelease } from '../Data/BusinessHouses'
import { conflateReportFile } from '../Data/Conflation'
import { geonamesSourceFor } from '../Data/GeoNames'
import { findHamlets, hasHamlets, stageHamlets } from '../Data/Hamlets'
import { HOUSE_REGISTERS } from '../Data/HouseRegisters'
import { attachSourceReleases } from '../Data/Orchestration'
import { currentStreetGaps, findStreetGaps, stageStreetGaps } from '../Data/StreetGaps'
import { ensureStagedRanges, fetchTigerLayer } from '../Data/TigerStaging'
import { currentUnlistedStreets, findUnlistedStreets, hasUnlistedStreets, stageUnlistedStreets, unlistedSourceSlug } from '../Data/UnlistedStreets'
import DataSource from '../Models/DataSource'
import { INGESTED_STATUSES } from './StageSourceJob'

export interface StageStreetGapsPayload {
  indexBuildId: number
  country: string
  /** The Overture release whose places name streets; the pinned one without it. */
  overtureRelease?: string
}

/**
 * The streets no address point names (#270, app/Data/StreetGaps.ts), after a
 * country's address sources are staged and before they are conflated. The
 * United States take them from the Census, Mexico from its directory of
 * businesses and some countries from Overture's places (#389, #390,
 * app/Data/UnlistedStreets.ts), Germany and Sweden the hamlets of
 * Bavaria and Sweden from GeoNames (#486, #487, app/Data/Hamlets.ts); every other country passes at once.
 * Kept when the staged addresses and the source are the ones they came from.
 */
export default new Job({
  name: 'StageStreetGapsJob',
  description: 'Stage the streets of one country that no address point names',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 4 * 60 * 60,

  async handle(payload: StageStreetGapsPayload) {
    const country = payload.country.toUpperCase()
    if (country !== 'US' && !hasUnlistedStreets(country) && !hasHamlets(country))
      return
    const build = loadBuild(payload.indexBuildId)
    const id = build.id as number
    const dir = buildDir(build.release as string)

    await markStep(build, country, 'staging', 'running')
    try {
      const sources = DataSource.all()
      const cleared = {
        blockedSlugs: sources.filter(s => !(INGESTED_STATUSES as readonly string[]).includes(s.status as string)).map(s => s.slug as string),
        knownSlugs: new Set(sources.map(s => s.slug as string)),
      }
      if (hasUnlistedStreets(country)) {
        const directory = country === 'MX' ? HOUSE_REGISTERS.MX : undefined
        const version = directory?.version() ?? payload.overtureRelease ?? buildConfig().overtureRelease
        const slug = unlistedSourceSlug(country)
        const release = directory ? await clearedRelease(slug, version, directory.url) : await businessSourceRelease(country, version)
        if (release === null) {
          log.info(`[job] StageStreetGapsJob ${country}: ${slug} is not cleared for ingest`)
        }
        else {
          await attachSourceReleases(id, [release])
          await reportProgress(id, 28, `staging ${country}: finding streets without addresses`)
          const options = { buildDir: dir, country, version, ...(directory ? { businesses: await directory.prepare({ version, dir: sourceCacheDir(directory.name, version) }) } : {}) }
          assertNotCancelled(id)
          const kept = await currentUnlistedStreets(options)
          const found = kept ?? await findUnlistedStreets(options)
          if (!kept)
            rmSync(conflateReportFile(dir, country), { force: true })
          const staged = await stageUnlistedStreets({ buildDir: dir, country, version, changed: !kept, ...cleared })
          log.info(`[job] StageStreetGapsJob ${country}${kept ? ' (current, kept)' : ''}: ${found.streets.toLocaleString()} streets with ${found.gained.toLocaleString()} houses of ${slug} have no address; ${found.unknown.toLocaleString()} of ${found.houses.toLocaleString()} houses are on no street of that name nearby, ${found.writtenOtherwise.toLocaleString()} of them on one written otherwise; ${staged.rowsStaged.toLocaleString()} rows staged`)
        }
        await markStep(build, country, 'staging', 'done')
        return
      }
      if (hasHamlets(country)) {
        const approved = new Set([...cleared.knownSlugs].filter(slug => !cleared.blockedSlugs.includes(slug)))
        if (geonamesSourceFor(country, approved) !== `geonames-${country.toLowerCase()}`) {
          log.info(`[job] StageStreetGapsJob ${country}: GeoNames is not cleared for ingest`)
        }
        else {
          await reportProgress(id, 28, `staging ${country}: finding hamlets without a street`)
          const { report, changed } = await findHamlets({ buildDir: dir, country, cacheDir: join(buildConfig().dir, 'sources', 'geonames') })
          if (changed)
            rmSync(conflateReportFile(dir, country), { force: true })
          const staged = await stageHamlets({ buildDir: dir, country, version: report.version, changed, ...cleared })
          log.info(`[job] StageStreetGapsJob ${country}${changed ? '' : ' (current, kept)'}: ${report.added.toLocaleString()} of ${report.hamlets.toLocaleString()} hamlets have no street; ${staged.rowsStaged.toLocaleString()} rows staged`)
        }
        await markStep(build, country, 'staging', 'done')
        return
      }
      const vintage = await ensureStagedRanges(build, country, 20)
      assertNotCancelled(id)
      const kept = await currentStreetGaps(dir, vintage)
      if (!kept)
        await reportProgress(id, 28, `staging ${country}: finding streets without addresses`)
      const gaps = kept ?? await findStreetGaps({ buildDir: dir, vintage, places: (await fetchTigerLayer(id, 'PLACE')).files })
      // Conflation keeps what it made while its report is there: these rows are new to it.
      if (!kept)
        rmSync(conflateReportFile(dir, country), { force: true })
      const staged = await stageStreetGaps({
        buildDir: dir,
        vintage,
        changed: !kept,
        ...cleared,
      })
      await markStep(build, country, 'staging', 'done')
      log.info(`[job] StageStreetGapsJob ${country}${kept ? ' (current, kept)' : ''}: ${gaps.gaps.toLocaleString()} of ${gaps.edges.toLocaleString()} named Census edges are on streets no address names, ${gaps.placed.toLocaleString()} of them in a municipality; ${staged.rowsStaged.toLocaleString()} staged in ${gaps.seconds} s`)
    }
    catch (error) {
      await markStep(build, country, 'staging', 'failed')
      await failBuild(build, error)
      throw error
    }
  },
})
