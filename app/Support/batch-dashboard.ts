/**
 * A team's batch geocoding jobs as the dashboard shows them (#142, #143):
 * newest first, each with what it was told to send when it ended and every
 * attempt to deliver its `batch.completed` or `batch.failed` webhook.
 */

import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { dbTime } from './dbValues'
import { batchExpiresAt, batchNotifyOf, presentBatchJob } from '../Search/batch'
import type { BatchJobRecord, BatchJobState, BatchMode, BatchNotify } from '../Search/batch'

export interface BatchDelivery {
  id: string
  event: string
  url: string | null
  attempt: number
  status: string
  status_code: number | null
  duration_ms: number | null
  created_at: string
  completed_at: string | null
}

export interface DashboardBatch {
  id: string
  project: { uuid: string, name: string }
  mode: BatchMode
  status: BatchJobState
  rows: number
  processed: number
  matched: number
  result_url: string | null
  error: string | null
  notify: BatchNotify
  created_at: string
  started_at: string | null
  finished_at: string | null
  /** When its files are deleted (`privacy.retention.batchFilesDays` after submit). */
  expires_at: string
  deliveries: BatchDelivery[]
}

const iso = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '')
    return null
  // Epoch milliseconds for the job's own clock, otherwise a stored timestamp.
  if (typeof value === 'number' || /^\d+$/.test(String(value))) {
    const date = new Date(Number(value))
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  return dbTime(value)
}

/** `project` (a project uuid of the team) narrows the list; `limit` 1-100, default 25. */
export async function listTeamBatches(teamId: number, options: { project?: string, limit?: number } = {}): Promise<DashboardBatch[]> {
  const limit = options.limit ?? 25
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new HttpError(422, 'limit is a whole number from 1 to 100.')
  const projectRows = await db.selectFrom('projects').select(['id', 'uuid', 'name'])
    .where('team_id', '=', teamId)
    .execute() as Array<{ id: number, uuid: string, name: string }>
  const projects = new Map(projectRows.map(p => [Number(p.id), { uuid: String(p.uuid), name: String(p.name) }]))
  let query = db.selectFrom('geocode_batches').selectAll().where('team_id', '=', teamId)
  if (options.project) {
    const chosen = projectRows.find(p => p.uuid === options.project)
    if (!chosen)
      return []
    query = query.where('project_id', '=', Number(chosen.id))
  }
  const rows = await query.orderBy('id', 'desc').limit(limit).execute() as unknown as BatchJobRecord[]

  const messageIds = rows.map(row => row.webhook_message_id).filter((id): id is string => Boolean(id))
  const byMessage = new Map<string, BatchDelivery[]>()
  if (messageIds.length) {
    const deliveries = await db.selectFrom('outbound_webhook_deliveries')
      .innerJoin('outbound_webhook_endpoints', 'outbound_webhook_endpoints.id', '=', 'outbound_webhook_deliveries.endpoint_id')
      .select([
        'outbound_webhook_deliveries.id as id',
        'outbound_webhook_deliveries.message_id as message_id',
        'outbound_webhook_deliveries.event as event',
        'outbound_webhook_deliveries.attempt as attempt',
        'outbound_webhook_deliveries.status as status',
        'outbound_webhook_deliveries.status_code as status_code',
        'outbound_webhook_deliveries.duration_ms as duration_ms',
        'outbound_webhook_deliveries.created_at as created_at',
        'outbound_webhook_deliveries.completed_at as completed_at',
        'outbound_webhook_endpoints.url as url',
      ])
      // The message id is scoped to the team already; the owner check keeps it that way if it ever is not.
      .where('outbound_webhook_endpoints.owner_type', '=', 'team')
      .where('outbound_webhook_endpoints.owner_id', '=', String(teamId))
      .where('outbound_webhook_deliveries.message_id', 'in', messageIds)
      .orderBy('outbound_webhook_deliveries.created_at', 'asc')
      .execute() as Array<Record<string, unknown>>
    for (const d of deliveries) {
      const list = byMessage.get(String(d.message_id)) ?? []
      list.push({
        id: String(d.id),
        event: String(d.event),
        url: d.url === null || d.url === undefined ? null : String(d.url),
        attempt: Number(d.attempt),
        status: String(d.status),
        status_code: d.status_code === null || d.status_code === undefined ? null : Number(d.status_code),
        duration_ms: d.duration_ms === null || d.duration_ms === undefined ? null : Number(d.duration_ms),
        created_at: iso(d.created_at)!,
        completed_at: iso(d.completed_at),
      })
      byMessage.set(String(d.message_id), list)
    }
  }

  return rows.map(row => ({
    ...presentBatchJob(row),
    project: projects.get(Number(row.project_id)) ?? { uuid: '', name: '' },
    matched: Number(row.matched),
    error: row.error ?? null,
    notify: batchNotifyOf(row),
    created_at: iso(row.created_at)!,
    started_at: iso(row.started_at),
    finished_at: iso(row.finished_at),
    expires_at: batchExpiresAt(row.created_at),
    deliveries: row.webhook_message_id ? byMessage.get(row.webhook_message_id) ?? [] : [],
  }))
}
