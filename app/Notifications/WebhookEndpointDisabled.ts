import type { NotificationPayload } from '@stacksjs/notifications'
import { config } from '@stacksjs/config'

/** What the endpoint-disabled email says (#86). */
export interface WebhookEndpointDisabledFacts {
  url: string
  failureCount: number
  reason: string | null
}

/**
 * A team's webhook endpoint failed too many times in a row and MapsHQ stopped
 * sending to it. Events that happen while it is off are not queued for it;
 * past deliveries can be sent again from the delivery log once it works.
 */
export function webhookEndpointDisabled(facts: WebhookEndpointDisabledFacts): NotificationPayload {
  const host = (() => {
    try {
      return new URL(facts.url).host
    }
    catch {
      return facts.url
    }
  })()
  return {
    subject: `A MapsHQ webhook endpoint was switched off`,
    body: [
      `MapsHQ stopped sending events to ${facts.url} after ${facts.failureCount} failed deliveries in a row.`,
      `While it is off, new events are not sent to it. Fix the receiver at ${host}, switch the endpoint back on, and send any events it missed again from its delivery log.`,
    ].join('\n\n'),
    action: { url: String(config.mapshq.webhooks.dashboardUrl), label: 'Review webhook endpoints' },
    data: { ...facts },
  }
}
