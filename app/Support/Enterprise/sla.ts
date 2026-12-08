/**
 * SLA tier targets, credit schedule calculation, and monthly attainment persistence (#197).
 */

import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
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
  /** Null when no suggest request was measured that month. */
  p95LatencyMs: number | null
  monthlyChargeCents: number
}): Promise<{ creditPercent: number, creditCents: number, met: boolean }> {
  const target = config.mapshq.sla.targets[params.tier] ?? 99.5
  const creditPercent = computeSlaCreditPercent(target, params.measuredAvailability)
  const creditCents = Math.round((params.monthlyChargeCents * creditPercent) / 100)
  const appliedAt = creditCents > 0 ? new Date().toISOString() : undefined

  const existing = await SlaPeriod.where('team_id', params.teamId).where('month', params.month).first()
  if (existing) {
    // Through the query builder, so a recomputed month with no suggest
    // latency clears the old p95 instead of keeping it.
    await db.updateTable('sla_periods').set({
      tier: params.tier,
      target_availability: target,
      measured_availability: params.measuredAvailability,
      p95_latency_ms: params.p95LatencyMs,
      credit_percent: creditPercent,
      credit_cents: creditCents,
      applied_at: appliedAt ?? null,
      updated_at: new Date().toISOString(),
    } as never).where('id', '=', Number(existing.id)).execute()
  }
  else {
    await SlaPeriod.create({
      teamId: params.teamId,
      month: params.month,
      tier: params.tier,
      targetAvailability: target,
      measuredAvailability: params.measuredAvailability,
      p95LatencyMs: params.p95LatencyMs ?? undefined,
      creditPercent,
      creditCents,
      appliedAt,
    })
  }
  return { creditPercent, creditCents, met: creditPercent === 0 }
}
