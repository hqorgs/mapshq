/**
 * The key store the API edge Worker checks keys against (#62, ADR 0011).
 *
 * The edge Worker (cloud/workers/api-edge.ts) answers repeated `/v1/suggest`
 * and `/v1/search` requests from Cloudflare's cache, before they reach this
 * app. It cannot call `verifyApiKey`, so this module publishes, into the
 * Workers KV namespace it binds as `MAPSHQ_API_KEYS`, one entry per key whose
 * requests it may answer:
 *
 * - key: the SHA-256 hex of the full key (what `api_keys.key_hash` holds);
 * - value: `{ kind, origins, poi, expires? }` (`EdgeKeyStatus`).
 *
 * plus one `release` entry holding the release the API serves, which the
 * Worker puts in every cache key.
 *
 * A key is listed only when the shared answer is the whole answer for it, and
 * the edge can make every check the origin would make up front:
 *
 * - it has the `geocode` scope (or `*`), is not revoked, suspended or
 *   expired, and belongs to a project of a team that exists and is not
 *   suspended;
 * - it has no IP allowlist (the edge does not see the address the way the
 *   origin's check does);
 * - its project is not pinned to the EU or to a dedicated instance (this
 *   host refuses those, `EnforceRegion`), and has no private overlay places
 *   (#153), which are merged into the answer per project.
 *
 * Everything else is absent, and the Worker sends the request to the origin,
 * which answers it in full. Quotas, rate limits and spend caps are not
 * published: every request answered at the edge is replayed to the origin,
 * which counts and bills it and tells the Worker to stop answering for a key
 * it refuses (ADR 0011).
 *
 * Published like the tiles key store (app/Tiles/keyStatus.ts, the same diff in
 * app/Support/kvSync.ts): every five minutes from app/Scheduler.ts, and soon
 * after a key, a suspension, a plan, an overlay or the release changes. Without
 * credentials nothing is published, and the Worker, finding no entry, sends
 * every request to the origin.
 */

import type { KvProvider } from '@stacksjs/ts-cloud/kv'
import type { DesiredKvEntry, KvSyncResult } from '../Support/kvSync'
import type { EdgeKeyStatus } from './request'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { entitlementsFor } from '../Billing/entitlements'
import { poiEntitled } from '../Search/poiAccess'
import { readPointer } from '../Search/release'
import { kvFingerprint, syncKvNamespace } from '../Support/kvSync'
import { RELEASE_ENTRY } from './request'

/** The `api_keys` columns the publisher reads. */
export interface EdgeKeyRow {
  key_hash: string
  kind: string
  scopes: unknown
  allowed_origins: unknown
  allowed_ips: unknown
  expires_at: unknown
  revoked_at: unknown
  suspended_at: unknown
  owner_type: string
  owner_id: unknown
}

/** What the publisher knows about a key's project and team. */
export interface EdgeProjectFacts {
  teamSuspended: boolean
  /** The project is pinned to EU residency or bound to a dedicated instance. */
  pinned: boolean
  /** The project has private overlay places (#153). */
  overlays: boolean
  /** The team's plan includes points of interest (#145). */
  poi: boolean
}

export interface EdgeKeyPublishResult extends KvSyncResult {
  /** Why nothing was published, when nothing was. */
  skipped?: 'not_configured'
}

const KEY_HASH = /^[0-9a-f]{64}$/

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
 * What the store should say about one key, or null when the edge must leave
 * its requests to the origin. Pure: the project's facts are looked up by the
 * caller.
 */
export function edgeKeyStatus(row: EdgeKeyRow, project: EdgeProjectFacts, now: Date = new Date()): EdgeKeyStatus | null {
  if (row.owner_type !== 'Project' || project.teamSuspended || project.pinned || project.overlays)
    return null
  if (row.kind !== 'publishable' && row.kind !== 'secret')
    return null
  if (date(row.revoked_at) || date(row.suspended_at))
    return null
  const scopes = list(row.scopes)
  if (!scopes.includes('geocode') && !scopes.includes('*'))
    return null
  if (list(row.allowed_ips).length > 0)
    return null
  const expires = date(row.expires_at)
  if (expires && expires.getTime() <= now.getTime())
    return null
  // A secret key carries no origins: the origin refuses it from a browser, and so does the edge.
  const origins = row.kind === 'publishable'
    ? [...new Set(list(row.allowed_origins).map(origin => origin.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean))].sort()
    : []
  // A publishable key with no origin can never pass the origin's check.
  if (row.kind === 'publishable' && origins.length === 0)
    return null
  const status: EdgeKeyStatus = { kind: row.kind, origins, poi: project.poi }
  if (expires)
    status.expires = expires.getTime()
  return status
}

/** The JSON value and fingerprint for a status, keys in a fixed order so equal statuses fingerprint equally. */
export function edgeKeyEntry(status: EdgeKeyStatus): DesiredKvEntry {
  const value = JSON.stringify(status.expires === undefined
    ? { kind: status.kind, origins: status.origins, poi: status.poi }
    : { kind: status.kind, origins: status.origins, poi: status.poi, expires: status.expires })
  return { value, fingerprint: kvFingerprint(value), ...(status.expires === undefined ? {} : { expires: status.expires }) }
}

/** The `release` entry, or none when no release is loaded. */
export function releaseEntry(release: string | null | undefined): DesiredKvEntry | null {
  if (!release)
    return null
  return { value: release, fingerprint: kvFingerprint(release) }
}

/** The release the API serves now, from the pointer `activateRelease` writes; null without one. */
export function currentRelease(): string | null {
  try {
    return readPointer()?.release ?? null
  }
  catch {
    return null
  }
}

/**
 * Everything the store should hold now: an entry per key the edge may answer
 * for, by key hash, and the `release` entry. A fixed number of queries,
 * whatever the number of keys, plus one plan lookup per team.
 */
export async function desiredEdgeEntries(now: Date = new Date(), release: string | null = currentRelease()): Promise<Map<string, DesiredKvEntry>> {
  const desired = new Map<string, DesiredKvEntry>()
  const releaseValue = releaseEntry(release)
  if (releaseValue)
    desired.set(RELEASE_ENTRY, releaseValue)

  const rows = await db.selectFrom('api_keys')
    .select(['key_hash', 'kind', 'scopes', 'allowed_origins', 'allowed_ips', 'expires_at', 'revoked_at', 'suspended_at', 'owner_type', 'owner_id'])
    .where('owner_type', '=', 'Project')
    .whereNull('revoked_at')
    .whereNull('suspended_at')
    .execute() as unknown as EdgeKeyRow[]
  if (rows.length === 0)
    return desired

  const projectIds = [...new Set(rows.map(row => Number(row.owner_id)).filter(Number.isFinite))]
  const projects = projectIds.length
    ? await db.selectFrom('projects').select(['id', 'team_id', 'region', 'dedicated_instance_id']).where('id', 'in', projectIds).execute() as Array<{ id: number, team_id: number, region: string | null, dedicated_instance_id: string | null }>
    : []
  const teamIds = [...new Set(projects.map(project => Number(project.team_id)))]
  const teams = teamIds.length
    ? await db.selectFrom('teams').select(['id', 'suspended_at']).where('id', 'in', teamIds).execute() as Array<{ id: number, suspended_at: unknown }>
    : []
  const withOverlays = projectIds.length
    ? new Set((await db.selectFrom('overlay_places').select('project_id').where('project_id', 'in', projectIds).groupBy('project_id').execute() as Array<{ project_id: number }>).map(row => Number(row.project_id)))
    : new Set<number>()

  const suspended = new Set(teams.filter(team => date(team.suspended_at)).map(team => Number(team.id)))
  const existingTeams = new Set(teams.map(team => Number(team.id)))
  const poiByTeam = new Map<number, boolean>()
  for (const teamId of existingTeams) {
    if (suspended.has(teamId))
      continue
    poiByTeam.set(teamId, poiEntitled(await entitlementsFor(teamId)))
  }

  const facts = new Map<number, EdgeProjectFacts & { teamId: number }>()
  for (const project of projects) {
    const teamId = Number(project.team_id)
    if (!existingTeams.has(teamId))
      continue
    facts.set(Number(project.id), {
      teamId,
      teamSuspended: suspended.has(teamId),
      pinned: String(project.region ?? 'global').toLowerCase() === 'eu' || Boolean(project.dedicated_instance_id),
      overlays: withOverlays.has(Number(project.id)),
      poi: poiByTeam.get(teamId) ?? false,
    })
  }

  for (const row of rows) {
    const hash = String(row.key_hash).toLowerCase()
    const project = facts.get(Number(row.owner_id))
    // A key whose project or team is gone belongs to no one: absent, like the API's `no_project`.
    if (!KEY_HASH.test(hash) || !project)
      continue
    const status = edgeKeyStatus(row, project, now)
    if (status)
      desired.set(hash, edgeKeyEntry(status))
  }
  return desired
}

/** The names the store manages: key hashes and the release entry. */
export function managedByEdgeStore(name: string): boolean {
  return name === RELEASE_ENTRY || KEY_HASH.test(name)
}

export interface PublishEdgeKeysOptions {
  /** Override the Cloudflare client (tests); built from config otherwise. */
  kv?: KvProvider
  /** Override `fetch` for the client built from config (tests). */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
  now?: Date
  /** The release to publish; the live pointer's otherwise. */
  release?: string | null
}

/**
 * Bring the store in line with the database and the release pointer. Safe to
 * run concurrently and repeatedly.
 */
export async function publishEdgeKeys(options: PublishEdgeKeysOptions = {}): Promise<EdgeKeyPublishResult> {
  const settings = config.mapshq.edge.keys
  if (!options.kv && (!settings.accountId || !settings.apiToken))
    return { written: 0, unchanged: 0, removed: 0, skipped: 'not_configured' }

  // Loaded on first publish: the paths that queue a publish need none of it.
  const kv = options.kv ?? new (await import('@stacksjs/ts-cloud/kv')).KvProvider({ accountId: settings.accountId, apiToken: settings.apiToken, fetch: options.fetch })
  const now = options.now ?? new Date()
  const release = options.release === undefined ? currentRelease() : options.release
  return syncKvNamespace(kv, settings.namespace, () => desiredEdgeEntries(now, release), managedByEdgeStore, now)
}
