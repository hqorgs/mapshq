import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { buildDir, failBuild, loadBuild, markStep } from '../Data/BuildProgress'
import { currentTigerRanges, joinTigerRanges } from '../Data/TigerRanges'
import { ensureStagedRanges } from '../Data/TigerStaging'

export interface BuildRangesPayload {
  indexBuildId: number
  country: string
}

/**
 * The address ranges of one country (#28, app/Data/TigerRanges.ts), between
 * clustering and the address store. Only the United States have a range
 * source; every other country passes the step at once. Ranges staged from the
 * same vintage are kept, and joined again only when the addresses changed.
 */
export default new Job({
  name: 'BuildRangesJob',
  description: 'Join address ranges to the streets of one country',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 4 * 60 * 60,

  async handle(payload: BuildRangesPayload) {
    const started = performance.now()
    const build = loadBuild(payload.indexBuildId)
    const country = payload.country.toUpperCase()

    await markStep(build, country, 'ranges', 'running')
    try {
      if (country === 'US') {
        const dir = buildDir(build.release as string)
        // Staged already when the streets without addresses were found from them (#270).
        const vintage = await ensureStagedRanges(build, country, 80)
        const current = await currentTigerRanges(dir, vintage)
        const join = current.joined ? current.report!.join! : (await joinTigerRanges(dir)).join!
        log.info(`[job] BuildRangesJob ${country}${current.joined ? ' (current, kept)' : ''}: ${join.joined.toLocaleString()} of ${join.joinable.toLocaleString()} ranges joined (${(join.joinRate * 100).toFixed(1)}%), ${join.conflicted.toLocaleString()} in conflict, ${join.served.toLocaleString()} for the address store in ${((performance.now() - started) / 1000).toFixed(1)} s`)
      }
      await markStep(build, country, 'ranges', 'done')
    }
    catch (error) {
      await markStep(build, country, 'ranges', 'failed')
      await failBuild(build, error)
      throw error
    }
  },
})
