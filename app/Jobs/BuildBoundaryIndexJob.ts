import type { BoundaryIndexReport } from '../Data/Boundaries'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { buildBoundaryIndex } from '../Data/Boundaries'
import { buildConfig, buildDir } from '../Data/BuildProgress'

export interface BuildBoundaryIndexPayload {
  /** The build release whose directory gets `boundaries.sqlite`. */
  release: string
  /** Write here instead of the release's build directory (a sample release). */
  outDir?: string
  /** The Overture release to read, default the pinned one. */
  overture?: string
  /** Countries to cover, default the launch countries. */
  countries?: string[]
}

/** One line per country: the levels it has and how many divisions at each. */
export function coverageLines(report: BoundaryIndexReport): string[] {
  return Object.entries(report.coverage)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([country, levels]) => `${country} ${Object.entries(levels).map(([level, n]) => `${level} ${n}`).join(', ')}`)
}

/**
 * Builds the boundary index of a release (#155, app/Data/Boundaries.ts):
 * the launch countries' Overture division areas, staged once per Overture
 * release into `<build dir>/sources/boundaries`, turned into
 * `boundaries.sqlite` next to the release's other artifacts. One step per
 * release, covering every country.
 */
export default new Job({
  name: 'BuildBoundaryIndexJob',
  description: 'Build the boundary index of a release',
  queue: 'builds',
  tries: 2,
  backoff: [60],
  timeout: 60 * 60,

  async handle(payload: BuildBoundaryIndexPayload) {
    const started = performance.now()
    const report = await buildBoundaryIndex({
      outDir: payload.outDir ?? buildDir(payload.release),
      cacheDir: join(buildConfig().dir, 'sources', 'boundaries'),
      release: payload.overture ?? buildConfig().overtureRelease,
      countries: payload.countries ?? config.mapshq.countries,
    })
    log.info(`[job] BuildBoundaryIndexJob ${payload.release}: ${report.divisions.toLocaleString()} divisions, ${report.polygons.toLocaleString()} polygons, ${report.vertices.toLocaleString()} vertices from Overture ${report.version}, ${(report.bytes / 1e6).toFixed(1)} MB in ${report.file} in ${((performance.now() - started) / 1000).toFixed(1)} s`)
    for (const line of coverageLines(report))
      log.info(`[job] BuildBoundaryIndexJob levels: ${line}`)
    return report
  },
})
