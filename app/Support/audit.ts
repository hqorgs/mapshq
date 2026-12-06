/**
 * The team's audit log (#85) is the framework's activity feed: `activities`
 * rows carrying the team's id. Model writes file themselves (`useActivityLog`
 * on Project); the framework files changes to members, invitations, ownership,
 * passkeys and two-factor authentication. What is left is filed here: API keys,
 * which are not a model, billing, whose changes come from Stripe, and webhook
 * endpoints (#86), which live in the framework's webhook tables.
 *
 * Rows carry a key's display hint, never the key, its hash or its prefix
 * beyond that hint.
 */

import type { ApiKeyRecord } from '@stacksjs/auth'
import { logActivity } from '@stacksjs/orm'

type KeyEvent = 'created' | 'updated' | 'rotated' | 'revoked'

const KEY_DESCRIPTIONS: Record<KeyEvent, string> = {
  created: 'Created an API key; the key was shown once',
  updated: 'Changed an API key',
  rotated: 'Rotated an API key',
  revoked: 'Revoked an API key',
}

/** File a key's lifecycle event in its team's log. */
export async function auditKey(
  event: KeyEvent,
  project: { id: unknown, uuid: unknown, team_id?: unknown, teamId?: unknown },
  key: Pick<ApiKeyRecord, 'id' | 'uuid' | 'name' | 'kind' | 'hint'>,
  extra: { properties?: Record<string, unknown>, changes?: Record<string, { from: unknown, to: unknown }> } = {},
): Promise<void> {
  await logActivity({
    type: `api_key.${event}`,
    description: KEY_DESCRIPTIONS[event],
    subject: { type: 'ApiKey', id: Number(key.id) },
    teamId: Number(project.team_id ?? project.teamId),
    properties: { key: key.uuid, name: key.name, kind: key.kind, hint: key.hint, project: project.uuid, ...extra.properties },
    changes: extra.changes ?? null,
  })
}

/** File a billing change made by a member, or by Stripe (`causer: 'system'`). */
export async function auditBilling(
  type: string,
  teamId: number,
  description: string,
  extra: { properties?: Record<string, unknown>, changes?: Record<string, { from: unknown, to: unknown }>, system?: boolean } = {},
): Promise<void> {
  await logActivity({
    type,
    description,
    subject: { type: 'Team', id: teamId },
    teamId,
    properties: extra.properties ?? null,
    changes: extra.changes ?? null,
    ...(extra.system ? { causer: 'system' } : {}),
  })
}

type WebhookEvent = 'created' | 'updated' | 'deleted' | 'enabled' | 'disabled' | 'secret_rotated' | 'auto_disabled'

const WEBHOOK_DESCRIPTIONS: Record<WebhookEvent, string> = {
  created: 'Added a webhook endpoint; its signing secret was shown once',
  updated: 'Changed a webhook endpoint',
  deleted: 'Deleted a webhook endpoint and its delivery log',
  enabled: 'Switched a webhook endpoint back on',
  disabled: 'Switched a webhook endpoint off',
  secret_rotated: 'Rotated a webhook endpoint\'s signing secret',
  auto_disabled: 'A webhook endpoint was switched off after failing too many times in a row',
}

/** File a webhook endpoint's lifecycle event (#86) in its team's log. Never the secret. */
export async function auditWebhook(
  event: WebhookEvent,
  teamId: number,
  endpoint: { id: string, url: string },
  extra: { properties?: Record<string, unknown>, changes?: Record<string, { from: unknown, to: unknown }>, system?: boolean } = {},
): Promise<void> {
  await logActivity({
    type: `webhook.${event}`,
    description: WEBHOOK_DESCRIPTIONS[event],
    subject: { type: 'Team', id: teamId },
    teamId,
    properties: { endpoint: endpoint.id, url: endpoint.url, ...extra.properties },
    changes: extra.changes ?? null,
    ...(extra.system ? { causer: 'system' } : {}),
  })
}
