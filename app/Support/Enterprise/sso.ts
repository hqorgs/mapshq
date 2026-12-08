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
