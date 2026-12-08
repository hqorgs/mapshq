/**
 * The pricing page's data (#116), read from `config/saas.ts`, the one place a
 * plan number lives (#76). The page renders these through stx's
 * `<PricingTable>`; nothing on it types a price, an allowance or a rate, so a
 * change to config/saas.ts changes the page and nothing else needs editing.
 *
 * The words come from `locales/<locale>.yml` under `pricing.` (#130), so each
 * builder takes the request's translator.
 */
import type { PricingPlanInput, PricingSectionInput } from '@stacksjs/components'
import type { Translator } from '../../app/Support/i18n'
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
 * The `labels` prop of stx's `<PricingTable>` and `<PricingPlan>`
 * (`PricingLabels`, stacksjs/stx 34957ec4808): every word they write
 * themselves. A release without the prop ignores it and writes English.
 */
export interface PricingLabels {
  monthly: string
  yearly: string
  yearlySaving: string
  billingPeriod: string
  featuresCaption: string
  included: string
  notIncluded: string
  currentPlan: string
  currentPlanSuffix: string
  free: string
  custom: string
  perMonth: string
  perYear: string
  yearlyNote: string
  spokenPerMonth: string
  spokenPerYear: string
  spokenFree: string
  spokenCustom: string
  mostPopular: string
  save: string
  contactSales: string
  getStarted: string
}

/**
 * The plan features in config/saas.ts the page lists, each named by
 * `pricing.features.<key>`. A feature added to a plan without one fails
 * tests/feature/pricing.test.ts, so the page cannot quietly leave it out.
 */
export const FEATURES = Object.freeze(['unbranded', 'permanentGeocoding', 'poiSearch', 'ipGeolocation', 'boundariesProduct', 'sso', 'subaccounts', 'euResidency', 'dedicatedInstances'] as const)

/** The metered allowances, named by `pricing.meters.<key>`, in the order the page lists them. */
export const METERS = Object.freeze(['sessions', 'requests', 'geocode_permanent'] as const)

/** The plans config/saas.ts defines, whose descriptions are `pricing.plans.<key>.description`. */
export const PLAN_KEYS: readonly string[] = Object.freeze(PLANS.map(plan => plan.key))

const nameOf = (plan: PlanEntry): string => plan.productName.replace(/^MapsHQ /, '')
const recurring = (plan: PlanEntry, interval: 'month' | 'year'): PricingEntry | undefined =>
  (plan.pricing ?? []).find(p => !p.meter && p.interval === interval)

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

/** `$1.50 per 1,000` (`1,50 $ je 1.000`) from 0.15 cents a unit. */
export function perThousand(tr: Translator, centsPerUnit: number): string {
  return tr.t('pricing.per_thousand', { amount: tr.rate(centsPerUnit * 1000 / 100), thousand: tr.count(1000) })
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

export function pricingPlans(tr: Translator): PricingPagePlan[] {
  return PLANS.map((plan) => {
    const month = recurring(plan, 'month')
    const year = recurring(plan, 'year')
    const limits = plan.limits ?? {}
    const overage = overageOf(plan)
    const features: Record<string, boolean | number | string | null> = {}
    for (const meter of METERS)
      features[meter] = typeof limits[meter] === 'number' && limits[meter]! > 0 ? limits[meter]! : null
    for (const meter of METERS)
      features[`overage_${meter}`] = overage[meter] !== undefined ? perThousand(tr, overage[meter]!) : (plan.free ? tr.t('pricing.hard_cap') : null)
    features.ratePerSecond = limits.ratePerSecond ?? null
    features.seats = limits.seats ?? null
    for (const key of FEATURES)
      features[key] = (plan.features ?? []).includes(key)

    const sessions = Number(limits.sessions ?? 0)
    const requests = Number(limits.requests ?? 0)
    const highlights = [tr.t('pricing.highlights.allowance', { sessions: tr.count(sessions), requests: tr.count(requests) })]
    if (plan.free) {
      highlights.push(tr.t('pricing.highlights.free_cap'))
      highlights.push(tr.t('pricing.highlights.credit'))
    }
    else {
      if (overage.sessions !== undefined && overage.requests !== undefined)
        highlights.push(tr.t('pricing.highlights.overage', { sessions: perThousand(tr, overage.sessions), requests: perThousand(tr, overage.requests) }))
      highlights.push(tr.t('pricing.highlights.limits', { rate: tr.count(Number(limits.ratePerSecond ?? 0)), seats: tr.count(Number(limits.seats ?? 0)) }))
    }

    const label = plan.free ? tr.t('pricing.cta.free') : tr.t('pricing.cta.choose', { plan: nameOf(plan) })
    return {
      id: plan.key,
      name: nameOf(plan),
      description: tr.t(`pricing.plans.${plan.key}.description`),
      prices: plan.free ? { month: 0, year: 0 } : { month: month ? month.price / 100 : null, year: year ? year.price / 100 : null },
      currency: (month?.currency ?? 'usd').toUpperCase(),
      features,
      highlights,
      highlighted: plan.key === 'pro',
      // Without one the component prints "Most popular", which nothing measures yet.
      badge: plan.key === 'pro' ? tr.t('pricing.badge') : undefined,
      cta: { label, href: ctaHref(plan, 'month') },
      ctas: {
        month: { label, href: ctaHref(plan, 'month') },
        year: { label, href: ctaHref(plan, 'year') },
      },
    }
  })
}

/** The comparison matrix under the cards. */
export function pricingFeatures(tr: Translator): PricingSectionInput[] {
  return [
    { section: tr.t('pricing.sections.included'), items: METERS.map(meter => ({ key: meter, label: tr.t(`pricing.meters.${meter}`) })) },
    { section: tr.t('pricing.sections.past_allowance'), items: METERS.map(meter => ({ key: `overage_${meter}`, label: tr.t(`pricing.meters.${meter}`) })) },
    { section: tr.t('pricing.sections.limits'), items: [{ key: 'ratePerSecond', label: tr.t('pricing.limits.rate') }, { key: 'seats', label: tr.t('pricing.limits.seats') }] },
    { section: tr.t('pricing.sections.features'), items: FEATURES.map(key => ({ key, label: tr.t(`pricing.features.${key}`) })) },
  ]
}

/** The words `<PricingTable>` and `<PricingPlan>` write themselves, in the request's language. */
export function pricingLabels(tr: Translator): PricingLabels {
  return {
    monthly: tr.t('pricing.labels.monthly'),
    yearly: tr.t('pricing.labels.yearly'),
    yearlySaving: tr.t('pricing.labels.yearly_saving'),
    billingPeriod: tr.t('pricing.labels.billing_period'),
    featuresCaption: tr.t('pricing.labels.features_caption'),
    included: tr.t('pricing.labels.included'),
    notIncluded: tr.t('pricing.labels.not_included'),
    currentPlan: tr.t('pricing.labels.current_plan'),
    currentPlanSuffix: ` ${tr.t('pricing.labels.current_plan_suffix')}`,
    free: tr.t('pricing.labels.free'),
    custom: tr.t('pricing.labels.custom'),
    perMonth: tr.t('pricing.labels.per_month'),
    perYear: tr.t('pricing.labels.per_year'),
    yearlyNote: tr.t('pricing.labels.yearly_note'),
    spokenPerMonth: tr.t('pricing.labels.spoken_per_month'),
    spokenPerYear: tr.t('pricing.labels.spoken_per_year'),
    spokenFree: tr.t('pricing.labels.spoken_free'),
    spokenCustom: tr.t('pricing.labels.spoken_custom'),
    mostPopular: tr.t('pricing.labels.most_popular'),
    save: tr.t('pricing.labels.save'),
    contactSales: tr.t('pricing.labels.contact_sales'),
    getStarted: tr.t('pricing.labels.get_started'),
  }
}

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
export function pricingStructuredData(tr: Translator): Record<string, unknown> {
  const url = `${siteUrl()}${tr.locale === 'en' ? '' : `/${tr.locale}`}/pricing`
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
        'name': `${nameOf(plan)}, ${tr.t(interval === 'year' ? 'pricing.calculator.yearly' : 'pricing.calculator.monthly')}`,
        'price': amount,
        'priceCurrency': currency,
        url,
        'priceSpecification': { '@type': 'UnitPriceSpecification', 'price': amount, 'priceCurrency': currency, 'billingDuration': interval === 'year' ? 'P1Y' : 'P1M', 'unitText': interval === 'year' ? 'YEAR' : 'MONTH' },
      })
    }
  }
  return {
    '@type': 'Product',
    'name': tr.t('pricing.product_name'),
    'description': tr.t('pricing.product_description'),
    'brand': { '@type': 'Brand', 'name': 'MapsHQ' },
    url,
    offers,
  }
}
