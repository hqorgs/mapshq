import type { NotificationPayload } from '@stacksjs/notifications'
import type { TypesenseMemoryEvaluation } from '../Support/typesenseMemory'

/**
 * Formats the Typesense memory alert routed to ops email (CommsHQ), Discord
 * and BugHQ (#96).
 */
export function typesenseMemoryAlertPayload(evaluation: TypesenseMemoryEvaluation): NotificationPayload {
  const level = evaluation.severity === 'critical' ? 'CRITICAL' : evaluation.severity === 'warning' ? 'WARNING' : 'OK'
  const index = evaluation.limitMiB === null
    ? `${evaluation.anonMiB} MiB, no limit set`
    : `${evaluation.anonMiB} / ${evaluation.limitMiB} MiB of memoryHigh (${evaluation.percentUsed}%)`
  return {
    subject: `[MapsHQ ${level}] Typesense memory: ${evaluation.reasons.join('; ') || 'healthy'}`,
    body: [
      evaluation.summary,
      '',
      `Index memory: ${index}. Page cache: ${evaluation.fileMiB} MiB (reclaimable, not counted).`,
      `Stalled on memory: ${evaluation.stalledPercent}% of the last five minutes. memory.high reached ${evaluation.highEvents} times since Typesense started.`,
      'Thresholds: index memory 80% warning, 90% critical; stalls 5% warning, 20% critical.',
      'Runbook: docs/runbooks/alerts.md#typesense-memory',
    ].join('\n'),
    data: {
      kind: 'typesense_memory_alert',
      severity: evaluation.severity,
      anonMiB: evaluation.anonMiB,
      fileMiB: evaluation.fileMiB,
      limitMiB: evaluation.limitMiB,
      percentUsed: evaluation.percentUsed,
      stalledPercent: evaluation.stalledPercent,
      highEvents: evaluation.highEvents,
    },
  }
}
