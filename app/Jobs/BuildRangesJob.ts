import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { buildDir, failBuild, loadBuild, markStep } from '../Data/BuildProgress'
import { currentTigerRanges, joinTigerRanges } from '../Data/TigerRanges'
import { ensureStagedRanges } from '../Data/TigerStaging'

export interface BuildRangesPayload {
  indexBuildId: number
  country: string
}

/** The share of a state's ranges that should find their street (#28). */
const RANGES_WANTED = 0.95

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
        const { byPlace } = join
        log.info(`[job] BuildRangesJob ${country}: ${byPlace.joined.toLocaleString()} of those were found by their place, and ${byPlace.conflicted.toLocaleString()} of the ${byPlace.withPoints.toLocaleString()} with address points conflict (${join.conflicted.toLocaleString()} of ${join.withPoints.toLocaleString()} overall)`)
        const short = Object.entries(join.states).filter(([, s]) => s.joinable > 0 && s.joinRate < RANGES_WANTED).sort(([, a], [, b]) => a.joinRate - b.joinRate)
        log.info(`[job] BuildRangesJob ${country}: ranges in ${Object.keys(join.states).length} states and territories; under ${RANGES_WANTED * 100}% joined: ${short.map(([state, s]) => `${state} ${(s.joinRate * 100).toFixed(1)}%`).join(', ') || 'none'}`)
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
