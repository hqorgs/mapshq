import { rmSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { assertNotCancelled, buildDir, failBuild, loadBuild, markStep, reportProgress } from '../Data/BuildProgress'
import { conflateReportFile } from '../Data/Conflation'
import { currentStreetGaps, findStreetGaps, stageStreetGaps } from '../Data/StreetGaps'
import { ensureStagedRanges, fetchTigerLayer } from '../Data/TigerStaging'
import DataSource from '../Models/DataSource'
import { INGESTED_STATUSES } from './StageSourceJob'

export interface StageStreetGapsPayload {
  indexBuildId: number
  country: string
}

/**
 * The streets no address point names (#270, app/Data/StreetGaps.ts), after a
 * country's address sources are staged and before they are conflated. Only the
 * United States have a source for them; every other country passes at once.
 * Kept when the staged addresses and the ranges are the ones they came from.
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
    if (country !== 'US')
      return
    const build = loadBuild(payload.indexBuildId)
    const id = build.id as number
    const dir = buildDir(build.release as string)

    await markStep(build, country, 'staging', 'running')
    try {
      const vintage = await ensureStagedRanges(build, country, 20)
      assertNotCancelled(id)
      const kept = await currentStreetGaps(dir, vintage)
      if (!kept)
        await reportProgress(id, 28, `staging ${country}: finding streets without addresses`)
      const gaps = kept ?? await findStreetGaps({ buildDir: dir, vintage, places: (await fetchTigerLayer(id, 'PLACE')).files })
      // Conflation keeps what it made while its report is there: these rows are new to it.
      if (!kept)
        rmSync(conflateReportFile(dir, country), { force: true })
      const sources = DataSource.all()
      const staged = await stageStreetGaps({
        buildDir: dir,
        vintage,
        changed: !kept,
        blockedSlugs: sources.filter(s => !(INGESTED_STATUSES as readonly string[]).includes(s.status as string)).map(s => s.slug as string),
        knownSlugs: new Set(sources.map(s => s.slug as string)),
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
