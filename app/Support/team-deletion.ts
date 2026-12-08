/**
 * What deleting a team takes with it (#125, #112), run by the framework's
 * `DELETE /api/teams/{id}` through `config.auth.teams.beforeDelete` once the
 * owner has typed the team's name and confirmed their password. The framework
 * then removes the team's invitations, memberships and row.
 *
 * - A team with a paid plan still running is refused (409): the plan is
 *   cancelled first, so its last invoice and any overage are settled against
 *   a team that still exists.
 * - Every API key of every project is revoked, each revocation recorded in
 *   the audit log, so nothing keeps answering for a team that is gone.
 * - Webhook endpoints are deleted with their delivery logs, and batch jobs
 *   are cancelled (unprocessed rows refunded) with their files.
 * - Then the team's data is erased (#112, app/Support/retention.ts): projects
 *   and key records, usage detail, content and files. Its projects and styles
 *   reference the team row, so they must go before the framework can delete it.
 *
 * Subscription rows stay as invoice records, and the audit log keeps the
 * deletion for `privacy.retention.auditLogDays` (docs/privacy/data-inventory.md).
 */

import { listApiKeys, revokeApiKey } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { dispatch } from '@stacksjs/events'
import { deleteWebhookEndpoint, webhookEndpoints } from '@stacksjs/notifications/webhooks'
import { logActivity } from '@stacksjs/orm'
import { teamSubscription } from '../Billing/subscriptions'
import { cancelBatchJob } from '../Search/batch'
import { teamOwner } from '../Webhooks/customer'
import { projectOwner } from './apiKeys'
import { auditKey } from './audit'
import { evictProjectTeamCache } from './projects'
import { eraseTeamData } from './retention'

/** Subscription states that are still billing the team. */
const RUNNING = new Set(['active', 'trialing', 'past_due', 'unpaid', 'incomplete'])

export interface TeamDeletionSummary {
  keys: number
  /** Projects erased. */
  projects: number
  webhooks: number
  batches: number
  /** Rows and files erased with the projects (app/Support/retention.ts). */
  rows: number
  files: number
}

/** Wind the team down before the framework deletes it. Throws HttpError to refuse. */
export async function beforeTeamDelete(teamId: number): Promise<TeamDeletionSummary> {
  const subscription = await teamSubscription(teamId)
  if (subscription && RUNNING.has(subscription.status) && !(subscription.endsAt && new Date(subscription.endsAt).getTime() <= Date.now()))
    throw new HttpError(409, 'Cancel the team\'s plan before deleting it. The team can be deleted once the plan has ended.')

  const summary: TeamDeletionSummary = { keys: 0, projects: 0, webhooks: 0, batches: 0, rows: 0, files: 0 }
  const stamp = new Date().toISOString()

  const projects = await db.selectFrom('projects').select(['id', 'uuid', 'team_id']).where('team_id', '=', teamId).execute() as Array<{ id: number, uuid: string, team_id: number }>
  for (const project of projects) {
    for (const key of await listApiKeys(projectOwner(Number(project.id)))) {
      if (key.revokedAt)
        continue
      await revokeApiKey(key.id)
      await auditKey('revoked', project, key, { properties: { reason: 'team_deleted' } })
      dispatch('key:revoked', { teamId, projectId: Number(project.id), project: String(project.uuid), key: key.uuid, name: key.name, kind: key.kind })
      summary.keys++
    }
    evictProjectTeamCache(Number(project.id))
  }

  for (const endpoint of await webhookEndpoints(teamOwner(teamId))) {
    await deleteWebhookEndpoint(endpoint.id)
    summary.webhooks++
  }

  const batches = await db.selectFrom('geocode_batches').select(['public_id']).where('team_id', '=', teamId).execute() as Array<{ public_id: string }>
  for (const batch of batches) {
    await cancelBatchJob(String(batch.public_id), teamId)
    summary.batches++
  }

  await db.updateTable('teams').set({ default_project_id: null, updated_at: stamp } as never).where('id', '=', teamId).execute()
  const erased = await eraseTeamData(teamId)
  summary.projects = erased.rows.projects ?? 0
  summary.rows = Object.values(erased.rows).reduce((n, c) => n + (c ?? 0), 0)
  summary.files = erased.files
  await logActivity({
    type: 'team.wound_down',
    description: 'Revoked the team\'s keys, removed its integrations and erased its data before deleting it',
    subject: { type: 'Team', id: teamId },
    teamId,
    properties: { ...summary },
  })
  return summary
}
