import type { NotificationPayload } from '@stacksjs/notifications'
import type { BatchMode } from '../Search/batch'
import { siteUrl } from '../Support/seo'

/** What a batch email says (#143). */
export interface BatchEndedFacts {
  id: string
  /** `search` geocodes each row, `verify` checks it (#142). */
  mode: BatchMode
  project: string
  rows: number
  processed: number
}

/** Where a team member sees the job, downloads its results and sees the webhook deliveries it caused. */
export function batchesUrl(id?: string): string {
  return `${siteUrl()}/dashboard/batches${id ? `#${encodeURIComponent(id)}` : ''}`
}

const count = (n: number): string => n.toLocaleString('en-US')

/**
 * A batch geocoding job finished. The email links to the job in the
 * dashboard, where a signed-in member downloads the results; the file itself
 * is never public.
 */
export function batchCompleted(facts: BatchEndedFacts & { matched: number }): NotificationPayload {
  const verify = facts.mode === 'verify'
  return {
    subject: `Batch ${facts.id} finished: ${count(facts.matched)} of ${count(facts.rows)} rows ${verify ? 'verified' : 'matched'}`,
    body: [
      verify
        ? `The batch verification job ${facts.id} in ${facts.project} finished. ${count(facts.matched)} of its ${count(facts.rows)} addresses were verified.`
        : `The batch geocoding job ${facts.id} in ${facts.project} finished. ${count(facts.matched)} of its ${count(facts.rows)} rows matched an address.`,
      `Download the results from the dashboard, or from GET /v1/batch/${facts.id}/results with a secret key of the project. They are kept for the retention period shown there, then deleted.`,
    ].join('\n\n'),
    action: { url: batchesUrl(facts.id), label: 'Download the results' },
    data: { ...facts },
  }
}

/** A batch geocoding job stopped for good; the rows it never ran went back to the allowance. */
export function batchFailed(facts: BatchEndedFacts & { refundedRows: number }): NotificationPayload {
  return {
    subject: `Batch ${facts.id} failed after ${count(facts.processed)} of ${count(facts.rows)} rows`,
    body: [
      `The batch ${facts.mode === 'verify' ? 'verification' : 'geocoding'} job ${facts.id} in ${facts.project} stopped after ${count(facts.processed)} of its ${count(facts.rows)} rows and will not be retried.`,
      `The ${count(facts.refundedRows)} rows it never ran went back to this month's allowance. The rows it did run are in its results file, and you can submit the rest as a new batch.`,
    ].join('\n\n'),
    action: { url: batchesUrl(facts.id), label: 'View the batch' },
    data: { ...facts },
  }
}
