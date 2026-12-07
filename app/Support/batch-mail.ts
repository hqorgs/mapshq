/**
 * Who hears by email that a batch geocoding job ended (#143), and sending it.
 *
 * A batch is submitted with a secret key, and a key belongs to a project, not
 * a person. The person behind a job is taken to be the member who created
 * that key, as the audit log records it (`api_key.created`). They get the
 * email unless they turned the `batch_ended` notice off. A key nobody created
 * in the dashboard (an HQ connection, the internal-key command), or whose
 * creator has left the team, reports to the team's owners and admins instead,
 * each of whom may turn the notice off too.
 */

import type { BatchMode } from '../Search/batch'
import type { NoticeRecipient } from './team-notices'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { notify } from '@stacksjs/notifications'
import { batchCompleted, batchFailed } from '../Notifications/BatchEnded'
import { noticeRecipients } from './team-notices'

/** The member who created `apiKeyId` in `teamId`, if the audit log names one. */
async function keyCreator(teamId: number, apiKeyId: number): Promise<number | null> {
  const row = await db.selectFrom('activities').select(['user_id'])
    .where('team_id', '=', teamId)
    .where('type', '=', 'api_key.created')
    .where('subject_type', '=', 'ApiKey')
    .where('subject_id', '=', apiKeyId)
    .orderBy('id', 'desc')
    .executeTakeFirst() as { user_id: number | null } | undefined
  const id = Number(row?.user_id)
  return Number.isInteger(id) && id > 0 ? id : null
}

async function isActiveMember(teamId: number, userId: number): Promise<boolean> {
  const row = await db.selectFrom('team_members').select(['id'])
    .where('team_id', '=', teamId)
    .where('user_id', '=', userId)
    .where('status', '=', 'active')
    .executeTakeFirst()
  return Boolean(row)
}

/** Who is emailed about a job submitted with `apiKeyId`: see the module comment. */
export async function batchRecipients(teamId: number, apiKeyId: number): Promise<NoticeRecipient[]> {
  const everyone = await noticeRecipients(teamId, 'batch_ended')
  const creator = await keyCreator(teamId, apiKeyId)
  if (creator !== null && await isActiveMember(teamId, creator))
    return everyone.filter(r => r.userId === creator)
  return everyone.filter(r => r.role === 'owner' || r.role === 'admin')
}

async function projectName(projectId: number): Promise<string> {
  const row = await db.selectFrom('projects').select(['name']).where('id', '=', projectId).executeTakeFirst() as { name: string } | undefined
  return row?.name ? String(row.name) : 'your project'
}

export type BatchEnded =
  | { outcome: 'completed', teamId: number, projectId: number, apiKeyId: number, id: string, mode: BatchMode, rows: number, processed: number, matched: number }
  | { outcome: 'failed', teamId: number, projectId: number, apiKeyId: number, id: string, mode: BatchMode, rows: number, processed: number, refundedRows: number }

/** Email the job's recipients; returns how many were sent. A failed send is logged, never thrown. */
export async function mailBatchEnded(job: BatchEnded): Promise<number> {
  const recipients = await batchRecipients(job.teamId, job.apiKeyId)
  if (!recipients.length)
    return 0
  const facts = { id: job.id, mode: job.mode, project: await projectName(job.projectId), rows: job.rows, processed: job.processed }
  const payload = job.outcome === 'completed'
    ? batchCompleted({ ...facts, matched: job.matched })
    : batchFailed({ ...facts, refundedRows: job.refundedRows })
  let sent = 0
  for (const recipient of recipients) {
    // The recipients were already filtered by their notice settings (#125).
    const results = await notify({ userId: recipient.userId, email: recipient.email }, payload, ['email'], { ignorePreferences: true })
    if (results.some(r => r.success))
      sent++
    else
      log.warn(`[batch] mail about ${job.id} to a member of team ${job.teamId} failed: ${results.map(r => r.error?.message).filter(Boolean).join('; ')}`)
  }
  return sent
}
