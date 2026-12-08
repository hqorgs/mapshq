import type { MapsKeyContext } from './RequireMapsKey'
import { config } from '@stacksjs/config'
import { getTraceId, Middleware } from '@stacksjs/router'
import Project from '../Models/Project'
import { ApiError, problemResponse } from '../Support/ApiError'
import { evaluateTeamSpend } from '../Support/Enterprise/spend'

/**
 * Data residency (#200), dedicated instance isolation (#198), and customer
 * monthly spend-cap enforcement (#202) on `/v1`.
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

    const project = await Project.where('id', maps.projectId).first()
    if (project) {
      const projectRegion = String((project as { region?: string }).region ?? 'global').toLowerCase()
      if (projectRegion === 'eu' && currentRegion !== 'eu') {
        throw problemResponse(new ApiError(
          'region_mismatch',
          `This project is pinned to EU data residency and must call ${config.mapshq.residency.euHost}`,
        ), getTraceId())
      }

      const boundInstance = (project as { dedicatedInstanceId?: string | null }).dedicatedInstanceId ?? null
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

    // Hard customer spend cap check (#202)
    const spend = await evaluateTeamSpend(maps.teamId)
    if (spend.capReached && spend.capBehavior === 'stop') {
      throw problemResponse(new ApiError(
        'spend_cap_reached',
        `Monthly spend cap of $${(spend.spendCapCents! / 100).toFixed(2)} reached ($${(spend.overageCents / 100).toFixed(2)} accrued). Raise your cap in billing settings to resume overage requests.`,
        { upgradeUrl: config.mapshq.quota.billingUrl },
      ), getTraceId())
    }
  },
})
