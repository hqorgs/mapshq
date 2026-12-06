/**
 * What deleting a team takes with it (#125, #112), run by the framework's
 * `DELETE /api/teams/{id}` through `config.auth.teams.beforeDelete` once the
 * owner has typed the team's name and confirmed their password. The framework
 * then removes the team's invitations, memberships and row.
 *
 * - A team with a paid plan still running is refused (409): the plan is
 *   cancelled first, so its last invoice and any overage are settled against
 *   a team that still exists.
 * - Every API key of every project is revoked and the projects are archived,
 *   so nothing keeps answering for a team that is gone.
 * - Webhook endpoints are deleted with their delivery logs, and batch jobs
 *   are cancelled with their files.
 *
 * Usage records and invoices stay for accounting, and the audit log keeps the
 * deletion, for `privacy.retention` (docs/privacy.md).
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

/** Subscription states that are still billing the team. */
const RUNNING = new Set(['active', 'trialing', 'past_due', 'unpaid', 'incomplete'])

export interface TeamDeletionSummary {
  keys: number
  projects: number
  webhooks: number
  batches: number
}

/** Wind the team down before the framework deletes it. Throws HttpError to refuse. */
export async function beforeTeamDelete(teamId: number): Promise<TeamDeletionSummary> {
  const subscription = await teamSubscription(teamId)
  if (subscription && RUNNING.has(subscription.status) && !(subscription.endsAt && new Date(subscription.endsAt).getTime() <= Date.now()))
    throw new HttpError(409, 'Cancel the team\'s plan before deleting it. The team can be deleted once the plan has ended.')

  const summary: TeamDeletionSummary = { keys: 0, projects: 0, webhooks: 0, batches: 0 }
  const stamp = new Date().toISOString()

  const projects = await db.selectFrom('projects').select(['id', 'uuid', 'team_id', 'archived_at']).where('team_id', '=', teamId).execute() as Array<{ id: number, uuid: string, team_id: number, archived_at: string | null }>
  for (const project of projects) {
    for (const key of await listApiKeys(projectOwner(Number(project.id)))) {
      if (key.revokedAt)
        continue
      await revokeApiKey(key.id)
      await auditKey('revoked', project, key, { properties: { reason: 'team_deleted' } })
      dispatch('key:revoked', { teamId, projectId: Number(project.id), project: String(project.uuid), key: key.uuid, name: key.name, kind: key.kind })
      summary.keys++
    }
    if (!project.archived_at) {
      await db.updateTable('projects').set({ archived_at: stamp, updated_at: stamp } as never).where('id', '=', Number(project.id)).execute()
      summary.projects++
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
  await logActivity({
    type: 'team.wound_down',
    description: 'Revoked the team\'s keys and removed its integrations before deleting it',
    subject: { type: 'Team', id: teamId },
    teamId,
    properties: { ...summary },
  })
  return summary
}
