/**
 * Customer webhooks (#86): a team registers HTTPS endpoints and MapsHQ posts
 * signed events to them - a key rotated or revoked, a usage notice, the
 * allowance used up, the plan changed, a renewal failed.
 *
 * The framework does the work (`@stacksjs/notifications/webhooks`): endpoint
 * and delivery tables, the public-HTTPS check at registration and at every
 * attempt, signing (`X-Signature: t=…,v1=…`, with both secrets during a
 * rotation), queued delivery with backoff, the delivery log, and switching an
 * endpoint off after `notification.webhooks.disableAfterFailures` failures in
 * a row. The events MapsHQ sends are declared in config/notification.ts, so a
 * subscription to anything else is refused.
 *
 * What is MapsHQ's is here: endpoints belong to a team (owner `team:<id>`),
 * every event's `data` carries `api_version` and `team_id`, an endpoint of
 * another team is a 404 like one that does not exist, and the team's owners
 * and admins hear about an endpoint switched off for failing.
 */

import type { WebhookDelivery, WebhookEndpoint, WebhookOwner } from '@stacksjs/notifications/webhooks'
import { config } from '@stacksjs/config'
import { HttpError } from '@stacksjs/error-handling'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import { dispatchWebhook, findWebhookEndpoint, WebhookError } from '@stacksjs/notifications/webhooks'
import { teamRecipients } from '../Billing/notices'
import { webhookEndpointDisabled } from '../Notifications/WebhookEndpointDisabled'
import { auditWebhook } from '../Support/audit'

/** Roles told about an endpoint switched off for failing. */
export const WEBHOOK_NOTICE_ROLES = ['owner', 'admin'] as const

/** The webhook owner for a team. */
export const teamOwner = (teamId: number): WebhookOwner => ({ type: 'team', id: teamId })

/** The team an endpoint belongs to, or null for an endpoint some other owner registered. */
export function endpointTeamId(endpoint: Pick<WebhookEndpoint, 'ownerType' | 'ownerId'>): number | null {
  const id = Number(endpoint.ownerId)
  return endpoint.ownerType === 'team' && Number.isInteger(id) && id > 0 ? id : null
}

/** A team's endpoint by id, or 404: another team's endpoint is not confirmed to exist. */
export async function findTeamEndpoint(teamId: number, endpointId: unknown): Promise<WebhookEndpoint> {
  const id = typeof endpointId === 'string' ? endpointId : ''
  const endpoint = /^[\w-]{1,64}$/.test(id) ? await findWebhookEndpoint(id) : null
  if (!endpoint || endpointTeamId(endpoint) !== teamId)
    throw new HttpError(404, 'Webhook endpoint not found.')
  return endpoint
}

/** Run a framework webhook call, answering its refusals as HTTP errors. */
export async function webhookCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  }
  catch (error) {
    if (error instanceof WebhookError) {
      const status = error.code === 'not-found' ? 404 : error.code === 'too-large' ? 413 : 422
      throw new HttpError(status, error.message)
    }
    throw error
  }
}

const iso = (ms: number | null): string | null => ms === null ? null : new Date(ms).toISOString()

/** An endpoint as the API shows it: never either secret. */
export function presentEndpoint(endpoint: WebhookEndpoint, now: number = Date.now()) {
  const rotating = endpoint.previousSecret !== null && endpoint.previousSecretExpiresAt !== null && endpoint.previousSecretExpiresAt > now
  return {
    id: endpoint.id,
    url: endpoint.url,
    events: endpoint.events,
    status: endpoint.status,
    failure_count: endpoint.failureCount,
    disabled_at: iso(endpoint.disabledAt),
    disabled_reason: endpoint.disabledReason,
    previous_secret_valid_until: rotating ? iso(endpoint.previousSecretExpiresAt) : null,
    created_at: iso(endpoint.createdAt),
  }
}

/** One delivery attempt as the API shows it, with the exact body that was signed. */
export function presentDelivery(delivery: WebhookDelivery) {
  return {
    id: delivery.id,
    event: delivery.event,
    message_id: delivery.messageId,
    attempt: delivery.attempt,
    status: delivery.status,
    status_code: delivery.statusCode,
    duration_ms: delivery.durationMs,
    response_excerpt: delivery.responseExcerpt,
    payload: delivery.payload,
    scheduled_at: iso(delivery.scheduledAt),
    completed_at: iso(delivery.completedAt),
    created_at: iso(delivery.createdAt),
  }
}

/**
 * Send `event` to the team's endpoints that subscribe to it. `idempotencyKey`
 * makes a repeat a no-op and is the `X-Webhook-Id` receivers dedupe on, so
 * pass something fixed to the occurrence (the key, the period, the Stripe
 * event). A failure to queue is logged, never thrown: the change that caused
 * the event has already happened.
 */
export async function sendTeamWebhook(teamId: number, event: string, data: Record<string, unknown>, idempotencyKey: string): Promise<WebhookDelivery[]> {
  try {
    return await dispatchWebhook(teamOwner(teamId), event, { api_version: String(config.mapshq.webhooks.apiVersion), team_id: teamId, ...data }, { idempotencyKey })
  }
  catch (error) {
    log.error(`[webhooks] could not queue ${event} for team ${teamId}: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
}

/**
 * Tell the team's owners and admins that an endpoint was switched off for
 * failing (`notification.webhooks.onEndpointDisabled`), and file it in the
 * audit log. Runs in the queue worker that made the last attempt.
 */
export async function announceEndpointDisabled(endpoint: Pick<WebhookEndpoint, 'id' | 'ownerType' | 'ownerId' | 'url' | 'events' | 'failureCount' | 'disabledReason'>): Promise<number> {
  const teamId = endpointTeamId(endpoint)
  if (teamId === null)
    return 0
  await auditWebhook('auto_disabled', teamId, endpoint, { properties: { failure_count: endpoint.failureCount }, system: true })
  const payload = webhookEndpointDisabled({ url: endpoint.url, failureCount: endpoint.failureCount, reason: endpoint.disabledReason })
  let delivered = 0
  for (const recipient of await teamRecipients(teamId, WEBHOOK_NOTICE_ROLES)) {
    // Operational mail about the team's integration: personal preferences do not apply.
    const results = await notify({ userId: recipient.userId, email: recipient.email }, payload, ['email'], { ignorePreferences: true })
    if (results.some(r => r.success))
      delivered++
    else
      log.warn(`[webhooks] mail about disabled endpoint ${endpoint.id} to a member of team ${teamId} failed: ${results.map(r => r.error?.message).filter(Boolean).join('; ')}`)
  }
  return delivered
}
