/**
 * The capacity reading of the box this runs on (#98), as `buddy maps:capacity`
 * prints it and the quarterly review mails it.
 */

import type { NotificationPayload } from '@stacksjs/notifications'
import type { CapacitySnapshot } from './capacity'
import { config } from '@stacksjs/config'
import { windowStart } from '../Billing/request-stats'
import { readPointer } from '../Search/release'
import { sloSettings, suggestLatency } from '../Slo/slo'
import { collectCapacitySnapshot, formatCapacityMarkdown } from './capacity'

export interface CapacityReadingOptions {
  /** Defaults to `config/search-engine.ts`. */
  typesenseUrl?: string
  typesenseApiKey?: string
  /** How far back to read suggest latency. */
  hours?: number
}

export function readCapacity(options: CapacityReadingOptions = {}): Promise<CapacitySnapshot> {
  const ts = config.searchEngine?.typesense
  const defaultUrl = ts?.host ? `${ts.protocol || 'http'}://${ts.host}:${ts.port || 8108}` : undefined
  return collectCapacitySnapshot({
    artifactsPath: config.mapshq.artifacts.path,
    storePath: readPointer()?.dir ?? config.mapshq.store.path,
    typesenseUrl: options.typesenseUrl || defaultUrl,
    typesenseApiKey: options.typesenseApiKey || ts?.apiKey || undefined,
    suggest: async () => {
      const to = new Date()
      const from = new Date(to.getTime() - (options.hours ?? 24) * 3_600_000)
      const latency = await suggestLatency(windowStart(from), windowStart(to))
      return { ...latency, budgetMs: sloSettings().suggestP95Ms }
    },
  })
}

/** The quarterly review: what to check, above the live reading. */
export function capacityReviewMail(snapshot: CapacitySnapshot): NotificationPayload {
  const reached = snapshot.triggers.filter(t => t.level === 'action')
  const unknown = snapshot.triggers.filter(t => t.level === 'unknown')
  return {
    subject: `MapsHQ capacity review: ${reached.length ? `${reached.length} scaling trigger${reached.length === 1 ? '' : 's'} reached` : 'no scaling trigger reached'}`,
    body: [
      'The quarterly capacity and cost review is due (docs/operations/capacity-and-cost.md).',
      [
        '- Take the month\'s cost from the AWS bill by tag, and Cloudflare\'s, and replace the estimates.',
        '- Compare the reading below with the last review, and the memory with ADR 0001\'s budget.',
        '- For each trigger reached, plan the next step the document names.',
        ...(unknown.length ? [`- Find out why these could not be read: ${unknown.map(t => t.id).join(', ')}.`] : []),
      ].join('\n'),
      formatCapacityMarkdown(snapshot),
    ].join('\n\n'),
    data: { reached: reached.map(t => t.id), unknown: unknown.map(t => t.id) },
  }
}
