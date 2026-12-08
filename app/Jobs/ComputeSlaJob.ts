import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { entitlementsFor } from '../Billing/entitlements'
import Team from '../Models/Team'
import { recordTeamSlaPeriod } from '../Support/Enterprise/sla'

export interface ComputeSlaPayload {
  month?: string
  measuredAvailability?: number
  p95LatencyMs?: number
}

/** Compute monthly SLA attainment & invoice credits for all teams (#197). */
export async function computeMonthlySla(payload: ComputeSlaPayload = {}): Promise<{ evaluated: number, credited: number }> {
  const month = payload.month ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 7)
  const measured = payload.measuredAvailability ?? 99.98
  const p95 = payload.p95LatencyMs ?? 45
  const teams = await Team.all()
  let evaluated = 0
  let credited = 0
  const planPriceCents: Record<string, number> = { free: 0, pro: 2900, business: 19900 }

  for (const team of teams) {
    const ent = await entitlementsFor(Number(team.id))
    const res = await recordTeamSlaPeriod({
      teamId: Number(team.id),
      month,
      tier: ent.slaTier,
      measuredAvailability: measured,
      p95LatencyMs: p95,
      monthlyChargeCents: planPriceCents[ent.plan] ?? 0,
    })
    evaluated++
    if (res.creditCents > 0) credited++
  }

  log.info(`[sla] evaluated ${evaluated} team(s) for ${month}; credited ${credited}`)
  return { evaluated, credited }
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
