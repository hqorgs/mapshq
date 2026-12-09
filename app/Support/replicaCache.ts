/**
 * Short-TTL regional replica key & entitlement cache with push invalidation (#99).
 *
 * A read-only EU replica (`eu-central-1`) validates API keys and plan
 * entitlements without paying a ~90 ms cross-Atlantic round trip to the
 * primary database on every request. Keys are cached for at most `ttlMs`
 * (default 30 s) and pushed immediate invalidations via
 * `POST /api/internal/replica/invalidate` when a key is revoked, rotated, or
 * a team's plan changes.
 */

import { timingSafeEqual } from 'node:crypto'
import process from 'node:process'

export const DEFAULT_REPLICA_CACHE_TTL_MS = 30_000
export const REPLICA_SECRET_HEADER = 'x-mapshq-replica-secret'

export interface ReplicaKeyEntry {
  keyId: number
  teamId: number
  projectId: number
  scopes: string[]
  revoked: boolean
  suspended: boolean
  plan: string
  expiresAt: number
}

export interface ReplicaInvalidationPayload {
  keyIds?: number[]
  teamIds?: number[]
  clearAll?: boolean
}

export interface ReplicaPushOutcome {
  url: string
  ok: boolean
  status: number | null
  error?: string
}

export class ReplicaKeyCache {
  private readonly entries = new Map<number, ReplicaKeyEntry>()
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(options: { ttlMs?: number, now?: () => number } = {}) {
    this.ttlMs = Math.max(1_000, options.ttlMs ?? DEFAULT_REPLICA_CACHE_TTL_MS)
    this.now = options.now ?? (() => Date.now())
  }

  get(keyId: number): ReplicaKeyEntry | null {
    const entry = this.entries.get(keyId)
    if (!entry)
      return null
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(keyId)
      return null
    }
    return entry
  }

  set(entry: Omit<ReplicaKeyEntry, 'expiresAt'>, ttlMs = this.ttlMs): ReplicaKeyEntry {
    const full: ReplicaKeyEntry = { ...entry, expiresAt: this.now() + ttlMs }
    this.entries.set(entry.keyId, full)
    return full
  }

  invalidateKey(keyId: number): boolean {
    return this.entries.delete(keyId)
  }

  invalidateTeam(teamId: number): number {
    let removed = 0
    for (const [keyId, entry] of this.entries) {
      if (entry.teamId === teamId) {
        this.entries.delete(keyId)
        removed++
      }
    }
    return removed
  }

  apply(payload: ReplicaInvalidationPayload): { keys: number, teams: number, cleared: boolean } {
    if (payload.clearAll) {
      const size = this.entries.size
      this.entries.clear()
      return { keys: size, teams: 0, cleared: true }
    }
    let keys = 0
    let teams = 0
    for (const id of payload.keyIds ?? []) {
      if (this.invalidateKey(id))
        keys++
    }
    for (const id of payload.teamIds ?? [])
      teams += this.invalidateTeam(id)
    return { keys, teams, cleared: false }
  }

  clear(): void {
    this.entries.clear()
  }

  size(): number {
    return this.entries.size
  }
}

/** Shared in-process cache instance for the current API process. */
export const replicaKeyCache = new ReplicaKeyCache()

/** Constant-time verification of the replica push-invalidation shared secret. */
export function verifyReplicaSecret(provided: string | null | undefined, expected = process.env.MAPS_REPLICA_SECRET ?? ''): boolean {
  if (!provided || !expected)
    return false
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  if (a.length !== b.length)
    return false
  return timingSafeEqual(a, b)
}

/** Parses configured replica base URLs from `MAPS_REPLICA_URLS` (comma-separated). */
export function configuredReplicaUrls(raw = process.env.MAPS_REPLICA_URLS ?? ''): string[] {
  return raw
    .split(',')
    .map(u => u.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

/**
 * Sends a push invalidation to every configured regional replica.
 * No-ops cleanly when `MAPS_REPLICA_URLS` is empty (single-box deployment).
 */
export async function notifyReplicas(
  payload: ReplicaInvalidationPayload,
  options: {
    urls?: readonly string[]
    secret?: string
    timeoutMs?: number
    fetch?: typeof fetch
  } = {},
): Promise<ReplicaPushOutcome[]> {
  const urls = options.urls ?? configuredReplicaUrls()
  const secret = options.secret ?? (process.env.MAPS_REPLICA_SECRET ?? '')
  if (urls.length === 0 || !secret)
    return []

  const doFetch = options.fetch ?? fetch
  const timeoutMs = Math.max(250, options.timeoutMs ?? 2_000)

  return Promise.all(
    urls.map(async (base): Promise<ReplicaPushOutcome> => {
      const endpoint = `${base.replace(/\/+$/, '')}/api/internal/replica/invalidate`
      try {
        const res = await doFetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [REPLICA_SECRET_HEADER]: secret,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        })
        return { url: base, ok: res.ok, status: res.status }
      }
      catch (err) {
        return {
          url: base,
          ok: false,
          status: null,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    }),
  )
}
