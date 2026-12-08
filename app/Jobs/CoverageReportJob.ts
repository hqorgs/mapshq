import type { CoverageQaReport } from '../Coverage/qa'
import type { CoverageRerun } from '../Coverage/rerun'
import { Job } from '@stacksjs/queue'
import { rerunCoverage } from '../Coverage/rerun'

export type CoverageReportPayload = CoverageRerun

/**
 * Reruns the coverage round trip (#43) of an assembled release on the builds
 * queue; app/Coverage/rerun.ts has the details. `buddy maps:coverage` runs the
 * same thing in the foreground.
 */
export default new Job({
  name: 'CoverageReportJob',
  description: 'Round-trip sampled records of a release through suggest and report coverage per country',
  queue: 'builds',
  tries: 1,
  timeout: 4 * 60 * 60,

  async handle(payload: CoverageReportPayload): Promise<CoverageQaReport> {
    return (await rerunCoverage(payload)).report
  },
})
