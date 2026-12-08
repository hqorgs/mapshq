/**
 * The comparison pages' numbers (#117): competitor prices from the one dated,
 * sourced data file (`content/compare/competitors.json`) and MapsHQ prices from
 * `config/saas.ts`, the single source of truth for plans and allowances.
 *
 * Nothing here types a price in: every figure is computed from those two files,
 * so a change to either updates both pages and the pricing calculator.
 */
import saasConfig from '../../config/saas'
import competitorsJson from '../../content/compare/competitors.json'

export interface Tier {
  /** Upper bound of the tier in monthly units; null for the open-ended last tier. */
  upTo: number | null
  /** USD per 1,000 units; null when the vendor says "contact sales". */
  perThousand: number | null
}

export interface Source { id: string, title: string, url: string, read: string }
export interface Claim { value: string, source: string }
export interface Term { topic: string, text: string, source: string, section: string }

export interface Scenario { key: string, label: string, sessions: number, requests: number }

interface Plan {
  key: string
  productName: string
  pricing: { key: string, price: number, interval?: string, meter?: string }[]
  limits: { sessions: number, requests: number, ratePerSecond: number, seats: number }
  overage: { sessionsPerThousand: number, requestsPerThousand: number } | null
  features: { attributionRequired: boolean, ipGeolocation: boolean }
}

const competitors = competitorsJson as unknown as {
  lastVerified: string
  scenarios: Scenario[]
  vendors: Record<string, any>
}

const plans: Plan[] = (saasConfig.plans as unknown as Array<Record<string, any>>).map((p) => {
  const pricing = (p.pricing ?? []) as Array<{ key: string, price: number, interval?: string, meter?: string }>
  const overageCfg = p.overage as { sessions?: { priceKey: string }, requests?: { priceKey: string } } | undefined
  const sessionsUnit = overageCfg?.sessions ? pricing.find(entry => entry.key === overageCfg.sessions!.priceKey)?.price : undefined
  const requestsUnit = overageCfg?.requests ? pricing.find(entry => entry.key === overageCfg.requests!.priceKey)?.price : undefined
  const overage = sessionsUnit !== undefined && requestsUnit !== undefined
    ? { sessionsPerThousand: Math.round(sessionsUnit * 1000), requestsPerThousand: Math.round(requestsUnit * 1000) }
    : null
  const featuresList = (p.features ?? []) as string[]
  return {
    key: String(p.key),
    productName: String(p.productName),
    pricing: pricing.filter(entry => !entry.meter),
    limits: {
      sessions: Number(p.limits?.sessions ?? 0),
      requests: Number(p.limits?.requests ?? 0),
      ratePerSecond: Number(p.limits?.ratePerSecond ?? 0),
      seats: Number(p.limits?.seats ?? 0),
    },
    overage,
    features: { attributionRequired: !featuresList.includes('unbranded'), ipGeolocation: featuresList.includes('ipGeolocation') },
  }
})

export const lastVerified: string = competitors.lastVerified
export const scenarios: Scenario[] = competitors.scenarios

/**
 * Cost of `units` in a month under graduated tiers: each tier's price applies to the units
 * that fall inside it. Returns null when the units reach a "contact sales" tier.
 */
export function tieredCost(units: number, tiers: Tier[]): number | null {
  let cost = 0
  let floor = 0
  for (const tier of tiers) {
    if (units <= floor)
      break
    const ceiling = tier.upTo ?? Number.POSITIVE_INFINITY
    const inTier = Math.min(units, ceiling) - floor
    if (inTier > 0) {
      if (tier.perThousand === null)
        return null
      cost += inTier * tier.perThousand / 1000
    }
    floor = ceiling
  }
  return Math.round(cost * 100) / 100
}

export interface MapsHQQuote { plan: string, cost: number | null }

/** The cheapest MapsHQ plan for a month of `sessions` or `requests`, with its cost. */
export function mapshqCost(units: number, unit: 'sessions' | 'requests'): MapsHQQuote {
  let best: MapsHQQuote = { plan: 'Enterprise', cost: null }
  for (const plan of plans) {
    const monthly = plan.pricing.find(p => p.interval === 'month')
    const base = monthly ? monthly.price / 100 : 0
    const included = plan.limits[unit]
    let cost: number | null = base
    if (units > included) {
      if (!plan.overage)
        cost = null
      else
        cost = base + (units - included) * (unit === 'sessions' ? plan.overage.sessionsPerThousand : plan.overage.requestsPerThousand) / 100 / 1000
    }
    if (cost !== null && (best.cost === null || cost < best.cost))
      best = { plan: plan.productName.replace(/^MapsHQ /, ''), cost: Math.round(cost * 100) / 100 }
  }
  return best
}

/** The MapsHQ plans as the pages show them. */
export const mapshqPlans = plans.map((plan) => {
  const monthly = plan.pricing.find(p => p.interval === 'month')
  return {
    name: plan.productName.replace(/^MapsHQ /, ''),
    price: monthly ? monthly.price / 100 : 0,
    sessions: plan.limits.sessions,
    requests: plan.limits.requests,
    sessionOverage: plan.overage ? plan.overage.sessionsPerThousand / 100 : null,
    requestOverage: plan.overage ? plan.overage.requestsPerThousand / 100 : null,
    attributionRequired: plan.features.attributionRequired,
    ipGeolocation: plan.features.ipGeolocation,
  }
})

export function usd(value: number | null): string {
  if (value === null)
    return 'Contact sales'
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function count(value: number): string {
  return value.toLocaleString('en-US')
}

/** Cost of a Google Places typeahead session month: Autocomplete requests plus the closing Place Details Essentials. */
export function googleSessionCost(sessions: number): number | null {
  const google = competitors.vendors.google
  const perSession: number = google.assumptions.autocompleteRequestsPerSession
  const autocomplete = tieredCost(sessions * perSession, google.autocompletePricing.tiers)
  const details = tieredCost(sessions, google.detailsPricing.tiers)
  if (autocomplete === null || details === null)
    return null
  return Math.round((autocomplete + details) * 100) / 100
}

const FEATURE_ROWS: { key: string, label: string, mapshq: string }[] = [
  { key: 'typeahead', label: 'Address typeahead', mapshq: 'Yes: /v1/suggest and /v1/retrieve, billed per session' },
  { key: 'forwardReverse', label: 'Forward and reverse geocoding', mapshq: 'Yes: /v1/search and /v1/reverse' },
  { key: 'verification', label: 'Address verification', mapshq: 'Yes: /v1/verify, billed per request' },
  { key: 'batch', label: 'Batch geocoding', mapshq: 'Yes: each row billed as one request' },
  { key: 'storage', label: 'Storing results', mapshq: 'Not at launch; a permanent-storage option is on the roadmap' },
  { key: 'sessionBilling', label: 'Session billing', mapshq: 'Up to 50 suggests and one retrieve per session, ending at the retrieve or after 120 s idle' },
  { key: 'tiles', label: 'Map tiles', mapshq: 'Vector tiles, not metered at launch; no raster or static tiles' },
  { key: 'routing', label: 'Routing', mapshq: 'Planned (Valhalla); not available at launch' },
  { key: 'traffic', label: 'Traffic', mapshq: 'Not included; bring a vendor traffic layer with your own key' },
  { key: 'satellite', label: 'Satellite imagery', mapshq: 'Not included' },
  { key: 'sdks', label: 'SDKs', mapshq: 'ts-maps, with React, Vue, Svelte, Solid, Nuxt and React Native bindings' },
]

/** Everything one comparison page renders, for `mapbox` or `google`. */
export function comparison(vendorKey: 'mapbox' | 'google') {
  const vendor = competitors.vendors[vendorKey]
  const sources: Source[] = vendor.sources
  const sourceUrl = (id: string): string => sources.find(s => s.id === id)?.url ?? ''
  const sourceTitle = (id: string): string => sources.find(s => s.id === id)?.title ?? id

  const sessionRows = scenarios.map((s) => {
    const ours = mapshqCost(s.sessions, 'sessions')
    const theirs = vendorKey === 'google'
      ? [{ label: 'Places Autocomplete + Place Details Essentials', cost: usd(googleSessionCost(s.sessions)) }]
      : (vendor.sessionPricing as { label: string, tiers: Tier[] }[]).map(p => ({ label: p.label, cost: usd(tieredCost(s.sessions, p.tiers)) }))
    return { label: s.label, volume: count(s.sessions), mapshqPlan: ours.plan, mapshq: usd(ours.cost), theirs }
  })

  const requestRows = scenarios.map((s) => {
    const ours = mapshqCost(s.requests, 'requests')
    return { label: s.label, volume: count(s.requests), mapshqPlan: ours.plan, mapshq: usd(ours.cost), theirs: usd(tieredCost(s.requests, vendor.requestPricing.tiers)) }
  })

  const sessionColumns: string[] = vendorKey === 'google'
    ? ['Places Autocomplete + Place Details Essentials']
    : (vendor.sessionPricing as { label: string }[]).map(p => p.label)

  const features = FEATURE_ROWS.map((row) => {
    const claim: Claim = vendor.features[row.key]
    return { label: row.label, mapshq: row.mapshq, theirs: claim.value, sourceUrl: sourceUrl(claim.source), sourceTitle: sourceTitle(claim.source) }
  })

  const terms = (vendor.terms as Term[]).map(t => ({
    ...t,
    section: /^\d/.test(t.section) ? `§${t.section}` : t.section,
    sourceUrl: sourceUrl(t.source),
    sourceTitle: sourceTitle(t.source),
  }))

  return {
    name: vendor.name as string,
    product: vendor.product as string,
    session: { text: vendor.session.text as string, sourceUrl: sourceUrl(vendor.session.source), sourceTitle: sourceTitle(vendor.session.source) },
    sessionColumns,
    sessionPricingSource: { url: sourceUrl(vendorKey === 'google' ? vendor.autocompletePricing.source : vendor.sessionPricing[0].source), title: sourceTitle(vendorKey === 'google' ? vendor.autocompletePricing.source : vendor.sessionPricing[0].source) },
    requestLabel: vendor.requestPricing.label as string,
    requestPricingSource: { url: sourceUrl(vendor.requestPricing.source), title: sourceTitle(vendor.requestPricing.source) },
    assumption: vendorKey === 'google' ? vendor.assumptions.text as string : '',
    sessionRows,
    requestRows,
    features,
    terms,
    strengths: vendor.strengths as string[],
    sources,
  }
}
