import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { entitlementsFor } from '../../Billing/entitlements'
import SlaPeriod from '../../Models/SlaPeriod'
import { ApiError, problemResponse } from '../../Support/ApiError'

/**
 * `GET /api/billing/sla` (#197): return the authenticated team's published SLA
 * tier, target availability, and monthly attainment + invoice credit history.
 */
export default new Action({
  name: 'SlaHistoryAction',
  description: 'Read team SLA tier, target availability, and monthly attainment history',
  method: 'GET',

  async handle(request) {
    try {
      const teamId = Number(await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest) ?? 0)
      if (!teamId) throw new ApiError('missing_key', 'Authenticated team context required')

      const [ent, periods] = await Promise.all([
        entitlementsFor(teamId),
        SlaPeriod.where('team_id', teamId).get(),
      ])

      const sorted = [...periods].sort((a, b) => String(b.month).localeCompare(String(a.month)))
      const target = config.mapshq.sla.targets[ent.slaTier] ?? 99.5

      return new Response(JSON.stringify({
        tier: ent.slaTier,
        target_availability: target,
        periods: sorted.map(p => ({
          month: p.month,
          tier: p.tier,
          target_availability: Number(p.targetAvailability),
          measured_availability: Number(p.measuredAvailability),
          p95_latency_ms: Number(p.p95LatencyMs),
          credit_percent: Number(p.creditPercent),
          credit_cents: Number(p.creditCents),
          applied_at: p.appliedAt ?? null,
        })),
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
