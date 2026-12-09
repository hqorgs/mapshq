/**
 * Idempotency-Key support for mutating `/v1` POST endpoints.
 *
 * Scoped by `(teamId, method, pathname, Idempotency-Key)` and backed by
 * `@stacksjs/cache` (Redis in production, in-memory in tests). Prevents
 * duplicate billing or resource creation when clients retry after network
 * timeouts.
 *
 * - Same key + same payload fingerprint -> returns cached status/headers/body
 *   with `Idempotency-Replayed: true` (short-circuited before metering).
 * - Same key + different payload fingerprint -> `409 conflict`.
 * - Same key while original request is still in-flight -> `409 conflict`.
 * - 5xx or thrown errors release the in-flight lock so callers may retry.
 */

import { createHash } from 'node:crypto'
import { cache } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { ApiError, invalidParameter } from './ApiError'

export interface IdempotencyRecord {
  state: 'in_flight' | 'completed'
  fingerprint: string
  status?: number
  headers?: Record<string, string>
  body?: string
}

export interface IdempotencyContext {
  cacheKey: string
  fingerprint: string
  ttlSeconds: number
  committed: boolean
}

export interface IdempotentRequest {
  method: string
  url: string
  headers: Headers
  clone?: () => Request
  _maps?: { teamId: number }
  _idempotency?: IdempotencyContext
  _afterResponse?: Array<(outcome: { status: number, durationMs: number }) => void>
}

const VALID_KEY = /^[\x21-\x7E]{1,255}$/
const PRESERVED_HEADERS = ['content-type', 'x-mapshq-storage', 'x-mapshq-release', 'location'] as const

export function parseIdempotencyHeader(request: Pick<Request, 'headers'>): string | null {
  const raw = request.headers.get('idempotency-key')
  if (raw === null)
    return null
  const key = raw.trim()
  if (!key)
    return null
  const maxLen = config.mapshq.idempotency.maxKeyLength
  if (key.length > maxLen || !VALID_KEY.test(key))
    throw invalidParameter('Idempotency-Key', `Idempotency-Key must be 1 to ${maxLen} printable non-whitespace ASCII characters`)
  return key
}

export async function requestFingerprint(request: IdempotentRequest): Promise<string> {
  const path = new URL(request.url, 'http://localhost').pathname
  let rawBody = ''
  if (typeof request.clone === 'function') {
    try {
      rawBody = await request.clone().text()
    }
    catch {
      rawBody = ''
    }
  }
  return createHash('sha256')
    .update(`${request.method.toUpperCase()}\0${path}\0${rawBody}`)
    .digest('hex')
}

export function idempotencyCacheKey(teamId: number | string, method: string, pathname: string, key: string): string {
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 32)
  return `mapshq:idemp:${teamId}:${method.toUpperCase()}:${pathname}:${hash}`
}

/**
 * Check for an existing idempotency entry or claim an in-flight lock.
 * Returns a cached replay `Response` when the request already completed,
 * throws `409 conflict` on payload mismatch or concurrent duplicate, or
 * returns the new `IdempotencyContext` to be committed after execution.
 */
export async function beginIdempotency(request: IdempotentRequest): Promise<{ replay: Response } | { context: IdempotencyContext } | null> {
  const key = parseIdempotencyHeader(request)
  if (!key)
    return null

  const teamScope = request._maps?.teamId ?? 'anon'
  const pathname = new URL(request.url, 'http://localhost').pathname
  const cacheKey = idempotencyCacheKey(teamScope, request.method, pathname, key)
  const fingerprint = await requestFingerprint(request)

  const existing = await cache.get<IdempotencyRecord>(cacheKey)
  if (existing) {
    if (existing.state === 'in_flight')
      throw new ApiError('conflict', 'A request with this Idempotency-Key is already in progress; retry shortly')
    if (existing.fingerprint !== fingerprint)
      throw new ApiError('conflict', 'This Idempotency-Key was already used with a different request payload')
    const headers = new Headers(existing.headers ?? { 'Content-Type': 'application/json' })
    headers.set('Idempotency-Replayed', 'true')
    headers.set('Cache-Control', 'no-store')
    return { replay: new Response(existing.body ?? '', { status: existing.status ?? 200, headers }) }
  }

  const lockTtl = config.mapshq.idempotency.inFlightSeconds
  const acquired = await cache.add<IdempotencyRecord>(cacheKey, { state: 'in_flight', fingerprint }, lockTtl)
  if (!acquired)
    throw new ApiError('conflict', 'A request with this Idempotency-Key is already in progress; retry shortly')

  return {
    context: {
      cacheKey,
      fingerprint,
      ttlSeconds: config.mapshq.idempotency.ttlSeconds,
      committed: false,
    },
  }
}

/**
 * Persist a completed response under the request's `Idempotency-Key` (no-op if
 * no key was sent). Only 2xx–4xx responses are cached; 5xx responses release
 * the in-flight lock so callers can retry.
 */
export async function commitIdempotentResponse(request: unknown, response: Response): Promise<Response> {
  const ctx = (request as IdempotentRequest)._idempotency
  if (!ctx || ctx.committed)
    return response

  ctx.committed = true
  if (response.status >= 500) {
    await cache.del(ctx.cacheKey)
    return response
  }

  const body = await response.text()
  const savedHeaders: Record<string, string> = {}
  for (const name of PRESERVED_HEADERS) {
    const val = response.headers.get(name)
    if (val !== null)
      savedHeaders[name] = val
  }
  await cache.set<IdempotencyRecord>(
    ctx.cacheKey,
    {
      state: 'completed',
      fingerprint: ctx.fingerprint,
      status: response.status,
      headers: savedHeaders,
      body,
    },
    ctx.ttlSeconds,
  )
  return new Response(body, { status: response.status, headers: response.headers })
}

/** Release an uncommitted in-flight idempotency lock (e.g. when a handler threw). */
export async function releaseIdempotency(ctx: IdempotencyContext | undefined): Promise<void> {
  if (!ctx || ctx.committed)
    return
  ctx.committed = true
  await cache.del(ctx.cacheKey)
}
