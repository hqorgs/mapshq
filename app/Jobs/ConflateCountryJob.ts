import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { buildDir, enterStatus, failBuild, loadBuild, markStep, reportProgress } from '../Data/BuildProgress'
import { assertNoBuildCollisions, conflateCountry } from '../Data/Conflation'
import { sourceTable } from '../Data/SourcePriority'
import DataSource from '../Models/DataSource'

export interface ConflateCountryPayload {
  indexBuildId: number
  country: string
}

/**
 * Conflates one country's staged rows into one deduplicated address set
 * with stable street ids (#33), then checks the street ids of every
 * conflated country of the build for collisions. A conflated country is
 * skipped on rerun.
 */
export default new Job({
  name: 'ConflateCountryJob',
  description: 'Deduplicate one country across sources and assign stable street ids',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 4 * 60 * 60,

  async handle(payload: ConflateCountryPayload) {
    const build = loadBuild(payload.indexBuildId)
    const country = payload.country.toUpperCase()
    const dir = buildDir(build.release as string)
    const sources = sourceTable(DataSource.all().map(s => ({ slug: s.slug as string, provider: s.provider as string })))

    await enterStatus(build, 'conflating')
    await markStep(build, country, 'conflating', 'running')
    try {
      const { report, skipped } = await conflateCountry({
        buildDir: dir,
        country,
        sources,
        onProgress: (percent, message) => reportProgress(build.id as number, percent, `conflating ${message}`),
      })
      const streets = await assertNoBuildCollisions(dir)
      await markStep(build, country, 'conflating', 'done')
      const pairs = report.pairs.slice(0, 10).map(p => `${p.kept} kept over ${p.removed}: ${p.rows.toLocaleString()}`).join('; ')
      log.info(`[job] ConflateCountryJob ${country}${skipped ? ' (already conflated, skipped)' : ''}: ${report.rowsIn.toLocaleString()} rows, ${report.duplicatesRemoved.toLocaleString()} duplicates removed (${(report.duplicateRate * 100).toFixed(2)}%), ${report.ambiguous.toLocaleString()} ambiguous kept, ${report.addresses.toLocaleString()} addresses${report.streetOnly ? ` and ${report.streetOnly.toLocaleString()} street-only rows` : ''} on ${report.streets.toLocaleString()} streets; ${streets.toLocaleString()} street ids in the build, no collision${pairs ? `; ${pairs}` : ''}`)
    }
    catch (error) {
      await markStep(build, country, 'conflating', 'failed')
      await failBuild(build, error)
      throw error
    }
  },
})
