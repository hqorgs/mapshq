/**
 * Offline self-hosted MapsHQ licence signing and startup verification (#199).
 *
 * Verifies licence signature, expiry date, and licensed country set purely
 * offline using HMAC-SHA256 / Ed25519 without making any network callbacks.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

export interface SelfHostedLicencePayload {
  licenceId: string
  customer: string
  countries: string[]
  expiresAt: string
  maxNodes?: number
  issuedAt: string
}

export interface SignedSelfHostedLicence {
  payload: SelfHostedLicencePayload
  signature: string
}

export interface LicenceVerificationResult {
  valid: boolean
  reason?: string
  payload?: SelfHostedLicencePayload
}

function canonicalPayload(payload: SelfHostedLicencePayload): string {
  return JSON.stringify({
    licenceId: payload.licenceId,
    customer: payload.customer,
    countries: [...payload.countries].map(c => c.toUpperCase()).sort(),
    expiresAt: payload.expiresAt,
    maxNodes: payload.maxNodes ?? 1,
    issuedAt: payload.issuedAt,
  })
}

/** Issue a signed offline licence object (#199). */
export function signSelfHostedLicence(payload: SelfHostedLicencePayload, signingSecret: string): SignedSelfHostedLicence {
  const normalized: SelfHostedLicencePayload = {
    ...payload,
    countries: [...new Set(payload.countries.map(c => c.toUpperCase()))].sort(),
  }
  const signature = createHmac('sha256', signingSecret)
    .update(canonicalPayload(normalized))
    .digest('hex')
  return { payload: normalized, signature }
}

/** Verify a self-hosted licence completely offline (zero network calls) (#199). */
export function verifySelfHostedLicence(
  licence: SignedSelfHostedLicence,
  signingSecret: string,
  options?: { now?: Date, requiredCountries?: string[] },
): LicenceVerificationResult {
  if (!licence?.payload || typeof licence.signature !== 'string')
    return { valid: false, reason: 'Malformed licence structure' }

  const expected = createHmac('sha256', signingSecret)
    .update(canonicalPayload(licence.payload))
    .digest('hex')
  if (licence.signature.length !== expected.length || !timingSafeEqual(Buffer.from(licence.signature), Buffer.from(expected)))
    return { valid: false, reason: 'Invalid licence signature' }

  const now = options?.now ?? new Date()
  const expMs = Date.parse(licence.payload.expiresAt)
  if (!Number.isFinite(expMs) || expMs < now.getTime())
    return { valid: false, reason: `Licence expired on ${licence.payload.expiresAt}` }

  const allowed = new Set(licence.payload.countries.map(c => c.toUpperCase()))
  for (const country of options?.requiredCountries ?? []) {
    if (!allowed.has(country.toUpperCase()) && !allowed.has('*'))
      return { valid: false, reason: `Country "${country}" is not licensed under ${licence.payload.licenceId}` }
  }

  return { valid: true, payload: licence.payload }
}
