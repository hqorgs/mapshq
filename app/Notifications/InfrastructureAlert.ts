import type { NotificationPayload } from '@stacksjs/notifications'

/** What raised an infrastructure alert (#95, #96). */
export type InfrastructureAlertSource = 'cloudwatch' | 'budget' | 'backup' | 'host' | 'sns'

export interface InfrastructureAlert {
  source: InfrastructureAlertSource
  /** `alarm` pages; `ok` says a CloudWatch alarm cleared. */
  state: 'alarm' | 'ok'
  /** One line: what happened. */
  title: string
  /** The detail a person needs to act, already in words. */
  detail: string[]
  /** The alarm, budget or task this is about, for grouping in BugHQ. */
  name: string
  /** The runbook section to start from. */
  runbook: string
  data?: Record<string, unknown>
}

/**
 * The mail ops gets for an infrastructure alert (#96), through the CommsHQ
 * mail driver: a CloudWatch alarm, a budget threshold, or a backup or restore
 * test that failed.
 */
export function infrastructureAlertPayload(alert: InfrastructureAlert): NotificationPayload {
  const level = alert.state === 'ok' ? 'RESOLVED' : 'ALERT'
  return {
    subject: `[MapsHQ ${level}] ${alert.title}`,
    body: [
      ...alert.detail,
      '',
      `First response: docs/runbooks/${alert.runbook}`,
    ].join('\n'),
    data: {
      kind: 'infrastructure_alert',
      source: alert.source,
      state: alert.state,
      name: alert.name,
      ...alert.data,
    },
  }
}
