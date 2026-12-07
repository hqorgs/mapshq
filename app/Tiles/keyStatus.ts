/**
 * The key-status store tiles.mapshq.org checks keys against (#159).
 *
 * Tiles are served by a Cloudflare Worker, not by this app, so the Worker
 * cannot call `verifyApiKey`. Instead this module publishes, into a Workers
 * KV namespace the Worker binds as `MAPSHQ_KEYS`, one entry per key that may
 * load tiles right now:
 *
 * - key: the SHA-256 hex of the full key, the same digest `api_keys.key_hash`
 *   holds, so the plaintext never leaves the database's hash;
 * - value: `{ "active": true, "origins": [...], "expires"?: <unix ms> }`.
 *
 * A key may load tiles when it is publishable (secret keys never go in tile
 * URLs, ADR 0004), has the `tiles` scope (or `*`), is not revoked, expired or
 * suspended, and belongs to a project of a team that is not suspended. Every
 * other key is absent, which the Worker answers with `invalid_key`, as the API
 * does for a revoked key.
 *
 * Publishing is a diff: each entry carries a fingerprint of its value in its
 * KV metadata, so a run writes only entries that changed and deletes only
 * entries that should no longer be there. It runs from app/Scheduler.ts every
 * five minutes, and at once (app/Listeners/Tiles/PublishTileKeys.ts) after a
 * key or a suspension changes. A change reaches the edge within KV's
 * propagation (about a minute) plus the Worker's one-minute memory.
 *
 * Without `config.mapshq.tiles.keys` credentials nothing is published, and
 * the Worker, finding no entry, refuses every key.
 */

import type { KvEntry, KvKey, KvProvider } from '@stacksjs/ts-cloud/kv'
import { createHash } from 'node:crypto'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'

/** What the Worker reads for a key (wildloop `cloud/workers/mapshq-tiles.ts` `KeyStatus`). */
export interface TileKeyStatus {
  active: true
  /** Origins a browser may load tiles from: exact (`https://shop.example`) or a subdomain wildcard (`https://*.example.com`). */
  origins: string[]
  /** When the key stops working, in Unix milliseconds; absent for a key without an expiry. */
  expires?: number
}

/** The `api_keys` columns the publisher reads. */
export interface TileKeyRow {
  key_hash: string
  kind: string
  scopes: unknown
  allowed_origins: unknown
  expires_at: unknown
  revoked_at: unknown
  suspended_at: unknown
  owner_type: string
  owner_id: unknown
}

/** One entry the store should hold. */
export interface DesiredTileKey {
  status: TileKeyStatus
  /** The JSON written as the value. */
  value: string
  /** The value's fingerprint, kept in the entry's metadata. */
  fingerprint: string
}

export interface TileKeyPublishResult {
  /** Entries written because they were new or had changed. */
  written: number
  /** Entries already correct. */
  unchanged: number
  /** Entries deleted because their key may no longer load tiles. */
  removed: number
  /** Why nothing was published, when nothing was. */
  skipped?: 'not_configured'
}

/** A key's SHA-256 hex: what `api_keys.key_hash` holds and what the store is keyed by. */
const KEY_HASH = /^[0-9a-f]{64}$/

/** KV refuses an expiry less than this far ahead. */
const KV_MIN_EXPIRY_SECONDS = 60

function list(value: unknown): string[] {
  if (Array.isArray(value))
    return value.map(String)
  if (typeof value !== 'string' || value === '')
    return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  }
  catch {
    return []
  }
}

function date(value: unknown): Date | null {
  if (value === null || value === undefined || value === '')
    return null
  const parsed = value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/**
 * What the store should say about one key, or null when the key may not load
 * tiles now. Pure: the team's suspension is looked up by the caller.
 */
export function tileKeyStatus(row: TileKeyRow, teamSuspended: boolean, now: Date = new Date()): TileKeyStatus | null {
  if (row.kind !== 'publishable' || row.owner_type !== 'Project' || teamSuspended)
    return null
  if (date(row.revoked_at) || date(row.suspended_at))
    return null
  const scopes = list(row.scopes)
  if (!scopes.includes('tiles') && !scopes.includes('*'))
    return null
  const expires = date(row.expires_at)
  if (expires && expires.getTime() <= now.getTime())
    return null
  const origins = [...new Set(list(row.allowed_origins).map(origin => origin.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean))].sort()
  return expires ? { active: true, origins, expires: expires.getTime() } : { active: true, origins }
}

/** The JSON value and its fingerprint for a status. Keys in a fixed order, so equal statuses fingerprint equally. */
export function tileKeyEntry(status: TileKeyStatus): DesiredTileKey {
  const value = JSON.stringify(status.expires === undefined
    ? { active: status.active, origins: status.origins }
    : { active: status.active, origins: status.origins, expires: status.expires })
  return { status, value, fingerprint: createHash('sha256').update(value).digest('hex').slice(0, 16) }
}

/**
 * Every key that may load tiles now, by key hash. Three queries, whatever the
 * number of keys: publishable keys still standing, their projects' teams, and
 * which of those teams are suspended.
 */
export async function desiredTileKeys(now: Date = new Date()): Promise<Map<string, DesiredTileKey>> {
  const rows = await db.selectFrom('api_keys')
    .select(['key_hash', 'kind', 'scopes', 'allowed_origins', 'expires_at', 'revoked_at', 'suspended_at', 'owner_type', 'owner_id'])
    .where('owner_type', '=', 'Project')
    .where('kind', '=', 'publishable')
    .whereNull('revoked_at')
    .whereNull('suspended_at')
    .execute() as unknown as TileKeyRow[]
  if (rows.length === 0)
    return new Map()

  const projectIds = [...new Set(rows.map(row => Number(row.owner_id)).filter(Number.isFinite))]
  const projects = projectIds.length
    ? await db.selectFrom('projects').select(['id', 'team_id']).where('id', 'in', projectIds).execute() as Array<{ id: number, team_id: number }>
    : []
  const teamOf = new Map(projects.map(project => [Number(project.id), Number(project.team_id)]))
  const teamIds = [...new Set(teamOf.values())]
  const teams = teamIds.length
    ? await db.selectFrom('teams').select(['id', 'suspended_at']).where('id', 'in', teamIds).execute() as Array<{ id: number, suspended_at: unknown }>
    : []
  const suspended = new Set(teams.filter(team => date(team.suspended_at)).map(team => Number(team.id)))
  const existingTeams = new Set(teams.map(team => Number(team.id)))

  const desired = new Map<string, DesiredTileKey>()
  for (const row of rows) {
    const hash = String(row.key_hash).toLowerCase()
    const teamId = teamOf.get(Number(row.owner_id))
    // A key whose project or team is gone belongs to no one: absent, like the API's `no_project`.
    if (!KEY_HASH.test(hash) || teamId === undefined || !existingTeams.has(teamId))
      continue
    const status = tileKeyStatus(row, suspended.has(teamId), now)
    if (status)
      desired.set(hash, tileKeyEntry(status))
  }
  return desired
}

/** What a run would change: entries to write and keys to delete. */
export function diffTileKeys(desired: Map<string, DesiredTileKey>, current: KvKey[], now: Date = new Date()): { put: KvEntry[], remove: string[], unchanged: number } {
  const published = new Map<string, string | undefined>()
  for (const key of current) {
    // Only key hashes are ours to manage; anything else in the namespace is left alone.
    if (KEY_HASH.test(key.name))
      published.set(key.name, (key.metadata as { v?: string } | undefined)?.v)
  }

  const put: KvEntry[] = []
  let unchanged = 0
  for (const [hash, entry] of desired) {
    if (published.get(hash) === entry.fingerprint) {
      unchanged++
      continue
    }
    const expiration = entry.status.expires === undefined ? undefined : Math.floor(entry.status.expires / 1000)
    put.push({
      key: hash,
      value: entry.value,
      metadata: { v: entry.fingerprint },
      // KV drops the entry itself at the key's expiry, so it goes even if no
      // run happens then. The Worker checks `expires` too, so an expiry KV
      // would refuse (under a minute ahead) is simply left to the value.
      ...(expiration !== undefined && expiration >= Math.floor(now.getTime() / 1000) + KV_MIN_EXPIRY_SECONDS ? { expiration } : {}),
    })
  }
  const remove = [...published.keys()].filter(hash => !desired.has(hash))
  return { put, remove, unchanged }
}

/** The namespace id, looked up (and created if missing) once per process and title. */
const namespaceIds = new Map<string, string>()

/** Forget the cached namespace id (tests). */
export function clearTileKeyNamespaceCache(): void {
  namespaceIds.clear()
}

export interface PublishTileKeysOptions {
  /** Override the Cloudflare client (tests); built from config otherwise. */
  kv?: KvProvider
  /** Override `fetch` for the client built from config (tests). */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
  now?: Date
}

/**
 * Bring the store in line with the database: write what is new or changed,
 * delete what should no longer be there. Safe to run concurrently and
 * repeatedly; the last run to finish leaves the store as the database was
 * when it started.
 */
export async function publishTileKeys(options: PublishTileKeysOptions = {}): Promise<TileKeyPublishResult> {
  const settings = config.mapshq.tiles.keys
  if (!options.kv && (!settings.accountId || !settings.apiToken))
    return { written: 0, unchanged: 0, removed: 0, skipped: 'not_configured' }

  // Loaded on first publish: the suspension and abuse paths import this module, and need none of it.
  const kv = options.kv ?? new (await import('@stacksjs/ts-cloud/kv')).KvProvider({ accountId: settings.accountId, apiToken: settings.apiToken, fetch: options.fetch })
  const now = options.now ?? new Date()

  let namespaceId = namespaceIds.get(settings.namespace)
  if (!namespaceId) {
    const { namespace } = await kv.ensureNamespace(settings.namespace)
    namespaceId = namespace!.id
    namespaceIds.set(settings.namespace, namespaceId)
  }

  try {
    const [desired, current] = await Promise.all([desiredTileKeys(now), kv.listKeys(namespaceId)])
    const { put, remove, unchanged } = diffTileKeys(desired, current, now)
    if (put.length)
      await kv.putMany(namespaceId, put)
    if (remove.length)
      await kv.deleteMany(namespaceId, remove)
    return { written: put.length, unchanged, removed: remove.length }
  }
  catch (error) {
    // The namespace may have been deleted and created again under the same
    // title: the job's retry looks the id up afresh rather than repeating it.
    namespaceIds.delete(settings.namespace)
    throw error
  }
}

/**
 * Publish soon, after a key or a suspension changed. Queued as a unique job
 * until it starts processing, so a burst of changes (a team's keys revoked
 * one by one) queues one run, and a change made while a run is underway
 * queues the next. Never throws: the change that asked has already happened,
 * and the scheduled run catches up within five minutes.
 */
export async function queueTileKeyPublish(): Promise<void> {
  try {
    const { Jobs } = await import('@stacksjs/queue')
    await Jobs.make('PublishTileKeysJob').unique({ until: 'processing', for: 300 }).dispatch()
  }
  catch (error) {
    const { log } = await import('@stacksjs/logging')
    log.warn(`[tiles] queueing a key-status publish failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
