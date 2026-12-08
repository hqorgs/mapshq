/**
 * The pricing page's data (#116), read from `config/saas.ts`, the one place a
 * plan number lives (#76). The page renders these through stx's
 * `<PricingTable>`; nothing on it types a price, an allowance or a rate, so a
 * change to config/saas.ts changes the page and nothing else needs editing.
 */
import type { PricingPlanInput, PricingSectionInput } from '@stacksjs/components'
import type { EstimatePlan } from './estimate'
import mapshq from '../../config/mapshq'
import saas from '../../config/saas'
import { siteUrl } from '../../app/Support/seo'

interface PricingEntry { key: string, price: number, interval?: string, currency?: string, meter?: string }
interface PlanEntry {
  key: string
  free?: boolean
  productName: string
  description?: string
  pricing?: PricingEntry[]
  limits?: Record<string, number | null>
  overage?: Record<string, { priceKey: string }>
  features?: string[]
}

const PLANS = saas.plans as unknown as PlanEntry[]

/**
 * What each plan feature in config/saas.ts is called on the page. A feature
 * added to a plan without a label here fails tests/feature/pricing.test.ts,
 * so the page cannot quietly leave it out.
 */
export const FEATURE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  unbranded: 'No "Powered by MapsHQ" credit',
  permanentGeocoding: 'Permanent geocoding (results you may store)',
  poiSearch: 'Points of interest search',
  ipGeolocation: 'IP geolocation',
  boundariesProduct: 'Administrative and postcode boundaries',
  sso: 'Single sign-on (SAML)',
  subaccounts: 'Sub-accounts',
  euResidency: 'EU-only processing',
  dedicatedInstances: 'Dedicated instances',
})

/** The metered allowances, as the page names them, in the order it lists them. */
const METERS = [
  { key: 'sessions', label: 'Typeahead sessions' },
  { key: 'requests', label: 'Requests' },
  { key: 'geocode_permanent', label: 'Permanent geocoding requests' },
] as const

const nameOf = (plan: PlanEntry): string => plan.productName.replace(/^MapsHQ /, '')
const recurring = (plan: PlanEntry, interval: 'month' | 'year'): PricingEntry | undefined =>
  (plan.pricing ?? []).find(p => !p.meter && p.interval === interval)
const count = (n: number): string => n.toLocaleString('en-US')

/** Cents per unit past the allowance, per meter, on the plan's monthly price; empty when it has no overage. */
function overageOf(plan: PlanEntry): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [meter, rule] of Object.entries(plan.overage ?? {})) {
    const price = (plan.pricing ?? []).find(p => p.key === rule.priceKey)?.price
    if (typeof price === 'number')
      out[meter] = price
  }
  return out
}

/** `$1.50 per 1,000` from 0.15 cents a unit. */
export function perThousand(centsPerUnit: number): string {
  const dollars = centsPerUnit * 1000 / 100
  return `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} per 1,000`
}

/** Where a plan's button goes for one billing interval: sign-up for Free, checkout of exactly that price otherwise. */
export function ctaHref(plan: PlanEntry, interval: 'month' | 'year'): string {
  if (plan.free)
    return '/register'
  const price = recurring(plan, interval)
  // The billing page starts checkout for `?plan=` (or, on a paid plan, shows
  // what the switch comes to); signed out, it sends the visitor to sign in
  // and back here first.
  return price ? `/dashboard/billing?plan=${encodeURIComponent(price.key)}` : '/register'
}

/** A plan as the page lists it: the card's lines and both intervals' buttons. */
export interface PricingPagePlan extends PricingPlanInput {
  id: string
  ctas: Record<'month' | 'year', { label: string, href: string }>
}

export const pricingPlans: PricingPagePlan[] = PLANS.map((plan) => {
  const month = recurring(plan, 'month')
  const year = recurring(plan, 'year')
  const limits = plan.limits ?? {}
  const overage = overageOf(plan)
  const features: Record<string, boolean | number | string | null> = {}
  for (const meter of METERS)
    features[meter.key] = typeof limits[meter.key] === 'number' && limits[meter.key]! > 0 ? limits[meter.key]! : null
  for (const meter of METERS)
    features[`overage_${meter.key}`] = overage[meter.key] !== undefined ? perThousand(overage[meter.key]!) : (plan.free ? 'Hard cap' : null)
  features.ratePerSecond = limits.ratePerSecond ?? null
  features.seats = limits.seats ?? null
  for (const key of Object.keys(FEATURE_LABELS))
    features[key] = (plan.features ?? []).includes(key)

  const sessions = Number(limits.sessions ?? 0)
  const requests = Number(limits.requests ?? 0)
  const highlights = [`${count(sessions)} typeahead sessions and ${count(requests)} requests a month`]
  if (plan.free) {
    highlights.push('Past the allowance the API answers 429 with an upgrade link, until the month ends')
    highlights.push('"Powered by MapsHQ" credit required')
  }
  else {
    if (overage.sessions !== undefined && overage.requests !== undefined)
      highlights.push(`Then ${perThousand(overage.sessions)} sessions and ${perThousand(overage.requests)} requests, on monthly billing`)
    highlights.push(`${count(Number(limits.ratePerSecond ?? 0))} requests a second, ${count(Number(limits.seats ?? 0))} team members`)
  }

  const label = plan.free ? 'Start for free' : `Choose ${nameOf(plan)}`
  return {
    id: plan.key,
    name: nameOf(plan),
    description: plan.description ?? '',
    prices: plan.free ? { month: 0, year: 0 } : { month: month ? month.price / 100 : null, year: year ? year.price / 100 : null },
    currency: (month?.currency ?? 'usd').toUpperCase(),
    features,
    highlights,
    highlighted: plan.key === 'pro',
    // Without one the component prints "Most popular", which nothing measures yet.
    badge: plan.key === 'pro' ? 'For production' : undefined,
    cta: { label, href: ctaHref(plan, 'month') },
    ctas: {
      month: { label, href: ctaHref(plan, 'month') },
      year: { label, href: ctaHref(plan, 'year') },
    },
  }
})

/** The comparison matrix under the cards. */
export const pricingFeatures: PricingSectionInput[] = [
  { section: 'Included each month', items: METERS.map(meter => ({ key: meter.key, label: meter.label })) },
  { section: 'Past the allowance', items: METERS.map(meter => ({ key: `overage_${meter.key}`, label: meter.label })) },
  { section: 'Limits', items: [{ key: 'ratePerSecond', label: 'Requests per second' }, { key: 'seats', label: 'Team members' }] },
  { section: 'Features', items: Object.entries(FEATURE_LABELS).map(([key, label]) => ({ key, label })) },
]

/** The calculator's plans: the same config, in cents per unit. */
export const estimatePlans: EstimatePlan[] = PLANS.map((plan) => {
  const overage = overageOf(plan)
  return {
    key: plan.key,
    name: nameOf(plan),
    prices: { month: recurring(plan, 'month')?.price ?? null, year: recurring(plan, 'year')?.price ?? null },
    allowance: { sessions: Number(plan.limits?.sessions ?? 0), requests: Number(plan.limits?.requests ?? 0) },
    overage: overage.sessions !== undefined && overage.requests !== undefined ? { sessions: overage.sessions, requests: overage.requests } : null,
  }
})

/** What one billing session is, from config/mapshq.ts. */
export const sessionTerms = {
  maxSuggests: mapshq.session.maxSuggests,
  idleMinutes: Math.round(mapshq.session.idleSeconds / 60),
}

/** schema.org Product with an offer per plan and interval, for search results (#129). */
export function pricingStructuredData(): Record<string, unknown> {
  const url = `${siteUrl()}/pricing`
  const offers: Array<Record<string, unknown>> = []
  for (const plan of PLANS) {
    if (plan.free) {
      offers.push({ '@type': 'Offer', 'name': nameOf(plan), 'price': '0', 'priceCurrency': 'USD', url })
      continue
    }
    for (const interval of ['month', 'year'] as const) {
      const price = recurring(plan, interval)
      if (!price)
        continue
      const amount = (price.price / 100).toFixed(2)
      const currency = (price.currency ?? 'usd').toUpperCase()
      offers.push({
        '@type': 'Offer',
        'name': `${nameOf(plan)}, ${interval === 'year' ? 'yearly' : 'monthly'}`,
        'price': amount,
        'priceCurrency': currency,
        url,
        'priceSpecification': { '@type': 'UnitPriceSpecification', 'price': amount, 'priceCurrency': currency, 'billingDuration': interval === 'year' ? 'P1Y' : 'P1M', 'unitText': interval === 'year' ? 'YEAR' : 'MONTH' },
      })
    }
  }
  return {
    '@type': 'Product',
    'name': 'MapsHQ address autocomplete and geocoding API',
    'description': 'Address autocomplete and geocoding for North America and Europe, billed per typeahead session and per request.',
    'brand': { '@type': 'Brand', 'name': 'MapsHQ' },
    url,
    offers,
  }
}
