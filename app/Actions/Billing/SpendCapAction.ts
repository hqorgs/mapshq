import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { getTraceId } from '@stacksjs/router'
import { invalidateRegionCache } from '../../Middleware/EnforceRegion'
import { ApiError, invalidParameter, problemResponse } from '../../Support/ApiError'
import { evaluateTeamSpend } from '../../Support/Enterprise/spend'

/**
 * `GET/PATCH /api/billing/spend-cap` (#202): configure monthly spend cap and
 * custom overage alert thresholds for the authenticated team.
 */
export default new Action({
  name: 'SpendCapAction',
  description: 'Read or update a team monthly spend cap and custom usage alert thresholds',
  method: 'GET',

  async handle(request) {
    try {
      const teamId = Number(await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest) ?? 0)
      if (!teamId) throw new ApiError('missing_key', 'Authenticated team context required')

      if (request.method === 'PATCH') {
        const body = await request.json() as Record<string, unknown>
        const update: Record<string, unknown> = {}
        if (body.spend_cap_cents !== undefined) {
          if (body.spend_cap_cents === null) {
            update.spend_cap_cents = null
          }
          else {
            const cents = Number(body.spend_cap_cents)
            if (!Number.isInteger(cents) || cents < 0)
              throw invalidParameter('spend_cap_cents', 'spend_cap_cents must be a non-negative integer or null')
            update.spend_cap_cents = cents
          }
        }
        if (body.cap_behavior !== undefined) {
          const b = String(body.cap_behavior).toLowerCase()
          if (b !== 'stop' && b !== 'notify')
            throw invalidParameter('cap_behavior', 'cap_behavior must be "stop" or "notify"')
          update.cap_behavior = b
        }
        if (body.alert_thresholds !== undefined) {
          if (!Array.isArray(body.alert_thresholds))
            throw invalidParameter('alert_thresholds', 'alert_thresholds must be an array')
          update.spend_alert_thresholds = JSON.stringify(body.alert_thresholds)
        }
        if (Object.keys(update).length > 0) {
          await db.updateTable('teams').set(update as never).where('id', '=', teamId).execute()
          invalidateRegionCache(undefined, teamId)
        }
      }

      const snap = await evaluateTeamSpend(teamId)
      return new Response(JSON.stringify(snap), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
