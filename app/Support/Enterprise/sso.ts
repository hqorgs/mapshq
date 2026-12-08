/**
 * Enterprise SSO (SAML 2.0 & OIDC) domain verification, SP metadata generation,
 * JIT team member provisioning, role mapping, and domain enforcement (#196).
 */

import { randomBytes } from 'node:crypto'
import { db } from '@stacksjs/database'
import SsoConnection from '../../Models/SsoConnection'
import User from '../../Models/User'

export interface SsoDomainRecord {
  domain: string
  verified: boolean
  token: string
}

export function createDomainRecord(domain: string): SsoDomainRecord {
  return {
    domain: domain.trim().toLowerCase(),
    verified: false,
    token: `mapshq-sso-verify=${randomBytes(16).toString('hex')}`,
  }
}

/** Generate SAML 2.0 Service Provider EntityDescriptor XML metadata for an SSO connection. */
export function buildSamlSpMetadata(publicId: string, origin: string): string {
  const base = origin.replace(/\/$/, '')
  const entityId = `${base}/api/sso/${publicId}/metadata.xml`
  const acsUrl = `${base}/api/sso/${publicId}/acs`
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entityId}">`,
    '  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">',
    '    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>',
    `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${acsUrl}" index="0" isDefault="true"/>`,
    '  </md:SPSSODescriptor>',
    '</md:EntityDescriptor>',
  ].join('\n')
}

/** Check whether an email's domain has an enabled, verified, enforced SSO connection (#196). */
export async function findEnforcedSsoForEmail(email: string): Promise<{ publicId: string, protocol: string, issuer: string, ssoUrl: string | null } | null> {
  const domain = email.split('@')[1]?.trim().toLowerCase()
  if (!domain) return null
  const conns = await SsoConnection.where('enabled', true).where('enforced', true).get()
  for (const conn of conns) {
    const domains = JSON.parse(conn.domains || '[]') as SsoDomainRecord[]
    if (domains.some(d => d.domain === domain && d.verified)) {
      return {
        publicId: conn.publicId,
        protocol: String(conn.protocol),
        issuer: String(conn.issuer),
        ssoUrl: conn.ssoUrl ?? null,
      }
    }
  }
  return null
}

/** Verify domain ownership against supplied DNS TXT records (injectable for tests and DNS resolvers). */
export function matchDomainTxtRecords(record: SsoDomainRecord, txtRecords: readonly string[]): boolean {
  return txtRecords.some(txt => txt.trim() === record.token)
}

export interface ParsedSsoAssertion {
  email: string
  name?: string
  groups: string[]
  issuer?: string
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, '\'')
}

/**
 * Parse and validate a SAML 2.0 XML Response/Assertion (raw XML or Base64-encoded).
 * Validates StatusCode (if present), Issuer (against expectedIssuer), and Conditions
 * NotBefore/NotOnOrAfter clock window, and extracts NameID email, name, and groups (#196).
 */
export function parseSamlResponse(
  raw: string,
  options: { expectedIssuer?: string, now?: Date, clockSkewSeconds?: number } = {},
): ParsedSsoAssertion {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error('Empty SAMLResponse payload')

  const xml = trimmed.startsWith('<')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf-8')
  if (!xml.includes('<')) throw new Error('Invalid SAMLResponse XML')

  // Check StatusCode when present in <samlp:Response>
  const statusMatch = xml.match(/<(?:[\w-]+:)?StatusCode\b[^>]*\bValue="([^"]+)"/i)
  if (statusMatch && !statusMatch[1]!.endsWith(':Success')) {
    throw new Error(`SAML authentication failed with status ${statusMatch[1]}`)
  }

  // Extract Issuer
  const issuerMatch = xml.match(/<(?:[\w-]+:)?Issuer\b[^>]*>([^<]+)<\/(?:[\w-]+:)?Issuer>/i)
  const issuer = issuerMatch ? decodeXmlEntities(issuerMatch[1]!.trim()) : undefined
  if (options.expectedIssuer && issuer && issuer.replace(/\/$/, '') !== options.expectedIssuer.replace(/\/$/, '')) {
    throw new Error(`SAML Issuer mismatch: expected "${options.expectedIssuer}", got "${issuer}"`)
  }

  // Validate Conditions NotBefore / NotOnOrAfter
  const nowMs = (options.now ?? new Date()).getTime()
  const skewMs = (options.clockSkewSeconds ?? 60) * 1000
  const condMatch = xml.match(/<(?:[\w-]+:)?Conditions\b([^>]*)>/i)
  if (condMatch) {
    const attrs = condMatch[1]!
    const notBefore = attrs.match(/\bNotBefore="([^"]+)"/i)?.[1]
    const notOnOrAfter = attrs.match(/\bNotOnOrAfter="([^"]+)"/i)?.[1]
    if (notBefore) {
      const nbMs = Date.parse(notBefore)
      if (!Number.isNaN(nbMs) && nbMs > nowMs + skewMs)
        throw new Error(`SAML assertion is not yet valid (NotBefore=${notBefore})`)
    }
    if (notOnOrAfter) {
      const noaMs = Date.parse(notOnOrAfter)
      if (!Number.isNaN(noaMs) && noaMs <= nowMs - skewMs)
        throw new Error(`SAML assertion has expired (NotOnOrAfter=${notOnOrAfter})`)
    }
  }

  // Extract NameID
  const nameIdMatch = xml.match(/<(?:[\w-]+:)?NameID\b[^>]*>([^<]+)<\/(?:[\w-]+:)?NameID>/i)
  let email = nameIdMatch ? decodeXmlEntities(nameIdMatch[1]!.trim()).toLowerCase() : ''

  // Extract SAML Attributes
  let name: string | undefined
  const groups: string[] = []
  const attrRegex = /<(?:[\w-]+:)?Attribute\b[^>]*\bName="([^"]+)"[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?Attribute>/gi
  for (const match of xml.matchAll(attrRegex)) {
    const attrName = match[1]!.toLowerCase()
    const body = match[2]!
    const values = [...body.matchAll(/<(?:[\w-]+:)?AttributeValue\b[^>]*>([^<]+)<\/(?:[\w-]+:)?AttributeValue>/gi)]
      .map(v => decodeXmlEntities(v[1]!.trim()))
      .filter(Boolean)
    if (!values.length) continue
    if (!email && (attrName === 'email' || attrName.endsWith('/emailaddress') || attrName === 'mail')) {
      email = values[0]!.toLowerCase()
    }
    else if (!name && (attrName === 'name' || attrName === 'displayname' || attrName.endsWith('/name'))) {
      name = values[0]
    }
    else if (attrName === 'groups' || attrName === 'group' || attrName === 'roles' || attrName === 'memberof' || attrName.endsWith('/group') || attrName.endsWith('/role')) {
      groups.push(...values)
    }
  }

  if (!email || !email.includes('@'))
    throw new Error('SAML assertion did not contain a valid email address')

  return { email, name, groups, issuer }
}

/**
 * Parse and validate an OIDC JWT ID token's claims (`iss`, `aud`, `exp`, `email`, `groups`).
 * Decodes base64url header/payload and enforces issuer, audience, expiry, and email_verified (#196).
 */
export function parseOidcIdToken(
  jwt: string,
  options: { expectedIssuer?: string, expectedAudience?: string, now?: Date, clockSkewSeconds?: number } = {},
): ParsedSsoAssertion {
  const parts = jwt.trim().split('.')
  if (parts.length !== 3 || !parts[0] || !parts[1])
    throw new Error('Invalid OIDC id_token JWT format')

  let payload: Record<string, unknown>
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf-8')
    payload = JSON.parse(json) as Record<string, unknown>
  }
  catch {
    throw new Error('Could not decode OIDC id_token payload')
  }

  const issuer = typeof payload.iss === 'string' ? payload.iss : undefined
  if (options.expectedIssuer && issuer && issuer.replace(/\/$/, '') !== options.expectedIssuer.replace(/\/$/, '')) {
    throw new Error(`OIDC issuer mismatch: expected "${options.expectedIssuer}", got "${issuer}"`)
  }
  if (options.expectedIssuer && !issuer) {
    throw new Error('OIDC id_token missing iss claim')
  }

  if (options.expectedAudience) {
    const aud = payload.aud
    const audiences = Array.isArray(aud) ? aud.map(String) : (typeof aud === 'string' ? [aud] : [])
    if (!audiences.includes(options.expectedAudience)) {
      throw new Error(`OIDC audience mismatch: expected "${options.expectedAudience}"`)
    }
  }

  const nowSec = Math.floor((options.now ?? new Date()).getTime() / 1000)
  const skew = options.clockSkewSeconds ?? 60
  if (typeof payload.exp === 'number' && payload.exp <= nowSec - skew) {
    throw new Error('OIDC id_token has expired')
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + skew) {
    throw new Error('OIDC id_token is not yet valid')
  }
  if (payload.email_verified === false) {
    throw new Error('OIDC id_token email is not verified')
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : ''
  if (!email || !email.includes('@'))
    throw new Error('OIDC id_token missing valid email claim')

  const name = typeof payload.name === 'string' ? payload.name.trim() : undefined
  const rawGroups = Array.isArray(payload.groups)
    ? payload.groups
    : (Array.isArray(payload.roles) ? payload.roles : [])
  const groups = rawGroups.map(String).filter(Boolean)

  return { email, name, groups, issuer }
}

/** Just-in-time provision (or look up) a user and attach them to the SSO team with mapped role (#196). */
export async function provisionSsoMember(params: {
  teamId: number
  email: string
  name?: string
  groups?: string[]
  defaultRole: string
  roleMapping: Record<string, string>
}): Promise<{ userId: number, role: string, created: boolean }> {
  const email = params.email.trim().toLowerCase()
  let user = await User.where('email', email).first()
  let created = false
  if (!user) {
    user = await User.create({
      name: params.name?.trim() || email.split('@')[0] || 'SSO Member',
      email,
      password: randomBytes(32).toString('hex'),
    })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
    created = true
  }

  let role = params.defaultRole || 'member'
  for (const grp of params.groups ?? []) {
    if (params.roleMapping[grp]) {
      role = params.roleMapping[grp]!
      break
    }
  }

  const existingMember = await db.selectFrom('team_members')
    .select(['id', 'role'])
    .where('team_id', '=', params.teamId)
    .where('user_id', '=', Number(user.id))
    .executeTakeFirst() as { id: number, role: string } | undefined

  if (existingMember) {
    if (existingMember.role !== role) {
      await db.updateTable('team_members').set({ role } as never).where('id', '=', existingMember.id).execute()
    }
  }
  else {
    await db.insertInto('team_members').values({
      team_id: params.teamId,
      user_id: Number(user.id),
      role,
      status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as never).execute()
  }

  return { userId: Number(user.id), role, created }
}
