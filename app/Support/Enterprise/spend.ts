/**
 * Customer monthly spend caps & custom overage/usage alerts (#202).
 */

import { config } from '@stacksjs/config'
import { periodFor } from '@stacksjs/hq/meter'
import { entitlementsFor } from '../../Billing/entitlements'
import { usageCounter } from '../../Billing/meter'
import Team from '../../Models/Team'

export interface SpendAlertThreshold {
  type: 'percent' | 'cents'
  value: number
}

export interface TeamSpendSnapshot {
  teamId: number
  plan: string
  overageCents: number
  spendCapCents: number | null
  capBehavior: 'stop' | 'notify'
  capReached: boolean
  triggeredThresholds: SpendAlertThreshold[]
}

/** Calculate current billing period projected overage spend in USD cents for a team (#202). */
export async function evaluateTeamSpend(teamId: number): Promise<TeamSpendSnapshot> {
  const [team, ent] = await Promise.all([
    Team.where('id', teamId).first(),
    entitlementsFor(teamId),
  ])
  const period = periodFor('month')
  const [sessionsUsed, requestsUsed, permUsed] = await Promise.all([
    usageCounter.read(String(teamId), 'sessions', period),
    usageCounter.read(String(teamId), 'requests', period),
    usageCounter.read(String(teamId), 'geocode_permanent', period),
  ])
  const usage = { sessions: sessionsUsed, requests: requestsUsed, geocode_permanent: permUsed }

  // Look up overage unit prices (in cents) from config/saas.ts
  const planObj = (config.saas?.plans ?? []).find(p => p.key === ent.plan)
  const priceOf = (meterKey: 'sessions' | 'requests' | 'geocode_permanent'): number => {
    const priceKey = planObj?.overage?.[meterKey]?.priceKey
    if (!priceKey) return 0
    const entry = planObj?.pricing?.find(p => p.key === priceKey)
    return typeof entry?.price === 'number' ? entry.price : 0
  }

  let overageCents = 0
  for (const meter of ['sessions', 'requests', 'geocode_permanent'] as const) {
    const limit = ent.allowance[meter]
    if (limit === null) continue
    const used = usage[meter] ?? 0
    if (used > limit)
      overageCents += (used - limit) * priceOf(meter)
  }
  overageCents = Math.round(overageCents)

  const capRaw = team?.spendCapCents
  const spendCapCents = capRaw !== null && capRaw !== undefined ? Number(capRaw) : null
  const capBehavior = team?.capBehavior === 'notify' ? 'notify' : 'stop'
  const capReached = spendCapCents !== null && overageCents >= spendCapCents

  let thresholds: SpendAlertThreshold[] = []
  try {
    thresholds = JSON.parse(String(team?.spendAlertThresholds || '[]')) as SpendAlertThreshold[]
  }
  catch {
    thresholds = []
  }

  const triggeredThresholds = thresholds.filter((t) => {
    if (t.type === 'cents') return overageCents >= t.value
    if (t.type === 'percent' && spendCapCents && spendCapCents > 0)
      return (overageCents / spendCapCents) * 100 >= t.value
    return false
  })

  return {
    teamId,
    plan: ent.plan,
    overageCents,
    spendCapCents,
    capBehavior,
    capReached,
    triggeredThresholds,
  }
}
