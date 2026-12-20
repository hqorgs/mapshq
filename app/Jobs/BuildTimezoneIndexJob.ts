import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { buildConfig, buildDir } from '../Data/BuildProgress'
import { buildTimezoneIndex, TIMEZONE_BOUNDARY_VERSION } from '../Data/Timezones'

export interface BuildTimezoneIndexPayload {
  /** The build release whose directory gets `timezones.sqlite`. */
  release: string
  /** Write here instead of the release's build directory (a sample release). */
  outDir?: string
  /** The timezone-boundary-builder release, default `TIMEZONE_BOUNDARY_VERSION`. */
  version?: string
}

/**
 * Builds the timezone index of a release (#154, app/Data/Timezones.ts): the
 * boundary download, kept between builds in `<build dir>/sources/timezones`,
 * turned into `timezones.sqlite` next to the release's other artifacts. It
 * covers the whole Earth, so it is one step per release, not per country.
 */
export default new Job({
  name: 'BuildTimezoneIndexJob',
  description: 'Build the timezone index of a release',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 30 * 60,

  async handle(payload: BuildTimezoneIndexPayload) {
    const started = performance.now()
    const report = await buildTimezoneIndex({
      outDir: payload.outDir ?? buildDir(payload.release),
      cacheDir: join(buildConfig().dir, 'sources', 'timezones'),
      version: payload.version ?? TIMEZONE_BOUNDARY_VERSION,
    })
    log.info(`[job] BuildTimezoneIndexJob ${payload.release}: ${report.zones} zones, ${report.polygons.toLocaleString()} polygons, ${report.vertices.toLocaleString()} vertices from timezone-boundary-builder ${report.version}, ${(report.bytes / 1e6).toFixed(1)} MB in ${report.file} in ${((performance.now() - started) / 1000).toFixed(1)} s`)
    return report
  },
})
