/**
 * Retention the privacy policy promises, enforced (#112,
 * docs/privacy/data-inventory.md, `config.mapshq.privacy.retention`).
 *
 * Some categories have their own job (audit log, batch files, webhook
 * deliveries, exports, extracts, geofence states). Abuse signals declare
 * their retention on the model, for the framework's daily `gdpr/prune` run.
 * This module covers the rest:
 *
 * - **A deleted team's data.** `eraseTeamData` runs while the team is being
 *   deleted (app/Support/team-deletion.ts, #125). It removes the team's
 *   projects and their keys, usage detail, content and files. The team's
 *   projects and styles reference the team row by foreign key, so they must
 *   go before the framework can delete it.
 *   Kept: subscription rows, which are invoice records tax law requires,
 *   and the audit log, which has its own retention and records the deletion.
 * - **Stragglers.** Usage is buffered and flushed every few seconds, so a
 *   request answered just before the deletion can land after it.
 *   `PruneExpiredDataJob` erases any rows of a team that no longer exists, so
 *   nothing outlives `closedAccountDays`.
 * - **Connect codes** past their expiry. The HQ service prunes only when a
 *   new connect starts, so a code nobody followed up would otherwise stay.
 */

import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'

/**
 * Every table holding a team's data by `team_id`, in an order the foreign
 * keys allow: states before their geofences, features and tilesets before
 * their datasets, everything that names a project before `projects`.
 */
export const TEAM_TABLES = [
  'usage_daily',
  'request_stats',
  'tile_usage_hours',
  'usage_notices',
  'quota_grants',
  'sla_periods',
  'overlay_places',
  'corrections',
  'geofence_states',
  'geofences',
  'dataset_features',
  'tilesets',
  'datasets',
  'extracts',
  'exports',
  'geocode_batches',
  'sso_connections',
  'dedicated_instances',
  'styles',
  'projects',
] as const

export type TeamTable = typeof TEAM_TABLES[number]

export interface TeamErasure {
  teamId: number
  rows: Partial<Record<TeamTable | 'api_keys' | 'style_versions', number>>
  files: number
}

export interface PruneReport {
  connectCodes: number
  /** Teams that no longer exist whose remaining rows were erased. */
  orphanedTeams: TeamErasure[]
}

/** The rows a delete removed, from its `executeTakeFirst()` result. */
export function deleted(result: unknown): number {
  return Number((result as { numDeletedRows?: bigint | number } | undefined)?.numDeletedRows ?? 0)
}

function removeFile(path: unknown): number {
  if (typeof path !== 'string' || !path || !existsSync(path))
    return 0
  rmSync(path, { force: true })
  return 1
}

/** HQ connect codes whose expiry has passed. */
export async function pruneConnectCodes(now: Date = new Date()): Promise<number> {
  return deleted(await db.deleteFrom('hq_connect_codes').where('expires_at', '<', now.getTime()).executeTakeFirst())
}

/**
 * Erase a team's data and files: its projects and their keys, usage detail,
 * content, exports, extracts and tilesets. Subscription rows and the audit
 * log are kept. Called while deleting the team, and for the rows of teams
 * already gone.
 */
export async function eraseTeamData(teamId: number): Promise<TeamErasure> {
  const erasure: TeamErasure = { teamId, rows: {}, files: 0 }

  // Files first, while the rows still say where they are.
  const exports = await db.selectFrom('exports').select(['storage_path']).where('team_id', '=', teamId).execute() as Array<{ storage_path: string | null }>
  for (const row of exports)
    erasure.files += removeFile(row.storage_path)
  // A prebuilt extract points at a shared regional file, never the team's own.
  const extracts = await db.selectFrom('extracts').select(['storage_path', 'prebuilt']).where('team_id', '=', teamId).execute() as Array<{ storage_path: string | null, prebuilt: unknown }>
  for (const row of extracts) {
    if (!row.prebuilt || row.prebuilt === '0')
      erasure.files += removeFile(row.storage_path)
  }
  const batches = await db.selectFrom('geocode_batches').select(['input_path', 'result_path']).where('team_id', '=', teamId).execute() as Array<{ input_path: string, result_path: string }>
  for (const row of batches)
    erasure.files += removeFile(row.input_path) + removeFile(row.result_path)
  const tilesetDir = join(String(config.mapshq.tilesets.dir), String(teamId))
  if (existsSync(tilesetDir)) {
    rmSync(tilesetDir, { recursive: true, force: true })
    erasure.files++
  }

  const projectIds = (await db.selectFrom('projects').select(['id']).where('team_id', '=', teamId).execute() as Array<{ id: number }>).map(p => String(p.id))
  const styleIds = (await db.selectFrom('styles').select(['id']).where('team_id', '=', teamId).execute() as Array<{ id: number }>).map(s => Number(s.id))

  await db.transaction(async () => {
    if (projectIds.length)
      erasure.rows.api_keys = deleted(await db.deleteFrom('api_keys').where('owner_type', '=', 'Project').where('owner_id', 'in', projectIds).executeTakeFirst())
    if (styleIds.length)
      erasure.rows.style_versions = deleted(await db.deleteFrom('style_versions').where('style_id', 'in', styleIds).executeTakeFirst())
    for (const table of TEAM_TABLES) {
      const count = deleted(await db.deleteFrom(table as never).where('team_id' as never, '=', teamId).executeTakeFirst())
      if (count)
        erasure.rows[table] = count
    }
  })
  return erasure
}

/** Teams that no longer exist but still own rows in a team table. */
export async function orphanedTeams(): Promise<number[]> {
  const live = new Set((await db.selectFrom('teams').select(['id']).execute() as Array<{ id: number | string }>).map(t => Number(t.id)))
  const orphaned = new Set<number>()
  for (const table of TEAM_TABLES) {
    const rows = await db.selectFrom(table as never).select('team_id' as never).distinct().where('team_id' as never, 'is not', null).execute() as Array<{ team_id: number | string }>
    for (const row of rows) {
      if (!live.has(Number(row.team_id)))
        orphaned.add(Number(row.team_id))
    }
  }
  return [...orphaned].sort((a, b) => a - b)
}

/** Everything past its retention, with counts of what went. */
export async function pruneExpiredData(now: Date = new Date()): Promise<PruneReport> {
  const report: PruneReport = { connectCodes: await pruneConnectCodes(now), orphanedTeams: [] }
  for (const teamId of await orphanedTeams()) {
    const erasure = await eraseTeamData(teamId)
    report.orphanedTeams.push(erasure)
    const rows = Object.values(erasure.rows).reduce((n, c) => n + (c ?? 0), 0)
    log.info(`[retention] erased ${rows} rows and ${erasure.files} files left by deleted team ${teamId}`)
  }
  return report
}
