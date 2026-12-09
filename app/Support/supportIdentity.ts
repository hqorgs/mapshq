/**
 * HQ.support signed customer identity (#108).
 *
 * Signs non-sensitive team context (user id, email, name, team id, plan,
 * current monthly usage, optional last error request id) with HMAC-SHA256 so
 * HQ.support can verify the requester without ever receiving API keys or
 * secrets.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

export interface SupportIdentityClaims {
  userId: string
  email: string
  name: string
  teamId: string
  plan: string
  usageMonth: number
  lastErrorRequestId?: string
  issuedAt: number
}

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{4,80}$/

/** Canonical payload string signed by HMAC-SHA256. Never includes API keys or secrets. */
export function canonicalSupportClaims(claims: SupportIdentityClaims): string {
  return JSON.stringify({
    userId: claims.userId,
    email: claims.email,
    name: claims.name,
    teamId: claims.teamId,
    plan: claims.plan,
    usageMonth: claims.usageMonth,
    ...(claims.lastErrorRequestId ? { lastErrorRequestId: claims.lastErrorRequestId } : {}),
    issuedAt: claims.issuedAt,
  })
}

/** Sanitizes an optional client-provided request id before including it in signed support claims. */
export function sanitizeRequestId(raw: unknown): string | undefined {
  if (typeof raw !== 'string')
    return undefined
  const trimmed = raw.trim()
  return REQUEST_ID_RE.test(trimmed) ? trimmed : undefined
}

/** Signs support identity claims with HMAC-SHA256 hex. */
export function signSupportIdentity(claims: SupportIdentityClaims, secret: string): string {
  if (!secret)
    throw new Error('HQ.support signing secret is not configured')
  return createHmac('sha256', secret).update(canonicalSupportClaims(claims)).digest('hex')
}

/** Constant-time HMAC-SHA256 verification; rejects any tampered claim or signature. */
export function verifySupportIdentity(claims: SupportIdentityClaims, signature: string, secret: string): boolean {
  if (!secret || !signature || !/^[0-9a-f]{64}$/i.test(signature))
    return false
  const expected = signSupportIdentity(claims, secret)
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'))
}
