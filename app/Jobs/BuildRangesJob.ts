import { rmSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { path } from '@stacksjs/path'
import { Job } from '@stacksjs/queue'
import { assertNotCancelled, buildConfig, buildDir, failBuild, loadBuild, markStep, reportProgress } from '../Data/BuildProgress'
import { attachSourceReleases } from '../Data/Orchestration'
import { downloadTigerLayer, tigerCacheDir } from '../Data/sources/tiger'
import { tigerSourceRelease } from '../Data/TigerRelease'
import { currentTigerRanges, joinTigerRanges, stageTigerRanges, tigerDir } from '../Data/TigerRanges'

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
    const id = build.id as number
    const country = payload.country.toUpperCase()

    await markStep(build, country, 'ranges', 'running')
    try {
      if (country === 'US') {
        const dir = buildDir(build.release as string)
        const vintage = buildConfig().tigerVintage
        await attachSourceReleases(id, [await tigerSourceRelease(vintage)])
        const current = await currentTigerRanges(dir, vintage)
        if (!current.staged) {
          rmSync(tigerDir(dir), { recursive: true, force: true })
          const root = buildConfig().dir
          const downloads = await downloadTigerLayer({
            vintage,
            layer: 'ADDRFEAT',
            states: [],
            dir: tigerCacheDir(root.startsWith('/') ? root : path.projectPath(root), vintage, 'ADDRFEAT'),
            onProgress: (done, total) => reportProgress(id, 80, `ranges ${country}: ${done} of ${total} county files`),
          })
          for (const file of downloads.older)
            log.warn(`TIGER ${vintage}: the server refuses county ${file.code}, so its ${file.vintage} file is used`)
          await attachSourceReleases(id, await Promise.all([...new Set(downloads.older.map(file => file.vintage))].map(tigerSourceRelease)))
          assertNotCancelled(id)
          await stageTigerRanges({
            buildDir: dir,
            vintage,
            files: downloads.files.map(file => ({ county: file.code, path: file.path })),
            onProgress: (_fraction, message) => reportProgress(id, 84, `ranges ${country}: ${message}`),
          })
        }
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
