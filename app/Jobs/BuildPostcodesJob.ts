import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { coverageLevel } from '../Coverage/level'
import { buildDir, failBuild, loadBuild, markStep } from '../Data/BuildProgress'
import { buildCountryPostcodes } from '../Data/Postcodes'
import CountryCoverage from '../Models/CountryCoverage'

export interface BuildPostcodesPayload {
  indexBuildId: number
  country: string
}

/**
 * Builds one country's postcode areas (Tier 1 documents) and unit postcodes
 * (for its Tier 2 store) from its conflated addresses (#30), and records the
 * count on the country's `CountryCoverage` row: units where the country has
 * them, areas otherwise. The count can change the row's level: a country with
 * postcodes but no streets is `postcode` (#128).
 */
export default new Job({
  name: 'BuildPostcodesJob',
  description: 'Build the postcode areas and unit postcodes of one country',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 60 * 60,

  async handle(payload: BuildPostcodesPayload) {
    const started = performance.now()
    const build = loadBuild(payload.indexBuildId)
    const country = payload.country.toUpperCase()
    await markStep(build, country, 'postcodes', 'running')
    try {
      const { report, skipped } = await buildCountryPostcodes({ buildDir: buildDir(build.release as string), country })
      await markStep(build, country, 'postcodes', 'done')
      const invalid = report.invalidCodes ? `; ${report.invalidCodes.toLocaleString()} values on ${report.invalidAddresses.toLocaleString()} addresses are not ${country} postcodes and were left out` : ''
      log.info(`[job] BuildPostcodesJob ${country}${skipped ? ' (already built, skipped)' : ''}: ${report.level} level, ${report.areas.toLocaleString()} areas, ${report.units.toLocaleString()} unit postcodes over ${report.addresses.toLocaleString()} addresses${report.sourceUnits ? ` (${report.sourceUnits.toLocaleString()} units from a postcode source, with no addresses)` : ''}${invalid} in ${((performance.now() - started) / 1000).toFixed(1)} s`)
      const coverage = CountryCoverage.where('index_build_id', build.id).where('country', country).first()
      if (coverage) {
        const postcodes = report.level === 'unit' ? report.units : report.areas
        const level = coverageLevel(country, { addressPoints: Number(coverage.addressPoints ?? 0), interpolated: Number(coverage.interpolated ?? 0), streets: Number(coverage.streets ?? 0), postcodes, places: Number(coverage.places ?? 0) })
        await coverage.update({ postcodes, level })
      }
    }
    catch (error) {
      await markStep(build, country, 'postcodes', 'failed')
      await failBuild(build, error)
      throw error
    }
  },
})
