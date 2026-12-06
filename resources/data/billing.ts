/**
 * The plans the dashboard's billing page (#123) offers, read from
 * `config/saas.ts`: the one place a plan number lives (#76). Only the
 * recurring prices are offered; overage prices are listed as rates.
 */
import saas from '../../config/saas'

export interface PlanOption {
  key: string
  name: string
  description: string
  limits: { sessions: number | null, requests: number | null }
  prices: Array<{ key: string, amount: number, interval: string, currency: string }>
  /** Cents per unit past the allowance, per meter; empty when the plan has no overage. */
  overage: Record<string, number>
}

interface PricingEntry { key: string, price: number, interval: string, currency: string, meter?: string }
interface PlanEntry {
  key: string
  productName: string
  description?: string
  pricing?: PricingEntry[]
  limits?: Record<string, number | null>
  overage?: Record<string, { priceKey: string }>
}

export const plans: PlanOption[] = (saas.plans as unknown as PlanEntry[]).map((plan) => {
  const pricing = plan.pricing ?? []
  const overage: Record<string, number> = {}
  for (const [meter, rule] of Object.entries(plan.overage ?? {})) {
    const price = pricing.find(p => p.key === rule.priceKey)
    if (price)
      overage[meter] = price.price
  }
  return {
    key: plan.key,
    name: plan.productName.replace(/^MapsHQ /, ''),
    description: plan.description ?? '',
    limits: { sessions: plan.limits?.sessions ?? null, requests: plan.limits?.requests ?? null },
    prices: pricing.filter(p => !p.meter).map(p => ({ key: p.key, amount: p.price, interval: p.interval, currency: p.currency })),
    overage,
  }
})
