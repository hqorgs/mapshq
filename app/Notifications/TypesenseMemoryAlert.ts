import type { NotificationPayload } from '@stacksjs/notifications'
import type { TypesenseMemoryEvaluation } from '../Support/typesenseMemory'

/**
 * Formats an alert notification routed to ops email (CommsHQ) and BugHQ when
 * Typesense resident memory crosses its warning or critical budget ratio (#96).
 */
export function typesenseMemoryAlertPayload(evaluation: TypesenseMemoryEvaluation): NotificationPayload {
  const level = evaluation.severity === 'critical' ? 'CRITICAL' : 'WARNING'
  return {
    subject: `[MapsHQ ${level}] Typesense resident memory at ${evaluation.percentUsed}% (${evaluation.residentMiB} / ${evaluation.budgetMiB} MiB)`,
    body: [
      evaluation.summary,
      '',
      'Thresholds: warning at 80%, critical at 90% (systemd memoryHigh is 3.3 GiB).',
      'Runbook: docs/runbooks/alerts.md & docs/runbooks/memory.md',
    ].join('\n'),
    data: {
      kind: 'typesense_memory_alert',
      severity: evaluation.severity,
      residentBytes: evaluation.residentBytes,
      residentMiB: evaluation.residentMiB,
      budgetMiB: evaluation.budgetMiB,
      percentUsed: evaluation.percentUsed,
    },
  }
}
