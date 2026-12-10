import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { createApiKey, listApiKeys, revokeApiKey } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import Project from '../../Models/Project'
import Team from '../../Models/Team'
import UsageDaily from '../../Models/UsageDaily'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { projectOwner } from '../../Support/apiKeys'
import { reinstateTeam, suspendTeam } from '../../Support/suspension'

/**
 * `/v1/accounts` (#203): Reseller & platform sub-account management API.
 * Requires a secret API key with `accounts:manage` scope and a parent plan
 * carrying the `subaccounts` entitlement (Business).
 *
 * Enforces a strict one-level hierarchy (a sub-account cannot create sub-accounts),
 * caps sub-account quotas/rate limits at the parent's plan, immediately suspends
 * all keys when a sub-account is suspended, and aggregates sub-account usage up
 * to the parent (`GET /v1/accounts/usage`).
 */
export default new Action({
  name: 'SubAccountsAction',
  description: 'Manage reseller sub-accounts, their API keys, limits, suspension, and rolled-up usage',
  method: 'GET',

  responses: {
    200: { description: 'Sub-account list, rolled-up usage, or updated sub-account' },
    201: { description: 'Sub-account or sub-account key created' },
    204: { description: 'Sub-account deleted' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'not_found', 'conflict', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      if (!maps.entitlements.subaccounts) {
        throw new ApiError(
          'plan_not_entitled',
          `Sub-accounts require the Business plan (current: ${maps.entitlements.plan})`,
          { upgradeUrl: upgradeUrl() },
        )
      }

      // Enforce one-level hierarchy: a sub-account may not manage further sub-accounts.
      const parentTeam = await Team.where('id', maps.teamId).first()
      if (parentTeam && (parentTeam as { parentTeamId?: number | null }).parentTeamId) {
        throw new ApiError('plan_not_entitled', 'Sub-accounts cannot create nested sub-accounts (one-level hierarchy only)')
      }

      const url = new URL(request.url)
      const path = url.pathname
      const idParam = Number(request.getParam?.('id') ?? 0)
      const method = request.method.toUpperCase()

      // USAGE ROLL-UP across all sub-accounts
      if (method === 'GET' && path.endsWith('/accounts/usage')) {
        const subs = await Team.where('parent_team_id', maps.teamId).get()
        const breakdown: Array<{ account_id: number, name: string, total_units: number }> = []
        let parentTotal = 0
        for (const sub of subs) {
          const rows = await UsageDaily.where('team_id', Number(sub.id)).get()
          const units = rows.reduce((s, r) => s + Number(r.count ?? 0), 0)
          parentTotal += units
          breakdown.push({ account_id: Number(sub.id), name: String(sub.name), total_units: units })
        }
        return new Response(JSON.stringify({
          parent_team_id: maps.teamId,
          total_subaccount_units: parentTotal,
          accounts: breakdown,
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // LIST sub-accounts
      if (method === 'GET' && !idParam) {
        const subs = await Team.where('parent_team_id', maps.teamId).get()
        return new Response(JSON.stringify({
          data: subs.map(s => ({
            id: Number(s.id),
            name: s.name,
            status: s.suspendedAt ? 'suspended' : 'active',
            quota: s.subaccountQuota ?? null,
            rate_per_second: s.subaccountRatePerSecond ?? null,
          })),
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // CREATE sub-account
      if (method === 'POST' && !idParam) {
        const body = await request.json() as Record<string, unknown>
        const name = String(body.name ?? '').trim()
        if (name.length < 2 || name.length > 100)
          throw invalidParameter('name', 'name must be between 2 and 100 characters')

        const parentRps = maps.entitlements.ratePerSecond
        const parentQuota = maps.entitlements.allowance.requests
        const rps = body.rate_per_second !== undefined ? Number(body.rate_per_second) : parentRps
        if (!Number.isInteger(rps) || rps < 1 || rps > parentRps)
          throw invalidParameter('rate_per_second', `rate_per_second cannot exceed parent plan limit of ${parentRps}`)

        const quota = body.monthly_quota !== undefined ? Number(body.monthly_quota) : parentQuota
        if (quota !== null && parentQuota !== null && (!Number.isInteger(quota) || quota < 1 || quota > parentQuota))
          throw invalidParameter('monthly_quota', `monthly_quota cannot exceed parent plan allowance of ${parentQuota}`)

        const subTeam = await Team.create({ name, status: 'active' })
        await db.updateTable('teams').set({
          parent_team_id: maps.teamId,
          subaccount_quota: quota,
          subaccount_rate_per_second: rps,
        } as never).where('id', '=', Number(subTeam.id)).execute()
        invalidateEntitlements({ type: 'team', id: Number(subTeam.id) })

        const project = await Project.create({
          team_id: subTeam.id,
          name: 'Default',
          slug: 'default',
        })

        return new Response(JSON.stringify({
          id: Number(subTeam.id),
          name: subTeam.name,
          parent_team_id: maps.teamId,
          default_project_id: Number(project.id),
          monthly_quota: quota,
          rate_per_second: rps,
          status: 'active',
        }), { status: 201, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // Scoped lookup for sub-account operations
      const sub = await Team.where('id', idParam).first()
      if (!sub || Number((sub as { parentTeamId?: number | null }).parentTeamId) !== maps.teamId)
        throw new ApiError('not_found', `Sub-account ${idParam} not found`)

      // UPDATE sub-account (name, monthly_quota, rate_per_second)
      if (method === 'PATCH' && !path.includes('/keys')) {
        const body = await request.json() as Record<string, unknown>
        const parentRps = maps.entitlements.ratePerSecond
        const parentQuota = maps.entitlements.allowance.requests
        const updates: Record<string, unknown> = {}
        if (body.name !== undefined) {
          const name = String(body.name).trim()
          if (name.length < 2 || name.length > 100)
            throw invalidParameter('name', 'name must be between 2 and 100 characters')
          updates.name = name
        }
        if (body.rate_per_second !== undefined) {
          const rps = Number(body.rate_per_second)
          if (!Number.isInteger(rps) || rps < 1 || rps > parentRps)
            throw invalidParameter('rate_per_second', `rate_per_second cannot exceed parent plan limit of ${parentRps}`)
          updates.subaccount_rate_per_second = rps
        }
        if (body.monthly_quota !== undefined) {
          if (body.monthly_quota === null) {
            updates.subaccount_quota = null
          }
          else {
            const quota = Number(body.monthly_quota)
            if (!Number.isInteger(quota) || quota < 1 || (parentQuota !== null && quota > parentQuota))
              throw invalidParameter('monthly_quota', `monthly_quota cannot exceed parent plan allowance of ${parentQuota}`)
            updates.subaccount_quota = quota
          }
        }
        if (Object.keys(updates).length > 0) {
          await db.updateTable('teams').set(updates as never).where('id', '=', Number(sub.id)).execute()
          // `entitlementsFor` keeps a sub-account's limits as long as its entitlements.
          invalidateEntitlements({ type: 'team', id: Number(sub.id) })
        }
        const fresh = await Team.where('id', sub.id).first()
        return new Response(JSON.stringify({
          id: Number(sub.id),
          name: fresh?.name ?? sub.name,
          status: fresh?.suspendedAt ? 'suspended' : 'active',
          monthly_quota: fresh?.subaccountQuota ?? null,
          rate_per_second: fresh?.subaccountRatePerSecond ?? null,
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // LIST KEYS for sub-account
      if (method === 'GET' && path.endsWith('/keys')) {
        const projects = await Project.where('team_id', sub.id).get()
        const allKeys = []
        for (const p of projects) {
          const keys = await listApiKeys(projectOwner(Number(p.id)))
          for (const k of keys) {
            allKeys.push({
              id: k.id,
              name: k.name,
              kind: k.kind,
              prefix: k.prefix,
              scopes: k.scopes,
              revoked_at: k.revokedAt ?? null,
              created_at: k.createdAt ?? null,
            })
          }
        }
        return new Response(JSON.stringify({ account_id: Number(sub.id), data: allKeys }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      // CREATE KEY for sub-account
      if (method === 'POST' && path.endsWith('/keys')) {
        const body = await request.json() as { name?: string, kind?: 'secret' | 'publishable', scopes?: string[], allowed_origins?: string[] }
        const project = await Project.where('team_id', sub.id).first()
        if (!project) throw new ApiError('not_found', 'Sub-account has no default project')
        const kind = body.kind === 'publishable' ? 'publishable' : 'secret'
        const created = await createApiKey({
          owner: projectOwner(Number(project.id)),
          name: String(body.name ?? 'Sub-account key').trim().slice(0, 80),
          kind,
          scopes: Array.isArray(body.scopes) && body.scopes.length > 0 ? body.scopes.map(String) : ['geocode'],
          ...(kind === 'publishable' ? { allowedOrigins: Array.isArray(body.allowed_origins) ? body.allowed_origins.map(String) : ['https://localhost'] } : {}),
        })
        return new Response(JSON.stringify({
          key_id: created.key.id,
          plaintext: created.plaintext,
          account_id: Number(sub.id),
        }), { status: 201, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // REVOKE a single key belonging to the sub-account
      const keyIdParam = Number(request.getParam?.('keyId') ?? 0)
      if (method === 'DELETE' && keyIdParam > 0) {
        const projects = await Project.where('team_id', sub.id).get()
        let owned = false
        for (const p of projects) {
          const keys = await listApiKeys(projectOwner(Number(p.id)))
          if (keys.some(k => Number(k.id) === keyIdParam)) {
            owned = true
            break
          }
        }
        if (!owned) throw new ApiError('not_found', `Key ${keyIdParam} not found on sub-account ${idParam}`)
        await revokeApiKey(keyIdParam)
        return new Response(null, { status: 204 })
      }

      // SUSPEND sub-account (immediately refuses all of its keys via team_suspended + cache eviction)
      if (method === 'POST' && path.endsWith('/suspend')) {
        const body = await request.json().catch(() => ({})) as { reason?: string }
        const reason = String(body.reason ?? 'Suspended by parent account').slice(0, 255)
        await suspendTeam(Number(sub.id), reason)
        return new Response(JSON.stringify({ id: Number(sub.id), status: 'suspended', reason }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      // UNSUSPEND sub-account (immediately lifts suspension & evicts cache)
      if (method === 'POST' && path.endsWith('/unsuspend')) {
        await reinstateTeam(Number(sub.id))
        return new Response(JSON.stringify({ id: Number(sub.id), status: 'active' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      // DELETE sub-account (revokes all its keys first)
      if (method === 'DELETE') {
        const projects = await Project.where('team_id', sub.id).get()
        for (const p of projects) {
          const keys = await listApiKeys(projectOwner(Number(p.id)))
          for (const k of keys) {
            if (!k.revokedAt) await revokeApiKey(k.id)
          }
          await Project.where('id', p.id).delete()
        }
        await Team.where('id', sub.id).delete()
        return new Response(null, { status: 204 })
      }

      throw new ApiError('invalid_parameter', `Unsupported operation ${method} ${path}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
