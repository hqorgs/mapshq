import type { NotificationPayload } from '@stacksjs/notifications'
import { siteUrl } from '../Support/seo'

/** What a batch email says (#143). */
export interface BatchEndedFacts {
  id: string
  project: string
  rows: number
  processed: number
}

/** Where a team member sees the job, its download and the webhook deliveries it caused. */
export function batchesUrl(): string {
  return `${siteUrl()}/dashboard/batches`
}

const count = (n: number): string => n.toLocaleString('en-US')

/**
 * A batch geocoding job finished. The results download needs a secret key, so
 * the email links to the dashboard, which explains how to fetch them, rather
 * than to the file itself.
 */
export function batchCompleted(facts: BatchEndedFacts & { matched: number }): NotificationPayload {
  return {
    subject: `Batch ${facts.id} finished: ${count(facts.matched)} of ${count(facts.rows)} rows matched`,
    body: [
      `The batch geocoding job ${facts.id} in ${facts.project} finished. ${count(facts.matched)} of its ${count(facts.rows)} rows matched an address.`,
      `Download the results from GET /v1/batch/${facts.id}/results with a secret key of the project. They are kept for the retention period shown in the dashboard, then deleted.`,
    ].join('\n\n'),
    action: { url: batchesUrl(), label: 'View the batch' },
    data: { ...facts },
  }
}

/** A batch geocoding job stopped for good; the rows it never ran went back to the allowance. */
export function batchFailed(facts: BatchEndedFacts & { refundedRows: number }): NotificationPayload {
  return {
    subject: `Batch ${facts.id} failed after ${count(facts.processed)} of ${count(facts.rows)} rows`,
    body: [
      `The batch geocoding job ${facts.id} in ${facts.project} stopped after ${count(facts.processed)} of its ${count(facts.rows)} rows and will not be retried.`,
      `The ${count(facts.refundedRows)} rows it never ran went back to this month's allowance. The rows it did run are in its results file, and you can submit the rest as a new batch.`,
    ].join('\n\n'),
    action: { url: batchesUrl(), label: 'View the batch' },
    data: { ...facts },
  }
}
