/**
 * Push invalidation to regional read-only replicas (#99).
 *
 * A replica (`eu-central-1`) checks API keys and plan entitlements through
 * the framework's own in-process caches (`config.auth.apiKeys.cacheTtlSeconds`,
 * 30 s), so it does not pay a cross-Atlantic round trip to the primary
 * database on every request. When a key is revoked or rotated, the primary
 * pushes `POST /api/internal/replica/invalidate` and the replica forgets them
 * at once instead of when the cached check expires.
 */

import { config } from '@stacksjs/config'
import { verifySharedSecret } from './sharedSecret'

export const REPLICA_SECRET_HEADER = 'x-mapshq-replica-secret'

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

/** Constant-time verification of the replica push-invalidation shared secret. */
export function verifyReplicaSecret(provided: string | null | undefined, expected = config.mapshq.replica.secret): boolean {
  return verifySharedSecret(provided, expected)
}

/** Parses configured replica base URLs from `config.mapshq.replica.urls` (comma-separated). */
export function configuredReplicaUrls(raw = config.mapshq.replica.urls): string[] {
  return raw
    .split(',')
    .map(u => u.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

/**
 * Sends a push invalidation to every configured regional replica.
 * No-ops cleanly when `config.mapshq.replica.urls` is empty (single-box deployment).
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
  const secret = options.secret ?? config.mapshq.replica.secret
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
