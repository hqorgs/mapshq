import type { NotificationPayload } from '@stacksjs/notifications'
import type { BillingMeter, PlanKey } from '../Billing/entitlements'
import { config } from '@stacksjs/config'

/** What the notice says (#81): where the team stands, and what happens next. */
export interface UsageThresholdFacts {
  plan: PlanKey
  meter: BillingMeter
  threshold: number
  used: number
  limit: number
  /** First instant of the next period (UTC). */
  resetAt: Date
  /** Whether the plan bills past the allowance; Free does not. */
  overage: boolean
  /** Price per unit past the allowance, in cents (fractions allowed), on a plan with overage. */
  overageCentsPerUnit: number | null
  /** Units past the allowance projected by the end of the period, on a plan with overage. */
  projectedOverage: number | null
}

const METER_WORDS: Record<BillingMeter, string> = {
  sessions: 'typeahead sessions',
  requests: 'API requests',
  geocode_permanent: 'permanent geocoding requests',
}

const count = (n: number): string => n.toLocaleString('en-US')
const day = (date: Date): string => date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const dollars = (cents: number): string => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * The email for a crossed threshold. Free teams learn what happens at the cap
 * and where to upgrade; paid teams learn the overage rate and what this
 * month's pace would cost.
 */
export function usageThresholdReached(facts: UsageThresholdFacts): NotificationPayload {
  const words = METER_WORDS[facts.meter]
  const planName = facts.plan.charAt(0).toUpperCase() + facts.plan.slice(1)
  const atCap = facts.threshold >= 100
  const standing = `Your team has used ${count(facts.used)} of the ${count(facts.limit)} ${words} included in the MapsHQ ${planName} plan this month (${facts.threshold}%).`
  const paragraphs = [standing]

  if (!facts.overage) {
    paragraphs.push(atCap
      ? `Further ${words} are refused with HTTP 429 (quota_exceeded) until the allowance renews on ${day(facts.resetAt)}. Upgrading restores service at once.`
      : `When the allowance is used up, further ${words} are refused with HTTP 429 (quota_exceeded) until it renews on ${day(facts.resetAt)}. Upgrade to keep serving past it.`)
    return {
      subject: atCap ? `You have used all your MapsHQ ${words} this month` : `You have used ${facts.threshold}% of your MapsHQ ${words}`,
      body: paragraphs.join('\n\n'),
      action: { url: String(config.mapshq.quota.upgradeUrl), label: 'Compare plans' },
      data: { ...facts, resetAt: facts.resetAt.toISOString() },
    }
  }

  const rate = facts.overageCentsPerUnit !== null ? `${dollars(facts.overageCentsPerUnit * 1000)} per 1,000 ${words}` : null
  paragraphs.push(atCap
    ? `Your API keeps serving. ${words.charAt(0).toUpperCase() + words.slice(1)} past the allowance are billed${rate ? ` at ${rate}` : ''} on your next invoice.`
    : `Nothing stops at 100%: ${words} past the allowance are billed${rate ? ` at ${rate}` : ''} on your next invoice.`)
  if (facts.projectedOverage && facts.overageCentsPerUnit !== null)
    paragraphs.push(`At this month's pace that is about ${count(facts.projectedOverage)} ${words} over, roughly ${dollars(facts.projectedOverage * facts.overageCentsPerUnit)}, by ${day(facts.resetAt)}.`)
  return {
    subject: atCap ? `Your MapsHQ ${words} are past this month's allowance` : `You have used ${facts.threshold}% of your MapsHQ ${words}`,
    body: paragraphs.join('\n\n'),
    action: { url: String(config.mapshq.quota.billingUrl), label: 'See usage and billing' },
    data: { ...facts, resetAt: facts.resetAt.toISOString() },
  }
}
