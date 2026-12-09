/**
 * Server-minted short-lived client tokens (`POST /v1/tokens`).
 *
 * A secret API key mints a compact HMAC-SHA256 signed token (`mapshq_tok_<payload>.<sig>`)
 * with narrowed publishable scopes (`geocode`, `tiles`, `routing`), a short TTL
 * (60–3600 seconds, default 900s), and optional origin / subject constraints.
 * Ideal for mobile apps and embedded widgets where static publishable keys +
 * Origin headers are insufficient.
 *
 * Verification checks the live parent key row in `api_keys` so revoking or
 * suspending the minting secret key immediately invalidates every token it issued.
 */

import type { ApiKeyRecord } from '@stacksjs/auth'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { originAllowed } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { ApiError, invalidParameter } from './ApiError'
import { isKeyActive, PUBLISHABLE_SCOPES } from './apiKeys'

export interface ClientTokenClaims {
  v: 1
  /** Parent API key numeric ID. */
  kid: number
  /** Narrowed client scopes (subset of PUBLISHABLE_SCOPES & parent scopes). */
  sc: string[]
  /** Issued-at Unix timestamp (seconds). */
  iat: number
  /** Expiration Unix timestamp (seconds). */
  exp: number
  /** Optional allowed browser origins. */
  ori?: string[]
  /** Optional caller-chosen subject identifier (e.g. session or user id). */
  sub?: string
  /** Optional per-subject requests-per-second cap (clamped to the team's plan limit). */
  rps?: number
}

export interface MintClientTokenOptions {
  scopes?: string[]
  ttlSeconds?: number
  origins?: string[]
  subject?: string
  ratePerSecond?: number
}

export interface MintedClientToken {
  token: string
  expiresAt: string
  expiresIn: number
  scopes: string[]
  origins?: string[]
  subject?: string
  ratePerSecond?: number
}

const PARENT_CACHE_TTL_MS = 15_000
const MAX_PARENT_CACHE = 10_000
const parentKeyCache = new Map<number, { record: ApiKeyRecord | null, until: number }>()

function isTestEnv(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.BUN_TEST)
}

/** Evict a cached parent key immediately after revoke/suspend/rotation. */
export function invalidateClientTokenParent(keyId?: number): void {
  if (keyId === undefined)
    parentKeyCache.clear()
  else
    parentKeyCache.delete(keyId)
}

export type ClientTokenVerification =
  | { ok: true, key: ApiKeyRecord, claims: ClientTokenClaims }
  | { ok: false, reason: 'unknown' | 'expired' | 'revoked' | 'suspended' | 'origin' | 'scope', message: string }

function signingSecret(): string {
  const key = String(config.app?.key ?? '').trim()
  return key || 'mapshq-local-dev-client-token-secret'
}

function sign(encodedPayload: string): string {
  return createHmac('sha256', signingSecret())
    .update(`mapshq-client-token-v1:${encodedPayload}`)
    .digest('base64url')
}

function parseList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== 'string' || !value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  }
  catch {
    return []
  }
}

function parseDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return value
  const text = String(value)
  const date = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(text) ? `${text.replace(' ', 'T')}Z` : text)
  return Number.isNaN(date.getTime()) ? null : date
}

function validateTokenOrigin(origin: string): void {
  if (origin === '*' || origin === 'null')
    throw invalidParameter('origins', `Allowed origin "${origin}" is too broad; specify a scheme and host`)
  const normalized = origin.replace(/^(https?:\/\/)\*\./i, '$1sub.')
  let parsed: URL
  try {
    parsed = new URL(normalized)
  }
  catch {
    throw invalidParameter('origins', `Allowed origin "${origin}" is not a valid URL origin`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    throw invalidParameter('origins', `Allowed origin "${origin}" must use http:// or https://`)
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== ''))
    throw invalidParameter('origins', `Allowed origin "${origin}" must be an origin without path, query, or credentials`)
}

/** Whether a candidate credential carries the signed client-token prefix. */
export function isClientToken(value: string | null | undefined): boolean {
  if (!value) return false
  return value.startsWith(config.mapshq.tokens.prefix)
}

/** Mint a signed short-lived client token backed by `parentKey`. */
export function mintClientToken(parentKey: ApiKeyRecord, options: MintClientTokenOptions = {}, nowMs = Date.now()): MintedClientToken {
  if (parentKey.kind !== 'secret')
    throw new ApiError('scope_not_allowed', 'Only secret API keys may mint short-lived client tokens')

  const { defaultTtlSeconds, minTtlSeconds, maxTtlSeconds, prefix } = config.mapshq.tokens
  const rawTtl = options.ttlSeconds ?? defaultTtlSeconds
  if (!Number.isInteger(rawTtl) || rawTtl < minTtlSeconds || rawTtl > maxTtlSeconds)
    throw invalidParameter('ttl_seconds', `ttl_seconds must be an integer between ${minTtlSeconds} and ${maxTtlSeconds}`)

  const parentHasAll = parentKey.scopes.includes('*')
  const allowedByParent = PUBLISHABLE_SCOPES.filter(s => parentHasAll || parentKey.scopes.includes(s))
  const requestedScopes = options.scopes?.length ? [...new Set(options.scopes.map(s => s.trim()).filter(Boolean))] : [...allowedByParent]

  if (requestedScopes.length === 0)
    throw new ApiError('scope_not_allowed', 'This secret key holds no publishable scopes (geocode, tiles, routing) to delegate')

  for (const scope of requestedScopes) {
    if (!(PUBLISHABLE_SCOPES as readonly string[]).includes(scope))
      throw invalidParameter('scopes', `Client tokens may only hold client scopes (${PUBLISHABLE_SCOPES.join(', ')}); "${scope}" is server-only`)
    if (!parentHasAll && !parentKey.scopes.includes(scope))
      throw new ApiError('scope_not_allowed', `The minting key does not hold the "${scope}" scope`)
  }

  let origins: string[] | undefined
  if (options.origins?.length) {
    origins = [...new Set(options.origins.map(o => o.trim()).filter(Boolean))]
    if (origins.length > 20)
      throw invalidParameter('origins', 'origins may list at most 20 entries')
    for (const origin of origins)
      validateTokenOrigin(origin)
  }

  let subject: string | undefined
  if (options.subject !== undefined) {
    const trimmed = options.subject.trim()
    if (!trimmed || trimmed.length > 128)
      throw invalidParameter('subject', 'subject must be between 1 and 128 characters')
    subject = trimmed
  }

  let ratePerSecond: number | undefined
  if (options.ratePerSecond !== undefined) {
    if (!Number.isInteger(options.ratePerSecond) || options.ratePerSecond < 1 || options.ratePerSecond > 1000)
      throw invalidParameter('rate_per_second', 'rate_per_second must be an integer between 1 and 1000')
    ratePerSecond = options.ratePerSecond
  }

  const iat = Math.floor(nowMs / 1000)
  const exp = iat + rawTtl
  const claims: ClientTokenClaims = {
    v: 1,
    kid: parentKey.id,
    sc: requestedScopes,
    iat,
    exp,
    ...(origins ? { ori: origins } : {}),
    ...(subject ? { sub: subject } : {}),
    ...(ratePerSecond !== undefined ? { rps: ratePerSecond } : {}),
  }

  const encoded = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url')
  const signature = sign(encoded)
  return {
    token: `${prefix}${encoded}.${signature}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    expiresIn: rawTtl,
    scopes: requestedScopes,
    ...(origins ? { origins } : {}),
    ...(subject ? { subject } : {}),
    ...(ratePerSecond !== undefined ? { ratePerSecond } : {}),
  }
}

async function loadParentKey(kid: number, useCache: boolean): Promise<ApiKeyRecord | null> {
  const now = Date.now()
  if (useCache) {
    const hit = parentKeyCache.get(kid)
    if (hit && hit.until > now)
      return hit.record
  }
  const row = await db.selectFrom('api_keys').where('id', '=', kid).selectAll().executeTakeFirst() as Record<string, unknown> | undefined
  const record: ApiKeyRecord | null = row
    ? {
        id: Number(row.id),
        uuid: row.uuid == null ? null : String(row.uuid),
        ownerType: String(row.owner_type),
        ownerId: String(row.owner_id),
        name: String(row.name),
        kind: row.kind === 'publishable' ? 'publishable' : 'secret',
        prefix: String(row.prefix ?? ''),
        hint: String(row.hint ?? ''),
        scopes: parseList(row.scopes),
        allowedOrigins: parseList(row.allowed_origins),
        allowedIps: parseList(row.allowed_ips),
        expiresAt: parseDate(row.expires_at),
        lastUsedAt: parseDate(row.last_used_at),
        revokedAt: parseDate(row.revoked_at),
        suspendedAt: parseDate(row.suspended_at),
        createdAt: parseDate(row.created_at),
      }
    : null
  if (useCache) {
    if (parentKeyCache.size >= MAX_PARENT_CACHE)
      parentKeyCache.delete(parentKeyCache.keys().next().value!)
    parentKeyCache.set(kid, { record, until: now + PARENT_CACHE_TTL_MS })
  }
  return record
}

/** Verify a signed short-lived client token against its signature, expiry, origin, scopes, and live parent key. */
export async function verifyClientToken(
  rawToken: string,
  options: { scopes?: readonly string[], origin?: string | null, nowMs?: number, useCache?: boolean } = {},
): Promise<ClientTokenVerification> {
  const prefix = config.mapshq.tokens.prefix
  if (!rawToken.startsWith(prefix))
    return { ok: false, reason: 'unknown', message: 'The client token is not valid.' }

  const body = rawToken.slice(prefix.length)
  const dot = body.indexOf('.')
  if (dot <= 0 || dot === body.length - 1 || body.includes('.', dot + 1))
    return { ok: false, reason: 'unknown', message: 'The client token is malformed.' }

  const encoded = body.slice(0, dot)
  const givenSig = body.slice(dot + 1)
  const expectedSig = sign(encoded)
  const givenBuf = Buffer.from(givenSig)
  const expectedBuf = Buffer.from(expectedSig)
  if (givenBuf.length !== expectedBuf.length || !timingSafeEqual(givenBuf, expectedBuf))
    return { ok: false, reason: 'unknown', message: 'The client token signature is not valid.' }

  let claims: ClientTokenClaims
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<ClientTokenClaims>
    if (parsed.v !== 1 || typeof parsed.kid !== 'number' || !Array.isArray(parsed.sc) || typeof parsed.exp !== 'number' || typeof parsed.iat !== 'number')
      return { ok: false, reason: 'unknown', message: 'The client token payload is not valid.' }
    claims = parsed as ClientTokenClaims
  }
  catch {
    return { ok: false, reason: 'unknown', message: 'The client token payload could not be decoded.' }
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000)
  if (claims.exp <= nowSec)
    return { ok: false, reason: 'expired', message: 'The client token has expired.' }

  const useCache = options.useCache ?? !isTestEnv()
  const parent = await loadParentKey(claims.kid, useCache)
  if (!parent)
    return { ok: false, reason: 'unknown', message: 'The parent API key for this token no longer exists.' }

  if (parent.revokedAt)
    return { ok: false, reason: 'revoked', message: 'The parent API key for this token has been revoked.' }
  if (!isKeyActive(parent, new Date(options.nowMs ?? Date.now())))
    return { ok: false, reason: 'expired', message: 'The parent API key for this token has expired.' }
  if (parent.suspendedAt)
    return { ok: false, reason: 'suspended', message: 'The parent API key for this token is suspended.' }

  if (claims.ori?.length) {
    const origin = options.origin?.toLowerCase()
    if (!origin || !originAllowed(origin, claims.ori))
      return { ok: false, reason: 'origin', message: 'This client token may not be used from this origin.' }
  }

  const requiredScopes = options.scopes ?? []
  const parentHasAll = parent.scopes.includes('*')
  for (const scope of requiredScopes) {
    if (!claims.sc.includes(scope) || (!parentHasAll && !parent.scopes.includes(scope)))
      return { ok: false, reason: 'scope', message: `This client token lacks the "${scope}" scope.` }
  }

  // Present the token as a publishable-kind key with narrowed scopes so browser
  // requests are permitted while server-only checks continue to refuse it.
  const delegatedKey: ApiKeyRecord = {
    ...parent,
    kind: 'publishable',
    scopes: claims.sc,
    allowedOrigins: claims.ori ?? [],
  }
  return { ok: true, key: delegatedKey, claims }
}
