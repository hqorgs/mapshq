import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { buildConfig, buildDir, failBuild, loadBuild, markStep, sourceCacheDir } from '../Data/BuildProgress'
import { AGREEING_M, buildBusinessHouses, businessesAgree, businessSourceRelease, clearedRelease } from '../Data/BusinessHouses'
import { HOUSE_REGISTERS } from '../Data/HouseRegisters'
import { attachSourceReleases } from '../Data/Orchestration'
import { roadExtentsOf } from '../Data/RoadExtents'

export interface BuildBusinessHousesPayload {
  indexBuildId: number
  country: string
  /** The Overture release to read; the pinned one without it. */
  overtureRelease?: string
}

/**
 * The house numbers of one country's businesses (#322, app/Data/BusinessHouses.ts),
 * for streets no register has houses on: after clustering, which gives streets
 * their ids, and before the address store. A country whose places source is
 * not cleared for ingest passes the step at once.
 */
export default new Job({
  name: 'BuildBusinessHousesJob',
  description: 'Attach business addresses to the streets of one country',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 4 * 60 * 60,

  async handle(payload: BuildBusinessHousesPayload) {
    const started = performance.now()
    const build = loadBuild(payload.indexBuildId)
    const country = payload.country.toUpperCase()
    const overtureRelease = payload.overtureRelease ?? buildConfig().overtureRelease

    await markStep(build, country, 'businesses', 'running')
    try {
      const releaseId = await businessSourceRelease(country, overtureRelease)
      if (releaseId === null) {
        log.info(`[job] BuildBusinessHousesJob ${country}: no places source cleared for ingest`)
      }
      else {
        const list = HOUSE_REGISTERS[country]
        const version = list?.version() ?? ''
        const registerId = list ? await clearedRelease(list.slug, version, list.url) : null
        await attachSourceReleases(build.id as number, registerId === null ? [releaseId] : [releaseId, registerId])
        const register = !list || registerId === null
          ? undefined
          : { file: await list.prepare({ version, dir: sourceCacheDir(list.name, version) }), slug: list.slug, version }
        const extents = await roadExtentsOf(country)
        const { skipped, report } = await buildBusinessHouses({ buildDir: buildDir(build.release as string), country, overtureRelease, ...register ? { register } : {}, ...extents ? { extents } : {} })
        const share = (compared: number, agreeing: number): string => compared ? `${(100 * agreeing / compared).toFixed(1)}% of ${compared.toLocaleString()} known houses within ${AGREEING_M} m of the register${businessesAgree({ compared, agreeing }) ? '' : ', too few, so none are used'}` : 'no register to compare with'
        const listed = register ? `; ${report.registerHouses.toLocaleString()} from ${register.slug}, ${share(report.registerCompared, report.registerAgreeing)}${report.givenByBoth ? `; ${(100 * (report.bothAgreeing ?? 0) / report.givenByBoth).toFixed(1)}% of ${report.givenByBoth.toLocaleString()} houses businesses give too within ${AGREEING_M} m` : ''}` : ''
        log.info(`[job] BuildBusinessHousesJob ${country}${skipped ? ' (current, kept)' : ''}: ${report.houses.toLocaleString()} houses from ${report.read.toLocaleString()} businesses, ${report.onStreet.toLocaleString()} of them on a known street; ${share(report.compared, report.agreeing)}${listed}${report.gapHouses ? `; ${report.gapHouses.toLocaleString()} on streets of the register, in ${report.gapAreas.toLocaleString()} areas where it has gaps` : ''}; ${((performance.now() - started) / 1000).toFixed(1)} s`)
      }
      await markStep(build, country, 'businesses', 'done')
    }
    catch (error) {
      await markStep(build, country, 'businesses', 'failed')
      await failBuild(build, error)
      throw error
    }
  },
})
