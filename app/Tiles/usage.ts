/**
 * Tile usage (#160): what tiles.mapshq.org served each API key, per hour.
 *
 * The tiles Worker writes one Analytics Engine data point per response it
 * serves a MapsHQ key (wildloop `cloud/workers/mapshq-tiles.ts`): the key's
 * SHA-256 as the index, then `kind` (`tile`, `tilejson`, `archive`),
 * `cacheTier`, `status` and the archive as blobs, and `1` and the body bytes
 * as doubles. Counting adds nothing to the tile response: the write happens
 * after it, through `waitUntil`.
 *
 * `collectTileUsage` reads those points back with the SQL API, aggregated by
 * key hash, hour and kind, maps each hash to its key through
 * `api_keys.key_hash`, and writes `tile_usage_hours`. Each row is the hour's
 * whole count as just read, written over what was there, so collecting an
 * hour twice never counts it twice, and a late data point is picked up the
 * next time its hour is read. Every run reads from the cursor (the first hour
 * not yet known complete) or its look-back, whichever is earlier, up to a few
 * minutes ago, and moves the cursor to the hour still in progress.
 *
 * The unit is a served tile: 200, 204 (an empty tile), 206 and 304 count, a
 * refusal never does, and a tile from any cache tier counts the same. TileJSON
 * documents are counted apart and are not part of the unit. Counts are
 * Analytics Engine's sampled estimates (`SUM(_sample_interval)`). Tiles are
 * counted, not billed or limited (ADR 0005).
 */

import type { AnalyticsEngineProvider } from '@stacksjs/ts-cloud/analytics-engine'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { detectSqlDialect } from '@stacksjs/hq/meter'

const HOUR_MS = 3_600_000

/** Analytics Engine keeps data for three months; nothing older can be read. */
const RETENTION_MS = 90 * 24 * HOUR_MS

/** The longest span one query covers, so a catch-up reads in day-sized pieces. */
const QUERY_SPAN_MS = 24 * HOUR_MS

/** The cursor's row in `tile_usage_cursors`. */
export const TILE_USAGE_SOURCE = 'analytics_engine'

/** Statuses of a served response, as the Worker writes them. */
const SERVED_STATUSES = ['200', '204', '206', '304'] as const

/** One key's tile traffic in one hour. */
export interface TileUsageRow {
  keyHash: string
  /** `YYYY-MM-DDTHH`, UTC. */
  hour: string
  tiles: number
  tilejson: number
  bytes: number
}

export interface TileUsageCollection {
  /** Hours read, `[from, to)`, ISO 8601. */
  from: string
  to: string
  /** Key-hours written. */
  written: number
  /** Key hashes with traffic and no key in `api_keys`: deleted keys, or another app's. */
  unknownKeys: number
  /** Where the next run starts reading. */
  cursor: string
  skipped?: 'not_configured'
}

export interface CollectTileUsageOptions {
  /** Override the Cloudflare client (tests); built from config otherwise. */
  ae?: Pick<AnalyticsEngineProvider, 'query'>
  /** Override `fetch` for the client built from config (tests). */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
  now?: Date
}

/** The start of the UTC hour `at` falls in. */
export function floorHour(at: Date | number): Date {
  const ms = typeof at === 'number' ? at : at.getTime()
  return new Date(Math.floor(ms / HOUR_MS) * HOUR_MS)
}

/** `YYYY-MM-DDTHH` for an hour's start. */
export function hourKey(at: Date): string {
  return at.toISOString().slice(0, 13)
}

/**
 * The hours one run reads: from the cursor or the look-back, whichever is
 * earlier (never past Analytics Engine's retention), to `settle` minutes ago,
 * at most `maxHours` of them. The cursor moves to the start of the hour the
 * window ends in, which is read again next time.
 */
export function collectionWindow(
  now: Date,
  cursor: Date | null,
  settings: { lookbackHours: number, settleMinutes: number, maxHoursPerRun: number },
): { from: Date, to: Date, cursor: Date } {
  const end = new Date(now.getTime() - Math.max(0, settings.settleMinutes) * 60_000)
  const lookback = new Date(floorHour(end).getTime() - Math.max(0, Math.floor(settings.lookbackHours)) * HOUR_MS)
  const oldest = floorHour(now.getTime() - RETENTION_MS + HOUR_MS)
  let from = cursor && cursor < lookback ? floorHour(cursor) : lookback
  if (from < oldest)
    from = oldest
  const limit = new Date(from.getTime() + Math.max(1, Math.floor(settings.maxHoursPerRun)) * HOUR_MS)
  const to = end < limit ? end : limit
  return { from, to, cursor: floorHour(to) }
}

/** `YYYY-MM-DD HH:MM:SS` (or ISO) from Analytics Engine, as `YYYY-MM-DDTHH`. */
function toHourKey(value: unknown): string | null {
  const text = String(value ?? '').trim().replace(' ', 'T')
  const at = new Date(/[Z+]/.test(text.slice(10)) ? text : `${text}Z`)
  return Number.isNaN(at.getTime()) ? null : hourKey(floorHour(at))
}

const DATETIME = (at: Date): string => `toDateTime('${at.toISOString().slice(0, 19).replace('T', ' ')}')`

/** The query for one span of hours. */
export function tileUsageQuery(dataset: string, from: Date, to: Date): string {
  if (!/^[A-Z_]\w*$/i.test(dataset))
    throw new Error(`Tile usage dataset "${dataset}" is not a plain identifier`)
  return [
    'SELECT index1 AS key_hash, toStartOfHour(timestamp) AS hour, blob1 AS kind,',
    '  SUM(_sample_interval) AS requests, SUM(_sample_interval * double2) AS bytes',
    `FROM ${dataset}`,
    `WHERE timestamp >= ${DATETIME(from)} AND timestamp < ${DATETIME(to)}`,
    `  AND blob3 IN (${SERVED_STATUSES.map(status => `'${status}'`).join(', ')})`,
    'GROUP BY key_hash, hour, kind',
  ].join('\n')
}

/** Read a span from Analytics Engine, one query per day at most, folded per key and hour. */
export async function readTileUsage(ae: Pick<AnalyticsEngineProvider, 'query'>, dataset: string, from: Date, to: Date): Promise<TileUsageRow[]> {
  const rows = new Map<string, TileUsageRow>()
  for (let start = from.getTime(); start < to.getTime(); start += QUERY_SPAN_MS) {
    const end = new Date(Math.min(start + QUERY_SPAN_MS, to.getTime()))
    const { rows: points } = await ae.query<{ key_hash: string, hour: string, kind: string, requests: number, bytes: number }>(tileUsageQuery(dataset, new Date(start), end))
    for (const point of points) {
      const keyHash = String(point.key_hash ?? '').toLowerCase()
      const hour = toHourKey(point.hour)
      if (!/^[0-9a-f]{64}$/.test(keyHash) || !hour)
        continue
      const row = rows.get(`${keyHash}|${hour}`) ?? { keyHash, hour, tiles: 0, tilejson: 0, bytes: 0 }
      const requests = Math.round(Number(point.requests) || 0)
      if (point.kind === 'tile')
        row.tiles += requests
      else if (point.kind === 'tilejson')
        row.tilejson += requests
      row.bytes += Math.round(Number(point.bytes) || 0)
      rows.set(`${keyHash}|${hour}`, row)
    }
  }
  return [...rows.values()]
}

/** Each key hash's key, project and team. Revoked keys included: their traffic before revocation counts. */
async function keysByHash(hashes: string[]): Promise<Map<string, { keyId: number, projectId: number, teamId: number }>> {
  const out = new Map<string, { keyId: number, projectId: number, teamId: number }>()
  if (hashes.length === 0)
    return out
  const keys = await db.selectFrom('api_keys')
    .select(['id', 'key_hash', 'owner_id'])
    .where('owner_type', '=', 'Project')
    .where('key_hash', 'in', hashes)
    .execute() as Array<{ id: number, key_hash: string, owner_id: number | string }>
  const projectIds = [...new Set(keys.map(key => Number(key.owner_id)).filter(Number.isFinite))]
  const projects = projectIds.length
    ? await db.selectFrom('projects').select(['id', 'team_id']).where('id', 'in', projectIds).execute() as Array<{ id: number, team_id: number }>
    : []
  const teamOf = new Map(projects.map(project => [Number(project.id), Number(project.team_id)]))
  for (const key of keys) {
    const projectId = Number(key.owner_id)
    const teamId = teamOf.get(projectId)
    if (teamId)
      out.set(String(key.key_hash).toLowerCase(), { keyId: Number(key.id), projectId, teamId })
  }
  return out
}

type Run = (sql: string, params: unknown[]) => Promise<unknown>

/** Raw statements in the connection's dialect: the upserts here have no query-builder form. */
async function raw(): Promise<{ run: Run, p: (n: number) => string, dialect: string }> {
  const dialect = await detectSqlDialect(db as never)
  const client = db as unknown as { unsafe: (sql: string, params: unknown[]) => PromiseLike<unknown> }
  return {
    run: async (text, params) => client.unsafe(text, params),
    p: n => (dialect === 'postgres' ? `$${n}` : '?'),
    dialect,
  }
}

/** Write key-hours, replacing what each held. */
async function writeHours(rows: Array<TileUsageRow & { keyId: number, projectId: number, teamId: number }>): Promise<void> {
  if (rows.length === 0)
    return
  const { run, p, dialect } = await raw()
  const insert = `INSERT INTO tile_usage_hours (team_id, project_id, api_key_id, hour, tiles, tilejson, bytes, created_at, updated_at) VALUES (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)}, ${p(6)}, ${p(7)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) `
  const conflict = dialect === 'mysql'
    ? 'ON DUPLICATE KEY UPDATE tiles = VALUES(tiles), tilejson = VALUES(tilejson), bytes = VALUES(bytes), updated_at = CURRENT_TIMESTAMP'
    : 'ON CONFLICT (api_key_id, hour) DO UPDATE SET tiles = EXCLUDED.tiles, tilejson = EXCLUDED.tilejson, bytes = EXCLUDED.bytes, updated_at = CURRENT_TIMESTAMP'
  for (const row of rows)
    await run(insert + conflict, [row.teamId, row.projectId, row.keyId, row.hour, row.tiles, row.tilejson, row.bytes])
}

async function readCursor(): Promise<Date | null> {
  const rows = await db.selectFrom('tile_usage_cursors').select(['collected_until']).where('source', '=', TILE_USAGE_SOURCE).execute() as Array<{ collected_until?: string }>
  const at = rows[0]?.collected_until ? new Date(rows[0].collected_until) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}

async function writeCursor(at: Date): Promise<void> {
  const { run, p, dialect } = await raw()
  const insert = `INSERT INTO tile_usage_cursors (source, collected_until, created_at, updated_at) VALUES (${p(1)}, ${p(2)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) `
  const conflict = dialect === 'mysql'
    ? 'ON DUPLICATE KEY UPDATE collected_until = VALUES(collected_until), updated_at = CURRENT_TIMESTAMP'
    : 'ON CONFLICT (source) DO UPDATE SET collected_until = EXCLUDED.collected_until, updated_at = CURRENT_TIMESTAMP'
  await run(insert + conflict, [TILE_USAGE_SOURCE, at.toISOString()])
}

/**
 * Collect what the Worker counted since the cursor. Safe to run again and
 * concurrently: every write is the hour's full count.
 */
export async function collectTileUsage(options: CollectTileUsageOptions = {}): Promise<TileUsageCollection> {
  const settings = config.mapshq.tiles.usage
  const now = options.now ?? new Date()
  const window = collectionWindow(now, await readCursor(), settings)
  const base = { from: window.from.toISOString(), to: window.to.toISOString(), cursor: window.cursor.toISOString() }
  if (!options.ae && (!settings.accountId || !settings.apiToken))
    return { ...base, written: 0, unknownKeys: 0, skipped: 'not_configured' }
  if (window.to <= window.from)
    return { ...base, written: 0, unknownKeys: 0 }

  // Loaded on first use, like the key store's client.
  const ae = options.ae ?? new (await import('@stacksjs/ts-cloud/analytics-engine')).AnalyticsEngineProvider({ accountId: settings.accountId, apiToken: settings.apiToken, fetch: options.fetch })
  const rows = await readTileUsage(ae, settings.dataset, window.from, window.to)
  const keys = await keysByHash([...new Set(rows.map(row => row.keyHash))])
  const known = rows.flatMap((row) => {
    const key = keys.get(row.keyHash)
    return key ? [{ ...row, ...key }] : []
  })
  await writeHours(known)
  await writeCursor(window.cursor)
  return { ...base, written: known.length, unknownKeys: new Set(rows.filter(row => !keys.has(row.keyHash)).map(row => row.keyHash)).size }
}

/** A team's tile traffic over `[from, to)` days (`YYYY-MM-DD`), per day, oldest first. */
export async function tileUsageByDay(teamId: number, from: string, to: string, filters: { projectId?: number, keyId?: number } = {}): Promise<Array<{ day: string, tiles: number, tilejson: number, bytes: number }>> {
  let query = db.selectFrom('tile_usage_hours')
    .select(['hour', 'tiles', 'tilejson', 'bytes'])
    .where('team_id', '=', teamId)
    .where('hour', '>=', `${from}T00`)
    .where('hour', '<', `${to}T00`)
  if (filters.projectId !== undefined)
    query = query.where('project_id', '=', filters.projectId)
  if (filters.keyId !== undefined)
    query = query.where('api_key_id', '=', filters.keyId)
  const rows = await query.execute() as Array<{ hour: string, tiles: number | string, tilejson: number | string, bytes: number | string }>
  const days = new Map<string, { day: string, tiles: number, tilejson: number, bytes: number }>()
  for (const row of rows) {
    const day = String(row.hour).slice(0, 10)
    const total = days.get(day) ?? { day, tiles: 0, tilejson: 0, bytes: 0 }
    total.tiles += Number(row.tiles)
    total.tilejson += Number(row.tilejson)
    total.bytes += Number(row.bytes)
    days.set(day, total)
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
}

/** When collection last reached, ISO 8601, or `null` before the first run. */
export async function tileUsageCollectedUntil(): Promise<string | null> {
  return (await readCursor())?.toISOString() ?? null
}
