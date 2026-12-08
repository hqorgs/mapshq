import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { reportBuild } from '../Data/BuildReport'
import { gateAndPublish } from '../Data/Publish'
import { releaseDir } from '../Search/release'
import IndexBuild from '../Models/IndexBuild'

export interface GateReleasePayload {
  indexBuildId: number
  /** The countries the build was asked for. */
  countries: string[]
  /** The release directory; the build's release under the artifacts path by default. */
  dir?: string
  /** Accept a failing release; recorded on the build, in gate.md and in latest.json. */
  override?: string
  golden?: boolean
  /** Run the coverage round trip (#43); default true. */
  coverage?: boolean
  upload?: boolean
}

/**
 * The release gate (#40) and publication (#39) for one assembled release:
 * manifest, count, structure, golden and coverage round-trip checks, then upload and
 * `latest.json` when it passes. app/Data/Publish.ts has the steps. However it
 * ends, the build's report is stored and mailed (#42).
 */
export default new Job({
  name: 'GateReleaseJob',
  description: 'Gate an assembled release and publish it when it passes',
  queue: 'builds',
  tries: 1,
  timeout: 6 * 60 * 60,

  async handle(payload: GateReleasePayload) {
    const build = IndexBuild.find(payload.indexBuildId)
    if (!build)
      throw new Error(`IndexBuild ${payload.indexBuildId} not found`)
    try {
      const { report, uploaded } = await gateAndPublish(payload.indexBuildId, {
        dir: payload.dir ?? releaseDir(String(build.release)),
        countries: payload.countries,
        override: payload.override,
        golden: payload.golden,
        coverage: payload.coverage,
        upload: payload.upload,
      })
      log.info(`[job] GateReleaseJob ${report.release}: ${report.passed ? 'passed' : report.override ? 'failed, accepted by override' : 'failed'}${uploaded ? ', published' : ''}; ${report.failures.length} failures, ${report.warnings.length} warnings`)
      return report
    }
    finally {
      // Passed, kept for approval or failed: the build has stopped, so it gets its report (#42).
      await reportBuild(payload.indexBuildId)
    }
  },
})
