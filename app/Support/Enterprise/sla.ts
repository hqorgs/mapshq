/**
 * SLA tier targets, credit schedule calculation, and monthly attainment persistence (#197).
 */

import { config } from '@stacksjs/config'
import SlaPeriod from '../../Models/SlaPeriod'

export type SlaTier = 'standard' | 'pro' | 'business' | 'dedicated'

/** Return credit percentage owed when `measured` availability falls below `target` (#197). */
export function computeSlaCreditPercent(target: number, measured: number): number {
  if (measured >= target) return 0
  if (measured >= target - 0.5) return 10
  if (measured >= target - 1.5) return 25
  if (measured >= target - 4.0) return 50
  return 100
}

/** Record monthly SLA attainment & compute automatic invoice credit for a team (#197). */
export async function recordTeamSlaPeriod(params: {
  teamId: number
  month: string
  tier: SlaTier
  measuredAvailability: number
  p95LatencyMs: number
  monthlyChargeCents: number
}): Promise<{ creditPercent: number, creditCents: number, met: boolean }> {
  const target = config.mapshq.sla.targets[params.tier] ?? 99.5
  const creditPercent = computeSlaCreditPercent(target, params.measuredAvailability)
  const creditCents = Math.round((params.monthlyChargeCents * creditPercent) / 100)
  const appliedAt = creditCents > 0 ? new Date().toISOString() : undefined

  const existing = await SlaPeriod.where('team_id', params.teamId).where('month', params.month).first()
  if (existing) {
    await SlaPeriod.where('id', existing.id).update({
      tier: params.tier,
      targetAvailability: target,
      measuredAvailability: params.measuredAvailability,
      p95LatencyMs: params.p95LatencyMs,
      creditPercent,
      creditCents,
      appliedAt,
    })
  }
  else {
    await SlaPeriod.create({
      teamId: params.teamId,
      month: params.month,
      tier: params.tier,
      targetAvailability: target,
      measuredAvailability: params.measuredAvailability,
      p95LatencyMs: params.p95LatencyMs,
      creditPercent,
      creditCents,
      appliedAt,
    })
  }
  return { creditPercent, creditCents, met: creditPercent === 0 }
}
