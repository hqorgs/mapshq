/**
 * What a month of usage costs on each plan (#116): the pricing page's
 * calculator, in the browser, and its tests, on the server, run this one
 * function over plan data read from `config/saas.ts` (resources/data/pricing.ts).
 *
 * It bills the way MapsHQ invoices (#79): a monthly price plus, per billing
 * meter, the units past the allowance times that meter's overage price, each
 * line rounded to the cent as Stripe rounds a metered line. Free stops at its
 * allowance (#80), and so do yearly prices, which carry no overage prices
 * (docs/api/billing.md), so usage past their allowance does not fit them.
 *
 * No imports: the page's client script bundles this file as it is.
 */

export type EstimateInterval = 'month' | 'year'

export interface EstimateMeters {
  sessions: number
  requests: number
}

export interface EstimatePlan {
  key: string
  name: string
  /** The recurring price per interval, in cents; null where the plan has none. */
  prices: Record<EstimateInterval, number | null>
  allowance: EstimateMeters
  /** Cents per unit past the allowance on a monthly price; null where the plan stops at its allowance. */
  overage: EstimateMeters | null
}

export interface Estimate {
  plan: string
  name: string
  interval: EstimateInterval
  /** False when the usage is past an allowance this plan and interval cannot bill beyond. */
  fits: boolean
  /** The recurring price for one month, in cents (a yearly price divided by twelve). */
  base: number
  /** Overage per meter for the month, in cents. */
  overage: EstimateMeters
  /** `base` plus overage, in cents. */
  total: number
}

const METERS = ['sessions', 'requests'] as const

/** A count someone typed: a whole number of units, never negative. */
export function units(value: unknown): number {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** One plan and interval for a month of `usage`; null when the plan has no price on that interval. */
export function estimatePlan(plan: EstimatePlan, usage: EstimateMeters, interval: EstimateInterval): Estimate | null {
  const free = plan.prices.month === null && plan.prices.year === null
  const price = plan.prices[interval]
  if (!free && price === null)
    return null
  if (free && interval === 'year')
    return null

  const base = free || price === null ? 0 : interval === 'year' ? Math.round(price / 12) : price
  const overage: EstimateMeters = { sessions: 0, requests: 0 }
  let fits = true
  for (const meter of METERS) {
    const past = Math.max(0, units(usage[meter]) - plan.allowance[meter])
    if (past === 0)
      continue
    if (free || interval === 'year' || !plan.overage) {
      fits = false
      continue
    }
    overage[meter] = Math.round(past * plan.overage[meter])
  }
  return { plan: plan.key, name: plan.name, interval, fits, base, overage, total: base + overage.sessions + overage.requests }
}

/** Every plan and interval for `usage`, in plan order, monthly before yearly. */
export function estimateAll(plans: readonly EstimatePlan[], usage: EstimateMeters): Estimate[] {
  const out: Estimate[] = []
  for (const plan of plans) {
    for (const interval of ['month', 'year'] as const) {
      const estimate = estimatePlan(plan, usage, interval)
      if (estimate)
        out.push(estimate)
    }
  }
  return out
}

/**
 * The cheapest plan and interval that can serve `usage`, or null when none
 * can (past the largest allowance a yearly or capped plan allows and no
 * monthly plan bills overage). Ties go to the earlier plan, monthly first.
 */
export function cheapest(plans: readonly EstimatePlan[], usage: EstimateMeters): Estimate | null {
  let best: Estimate | null = null
  for (const estimate of estimateAll(plans, usage)) {
    if (estimate.fits && (best === null || estimate.total < best.total))
      best = estimate
  }
  return best
}

/*
 * One formatter per locale. Making an Intl.NumberFormat is far dearer than
 * using one: built for each amount, the pricing calculator's first render
 * spent 150 ms of a 294 ms hydration on a phone-speed CPU doing it (#130).
 */
const formatters = new Map<string, Intl.NumberFormat>()

/** Cents as dollars, in the locale `tag` writes: `$1,529.00`, `1.529,00 $`. */
export function dollars(cents: number, tag = 'en-US'): string {
  let format = formatters.get(tag)
  if (!format) {
    format = new Intl.NumberFormat(tag, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
    formatters.set(tag, format)
  }
  return format.format(cents / 100)
}
