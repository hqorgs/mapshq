import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { entitlementsFor } from '../Billing/entitlements'
import { monthlyCharge, teamSubscription } from '../Billing/subscriptions'
import Team from '../Models/Team'
import { monthlySlo } from '../Slo/slo'
import { recordTeamSlaPeriod } from '../Support/Enterprise/sla'

export interface ComputeSlaPayload {
  /** `YYYY-MM`, UTC. Defaults to the month that ended yesterday. */
  month?: string
  /**
   * Overrides the measured availability, for a month an incident review
   * corrected. Otherwise it is measured from the request windows (#111).
   */
  measuredAvailability?: number
  /** Overrides the measured suggest p95, alongside `measuredAvailability`. */
  p95LatencyMs?: number
}

export interface ComputeSlaResult {
  month: string
  evaluated: number
  credited: number
  /** Why no team was evaluated, when none was. */
  skipped?: string
}

/**
 * Monthly SLA attainment and invoice credits for every team (#197), from
 * the availability the SLO measurement recorded for the month
 * (app/Slo/slo.ts `monthlySlo`, docs/operations/slo.md). A month with no
 * measurement is skipped, never credited or cleared against a made-up number.
 */
export async function computeMonthlySla(payload: ComputeSlaPayload = {}): Promise<ComputeSlaResult> {
  const month = payload.month ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 7)
  let measured = payload.measuredAvailability ?? null
  let p95 = payload.p95LatencyMs ?? null
  if (measured === null) {
    const slo = await monthlySlo(month)
    measured = slo.availability
    p95 = slo.suggest.p95Ms
  }
  if (measured === null) {
    log.warn(`[sla] no availability was measured for ${month}; no SLA period recorded`)
    return { month, evaluated: 0, credited: 0, skipped: 'no availability measured' }
  }

  let evaluated = 0
  let credited = 0
  for (const team of await Team.all()) {
    const teamId = Number(team.id)
    const ent = await entitlementsFor(teamId)
    const subscription = ent.plan === 'free' ? null : await teamSubscription(teamId)
    const charge = monthlyCharge(subscription?.pricingKey)
    const res = await recordTeamSlaPeriod({
      teamId,
      month,
      tier: ent.slaTier,
      measuredAvailability: measured,
      p95LatencyMs: p95,
      monthlyChargeCents: charge.cents,
      currency: charge.currency,
    })
    evaluated++
    if (res.creditCents > 0)
      credited++
  }

  log.info(`[sla] ${month}: ${measured}% available; evaluated ${evaluated} team(s), credited ${credited}`)
  return { month, evaluated, credited }
}

export default new Job({
  name: 'ComputeSlaJob',
  description: 'Compute monthly SLA attainment and apply automatic invoice credits (#197)',
  queue: 'default',
  tries: 1,
  async handle(payload: ComputeSlaPayload = {}) {
    return await computeMonthlySla(payload)
  },
})
