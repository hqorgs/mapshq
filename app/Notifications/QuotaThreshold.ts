import type { NotificationPayload } from '@stacksjs/notifications'
import type { UsageThresholdFacts } from './UsageThresholdReached'

/** Concise APNs/FCM push payload when a team crosses a monthly quota threshold (#137). */
export function quotaThresholdPush(facts: UsageThresholdFacts): NotificationPayload {
  const meterLabel = facts.meter === 'sessions' ? 'sessions' : facts.meter === 'geocode_permanent' ? 'permanent geocodes' : 'requests'
  const title = facts.threshold >= 100
    ? `MapsHQ ${meterLabel} limit reached`
    : `MapsHQ ${meterLabel} at ${facts.threshold}%`
  const body = facts.overage
    ? `${facts.used.toLocaleString('en-US')} / ${facts.limit.toLocaleString('en-US')} used this month. Traffic continues into metered overage.`
    : `${facts.used.toLocaleString('en-US')} / ${facts.limit.toLocaleString('en-US')} used on Free. Upgrade to prevent 429 limits.`

  return {
    subject: title,
    body,
    data: {
      kind: 'quota_threshold',
      meter: facts.meter,
      threshold: facts.threshold,
      used: facts.used,
      limit: facts.limit,
      plan: facts.plan,
    },
  }
}

/** Concise APNs/FCM push payload for StatusHQ incident alerts (#137, #106). */
export function statusIncidentPush(incident: { id: string, title: string, status: string, url?: string }): NotificationPayload {
  return {
    subject: `MapsHQ status: ${incident.status}`,
    body: incident.title,
    data: {
      kind: 'status_incident',
      incidentId: incident.id,
      status: incident.status,
      url: incident.url ?? 'https://status.mapshq.org',
    },
  }
}
