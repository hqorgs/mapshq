/**
 * SLA tier targets, credit schedule calculation, and monthly attainment persistence (#197).
 */

import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { stacksIdempotencyKey, stripe } from '@stacksjs/payments'
import { teamCustomer } from '../../Billing/invoices'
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

export interface SlaPeriodResult {
  creditPercent: number
  creditCents: number
  met: boolean
  /** Cents credited (positive) or taken back (negative) on the team's Stripe balance by this run. */
  appliedDelta: number
}

/**
 * Credit the difference between what a month's period owes and what was
 * already applied to the team's Stripe customer balance. Stripe takes a
 * negative balance off the next invoice, which is the "applied automatically
 * to the next invoice" the SLA promises (/legal/sla). Idempotent per team,
 * month and amount, so a rerun after a failure never credits twice.
 */
async function applyCredit(teamId: number, month: string, creditCents: number, appliedCents: number, currency: string, creditPercent: number): Promise<{ applied: number, reference: string } | null> {
  const delta = creditCents - appliedCents
  if (delta === 0)
    return null
  const customer = await teamCustomer(teamId)
  if (!customer) {
    log.warn(`[sla] team ${teamId} has no Stripe customer; the ${month} credit of ${creditCents} cents is recorded but not applied`)
    return null
  }
  const txn = await stripe.customers.createBalanceTransaction(customer, {
    amount: -delta,
    currency,
    description: delta > 0
      ? `SLA credit for ${month}: ${creditPercent}% of the monthly charge`
      : `SLA credit for ${month} corrected to ${creditPercent}%`,
    metadata: { team_id: String(teamId), month, credit_cents: String(creditCents) },
  }, { idempotencyKey: stacksIdempotencyKey('mapshq.sla-credit', teamId, month, creditCents) })
  return { applied: creditCents, reference: txn.id }
}

/** Record monthly SLA attainment, compute the credit, and apply it to the team's balance (#197). */
export async function recordTeamSlaPeriod(params: {
  teamId: number
  month: string
  tier: SlaTier
  measuredAvailability: number
  /** Null when no suggest request was measured that month. */
  p95LatencyMs: number | null
  monthlyChargeCents: number
  /** The charge's currency (default `usd`). */
  currency?: string
}): Promise<SlaPeriodResult> {
  const target = config.mapshq.sla.targets[params.tier] ?? 99.5
  const creditPercent = computeSlaCreditPercent(target, params.measuredAvailability)
  const creditCents = Math.round((params.monthlyChargeCents * creditPercent) / 100)

  let existing = await SlaPeriod.where('team_id', params.teamId).where('month', params.month).first()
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
      updated_at: new Date().toISOString(),
    } as never).where('id', '=', Number(existing.id)).execute()
  }
  else {
    existing = await SlaPeriod.create({
      teamId: params.teamId,
      month: params.month,
      tier: params.tier,
      targetAvailability: target,
      measuredAvailability: params.measuredAvailability,
      p95LatencyMs: params.p95LatencyMs ?? undefined,
      creditPercent,
      creditCents,
    })
  }

  const appliedBefore = Number((existing as { appliedCents?: number } | undefined)?.appliedCents ?? 0)
  let appliedDelta = 0
  try {
    const applied = await applyCredit(params.teamId, params.month, creditCents, appliedBefore, params.currency ?? 'usd', creditPercent)
    if (applied) {
      appliedDelta = applied.applied - appliedBefore
      await db.updateTable('sla_periods').set({
        applied_cents: applied.applied,
        applied_at: new Date().toISOString(),
        credit_reference: applied.reference,
        updated_at: new Date().toISOString(),
      } as never).where('team_id', '=', params.teamId).where('month', '=', params.month).execute()
    }
  }
  catch (error) {
    // Recorded, not applied: the next run applies the difference.
    log.error(`[sla] the ${params.month} credit for team ${params.teamId} could not be applied to its Stripe balance`, error)
  }
  return { creditPercent, creditCents, met: creditPercent === 0, appliedDelta }
}
