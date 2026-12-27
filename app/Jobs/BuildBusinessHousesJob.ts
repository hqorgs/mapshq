import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { buildConfig, buildDir, failBuild, loadBuild, markStep, sourceCacheDir } from '../Data/BuildProgress'
import { AGREEING_M, buildBusinessHouses, businessesAgree, businessSourceRelease, clearedRelease } from '../Data/BusinessHouses'
import { FOOD_REGISTER_COUNTRIES, FOOD_REGISTER_SOURCE, FOOD_REGISTER_URL, prepareFoodRegister } from '../Data/FoodRegister'
import { attachSourceReleases } from '../Data/Orchestration'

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
    const { businessConfidence, foodRegisterVersion } = buildConfig()
    const overtureRelease = payload.overtureRelease ?? buildConfig().overtureRelease

    await markStep(build, country, 'businesses', 'running')
    try {
      const releaseId = await businessSourceRelease(country, overtureRelease)
      if (releaseId === null) {
        log.info(`[job] BuildBusinessHousesJob ${country}: no places source cleared for ingest`)
      }
      else {
        const registerId = FOOD_REGISTER_COUNTRIES.has(country) ? await clearedRelease(FOOD_REGISTER_SOURCE, foodRegisterVersion, FOOD_REGISTER_URL) : null
        await attachSourceReleases(build.id as number, registerId === null ? [releaseId] : [releaseId, registerId])
        const register = registerId === null
          ? undefined
          : { file: await prepareFoodRegister({ version: foodRegisterVersion, dir: sourceCacheDir('food-register', foodRegisterVersion) }), slug: FOOD_REGISTER_SOURCE, version: foodRegisterVersion }
        const { skipped, report } = await buildBusinessHouses({ buildDir: buildDir(build.release as string), country, overtureRelease, minConfidence: businessConfidence, ...register ? { register } : {} })
        const share = report.compared ? `${(100 * report.agreeing / report.compared).toFixed(1)}% of ${report.compared.toLocaleString()} known houses within ${AGREEING_M} m of the register` : 'no register to compare with'
        log.info(`[job] BuildBusinessHousesJob ${country}${skipped ? ' (current, kept)' : ''}: ${report.houses.toLocaleString()} houses from ${report.read.toLocaleString()} businesses, ${report.onStreet.toLocaleString()} of them on a known street; ${share}${businessesAgree(report) ? '' : ', too few, so none are used'}; ${((performance.now() - started) / 1000).toFixed(1)} s`)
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
