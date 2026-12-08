import type { TeamAuthRequest } from '@stacksjs/auth'
import { randomBytes } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { entitlementsFor } from '../../Billing/entitlements'
import SsoConnection, { SSO_PROTOCOLS } from '../../Models/SsoConnection'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { buildSamlSpMetadata, createDomainRecord, findEnforcedSsoForEmail, matchDomainTxtRecords, provisionSsoMember, type SsoDomainRecord } from '../../Support/Enterprise/sso'

function originUrl(): string {
  const raw = String(config.app.url || 'https://mapshq.org').replace(/\/$/, '')
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
}

/**
 * Enterprise SSO (SAML 2.0 & OIDC) management & sign-in callback Action (#196):
 * - `POST /api/sso/connections` — create/configure an SSO connection (Business/Enterprise gated)
 * - `POST /api/sso/{id}/verify-domain` — verify DNS TXT record & enable enforcement
 * - `GET  /api/sso/{id}/metadata.xml` — SAML 2.0 SP metadata XML
 * - `POST /api/sso/{id}/acs` & `POST /api/sso/{id}/oidc/callback` — JIT member provisioning
 * - `GET  /api/sso/check?email=` — check whether domain enforces SSO (blocks password login)
 */
export default new Action({
  name: 'SsoAction',
  description: 'Configure and handle Enterprise SAML 2.0 / OIDC Single Sign-On',
  method: 'GET',

  responses: {
    200: { description: 'SSO metadata, check result, or JIT login result' },
    201: { description: 'SSO connection created' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'not_found', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const url = new URL(request.url)
      const path = url.pathname
      const id = String(request.getParam?.('id') ?? '').trim()

      // Public domain enforcement check (used by login form to block password login on enforced domains)
      if (path.endsWith('/sso/check')) {
        const email = String(request.get('email') ?? '').trim()
        const enforced = await findEnforcedSsoForEmail(email)
        return new Response(JSON.stringify({
          enforced: Boolean(enforced),
          connection: enforced,
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // Public SAML SP XML metadata
      if (path.endsWith('/metadata.xml') && id) {
        const conn = await SsoConnection.where('public_id', id).first()
        if (!conn) throw new ApiError('not_found', `SSO connection ${id} not found`)
        return new Response(buildSamlSpMetadata(conn.publicId, originUrl()), {
          status: 200,
          headers: { 'Content-Type': 'application/samlmetadata+xml; charset=utf-8' },
        })
      }

      // SAML ACS or OIDC callback -> JIT member provisioning
      if ((path.endsWith('/acs') || path.endsWith('/oidc/callback')) && id) {
        const conn = await SsoConnection.where('public_id', id).first()
        if (!conn || !conn.enabled)
          throw new ApiError('not_found', `Active SSO connection ${id} not found`)
        const body = await request.json() as { email?: string, name?: string, groups?: string[] }
        const email = String(body.email ?? '').trim().toLowerCase()
        if (!email || !email.includes('@'))
          throw invalidParameter('email', 'SSO assertion must provide a valid email')
        const domain = email.split('@')[1]!
        const domains = JSON.parse(conn.domains || '[]') as SsoDomainRecord[]
        if (domains.length > 0 && !domains.some(d => d.domain === domain && d.verified))
          throw new ApiError('scope_not_allowed', `Email domain "${domain}" is not verified for this SSO connection`)

        const provisioned = await provisionSsoMember({
          teamId: Number(conn.teamId),
          email,
          name: body.name,
          groups: Array.isArray(body.groups) ? body.groups.map(String) : [],
          defaultRole: String(conn.defaultRole || 'member'),
          roleMapping: JSON.parse(conn.roleMapping || '{}') as Record<string, string>,
        })
        return new Response(JSON.stringify({
          authenticated: true,
          protocol: conn.protocol,
          team_id: Number(conn.teamId),
          user_id: provisioned.userId,
          role: provisioned.role,
          jit_created: provisioned.created,
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // Authenticated team management endpoints below
      const teamId = Number(await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest) ?? 0)
      if (!teamId) throw new ApiError('missing_key', 'Authenticated team context required')

      const ent = await entitlementsFor(teamId)
      if (!ent.sso) {
        throw new ApiError('plan_not_entitled', `Enterprise SSO is available on the Business plan (current: ${ent.plan})`, {
          upgradeUrl: config.mapshq.quota.upgradeUrl,
        })
      }

      // Create SSO connection
      if (request.method === 'POST' && path.endsWith('/connections')) {
        const body = await request.json() as Record<string, unknown>
        const protocol = String(body.protocol ?? '').toLowerCase()
        if (!(SSO_PROTOCOLS as readonly string[]).includes(protocol))
          throw invalidParameter('protocol', 'protocol must be "saml" or "oidc"')
        const issuer = String(body.issuer ?? '').trim()
        if (!issuer) throw invalidParameter('issuer', 'issuer is required')
        const rawDomains = Array.isArray(body.domains) ? body.domains.map(String) : []
        const domainRecords = rawDomains.map(createDomainRecord)

        const publicId = `sso_${randomBytes(8).toString('hex')}`
        const created = await SsoConnection.create({
          publicId,
          teamId,
          protocol: protocol as 'saml' | 'oidc',
          issuer,
          ssoUrl: typeof body.sso_url === 'string' ? body.sso_url.trim() : undefined,
          certificate: typeof body.certificate === 'string' ? body.certificate : undefined,
          clientId: typeof body.client_id === 'string' ? body.client_id : undefined,
          clientSecret: typeof body.client_secret === 'string' ? body.client_secret : undefined,
          domains: JSON.stringify(domainRecords),
          defaultRole: typeof body.default_role === 'string' ? body.default_role : 'member',
          roleMapping: JSON.stringify(body.role_mapping && typeof body.role_mapping === 'object' ? body.role_mapping : {}),
          enforced: false,
          enabled: false,
        })
        return new Response(JSON.stringify({
          id: created.publicId,
          protocol: created.protocol,
          issuer: created.issuer,
          domains: domainRecords,
          metadata_url: `${originUrl()}/api/sso/${created.publicId}/metadata.xml`,
          enabled: false,
          enforced: false,
        }), { status: 201, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // Verify domain TXT record & optionally enable/enforce SSO
      if (request.method === 'POST' && path.endsWith('/verify-domain') && id) {
        const conn = await SsoConnection.where('public_id', id).first()
        if (!conn || Number(conn.teamId) !== teamId)
          throw new ApiError('not_found', `SSO connection ${id} not found`)
        const body = await request.json() as { domain?: string, txt_records?: string[], enable?: boolean, enforce?: boolean }
        const domain = String(body.domain ?? '').trim().toLowerCase()
        const records = JSON.parse(conn.domains || '[]') as SsoDomainRecord[]
        const target = records.find(r => r.domain === domain)
        if (!target) throw invalidParameter('domain', `Domain "${domain}" is not registered on this SSO connection`)

        const txt = Array.isArray(body.txt_records) ? body.txt_records.map(String) : []
        if (!matchDomainTxtRecords(target, txt))
          throw new ApiError('unprocessable', `DNS TXT record "${target.token}" not found for ${domain}`)

        target.verified = true
        const enable = body.enable !== undefined ? Boolean(body.enable) : true
        const enforce = body.enforce !== undefined ? Boolean(body.enforce) : Boolean(conn.enforced)
        await SsoConnection.where('id', conn.id).update({
          domains: JSON.stringify(records),
          enabled: enable,
          enforced: enforce,
        })
        return new Response(JSON.stringify({
          id: conn.publicId,
          domain,
          verified: true,
          enabled: enable,
          enforced: enforce,
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      throw new ApiError('not_found', 'Unknown SSO endpoint')
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
