import type { MapsKeyContext } from './RequireMapsKey'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { getTraceId, Middleware } from '@stacksjs/router'
import { ApiError, problemResponse } from '../Support/ApiError'
import { evaluateTeamSpend } from '../Support/Enterprise/spend'

interface CachedProjectMeta {
  region: string
  dedicatedInstanceId: string | null
  until: number
}

interface CachedTeamCap {
  hasCap: boolean
  until: number
}

const projectCache = new Map<number, CachedProjectMeta>()
const teamCapCache = new Map<number, CachedTeamCap>()
const CACHE_TTL_MS = 5_000
const MAX_CACHE_ENTRIES = 10_000

function isTestEnv(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.BUN_TEST)
}

/** Evict cached residency or spend-cap state immediately after a config mutation. */
export function invalidateRegionCache(projectId?: number, teamId?: number): void {
  if (projectId !== undefined) projectCache.delete(projectId)
  if (teamId !== undefined) teamCapCache.delete(teamId)
}

/** Clear all cached residency and spend-cap entries (tests). */
export function resetRegionCache(): void {
  projectCache.clear()
  teamCapCache.clear()
}

async function readProjectMeta(projectId: number): Promise<{ region: string, dedicatedInstanceId: string | null } | null> {
  const now = Date.now()
  if (!isTestEnv()) {
    const hit = projectCache.get(projectId)
    if (hit && hit.until > now) return hit
  }
  const row = await db.selectFrom('projects')
    .select(['region', 'dedicated_instance_id'])
    .where('id', '=', projectId)
    .executeTakeFirst() as { region?: string | null, dedicated_instance_id?: string | null } | undefined
  if (!row) return null
  const value = {
    region: String(row.region ?? 'global').toLowerCase(),
    dedicatedInstanceId: row.dedicated_instance_id ? String(row.dedicated_instance_id) : null,
  }
  if (!isTestEnv()) {
    if (projectCache.size >= MAX_CACHE_ENTRIES) projectCache.delete(projectCache.keys().next().value!)
    projectCache.set(projectId, { ...value, until: now + CACHE_TTL_MS })
  }
  return value
}

async function teamHasSpendCap(teamId: number): Promise<boolean> {
  const now = Date.now()
  if (!isTestEnv()) {
    const hit = teamCapCache.get(teamId)
    if (hit && hit.until > now) return hit.hasCap
  }
  const row = await db.selectFrom('teams')
    .select(['spend_cap_cents'])
    .where('id', '=', teamId)
    .executeTakeFirst() as { spend_cap_cents?: number | null } | undefined
  const hasCap = row?.spend_cap_cents !== null && row?.spend_cap_cents !== undefined
  if (!isTestEnv()) {
    if (teamCapCache.size >= MAX_CACHE_ENTRIES) teamCapCache.delete(teamCapCache.keys().next().value!)
    teamCapCache.set(teamId, { hasCap, until: now + CACHE_TTL_MS })
  }
  return hasCap
}

/**
 * Data residency (#200), dedicated instance isolation (#198), and customer
 * monthly spend-cap enforcement (#202) across ALL keyed `/v1` endpoints.
 *
 * - An EU-pinned project (`project.region === 'eu'`) is refused on non-EU
 *   endpoints with 403 `region_mismatch`, directing traffic to `eu.api.mapshq.org`.
 * - A project bound to a dedicated instance (`project.dedicatedInstanceId`) is
 *   refused on the shared endpoint and on any other dedicated instance.
 * - A paid team whose hard spend cap (`capBehavior === 'stop'`) has been
 *   reached is refused with 429 `spend_cap_reached` and a link to raise the cap.
 */
export default new Middleware({
  name: 'EnforceRegion',
  priority: 2,

  async handle(request) {
    if (request.method === 'OPTIONS') return
    const maps = (request as { _maps?: MapsKeyContext })._maps
    if (!maps) return

    const currentRegion = config.mapshq.residency.currentRegion
    const currentInstance = config.mapshq.residency.dedicatedInstanceId
    const req = request as { _responseHeaders?: Record<string, string> }
    req._responseHeaders = { ...req._responseHeaders, 'X-MapsHQ-Region': currentRegion }

    const project = await readProjectMeta(maps.projectId)
    if (project) {
      if (project.region === 'eu' && currentRegion !== 'eu') {
        throw problemResponse(new ApiError(
          'region_mismatch',
          `This project is pinned to EU data residency and must call ${config.mapshq.residency.euHost}`,
        ), getTraceId())
      }

      const boundInstance = project.dedicatedInstanceId
      if (boundInstance && boundInstance !== currentInstance) {
        throw problemResponse(new ApiError(
          'region_mismatch',
          `This key is scoped to dedicated instance ${boundInstance} and cannot be used on the shared endpoint`,
        ), getTraceId())
      }
      if (!boundInstance && currentInstance) {
        throw problemResponse(new ApiError(
          'region_mismatch',
          `This dedicated instance (${currentInstance}) only accepts keys bound to it`,
        ), getTraceId())
      }
    }

    // Hard customer spend cap check (#202) — skip full meter queries when no cap is set
    if (await teamHasSpendCap(maps.teamId)) {
      const spend = await evaluateTeamSpend(maps.teamId)
      if (spend.capReached && spend.capBehavior === 'stop') {
        throw problemResponse(new ApiError(
          'spend_cap_reached',
          `Monthly spend cap of $${(spend.spendCapCents! / 100).toFixed(2)} reached ($${(spend.overageCents / 100).toFixed(2)} accrued). Raise your cap in billing settings to resume overage requests.`,
          { upgradeUrl: config.mapshq.quota.billingUrl },
        ), getTraceId())
      }
    }
  },
})
