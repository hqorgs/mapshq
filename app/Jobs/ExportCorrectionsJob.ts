import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { exportAcceptedCorrections } from '../Data/Corrections'

/**
 * Exports accepted address corrections as the highest-priority
 * `mapshq-corrections` build overlay file read by conflation (#152).
 */
export default new Job({
  name: 'ExportCorrectionsJob',
  description: 'Export accepted address corrections as a staged build overlay',
  queue: 'builds',
  tries: 1,
  timeout: 15 * 60,

  async handle(payload: { outPath: string, country?: string, release?: string }) {
    const result = await exportAcceptedCorrections(payload)
    log.info(`[job] ExportCorrectionsJob wrote ${result.rows} accepted correction(s) to ${result.path} (source=${result.source})`)
  },
})
