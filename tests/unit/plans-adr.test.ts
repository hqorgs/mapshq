import { describe, expect, it } from 'bun:test'
import saas from '../../config/saas'
import adr from '../../docs/adr/0005-plans.json'

/** The plans sold are the plans decided (#210): config/saas.ts, which the pricing page reads, against ADR 0005. */
describe('config/saas.ts and ADR 0005', () => {
  it('sell the same plans, in the same order', () => {
    expect(saas.plans.map(plan => [plan.key, plan.productName])).toEqual(adr.plans.map(plan => [plan.key, plan.productName]))
  })

  for (const decided of adr.plans) {
    it(`${decided.productName}: price, allowances, overage and features`, () => {
      const sold = saas.plans.find(plan => plan.key === decided.key)!
      const prices = sold.pricing as ReadonlyArray<{ key: string, price: number, interval: string, currency: string, meter?: string }>
      expect(prices.filter(price => !price.meter)).toEqual(decided.pricing)
      expect(sold.limits).toMatchObject(decided.limits)

      const overage: Record<string, number> = {}
      for (const [unit, { priceKey }] of Object.entries((sold as { overage?: Record<string, { priceKey: string }> }).overage ?? {}))
        overage[`${unit}PerThousand`] = Math.round(prices.find(price => price.key === priceKey)!.price * 1000)
      expect(overage).toEqual({ ...decided.overage })

      const features = sold.features as readonly string[]
      const { attributionRequired, ...included } = decided.features
      expect(features.includes('unbranded')).toBe(!attributionRequired)
      for (const [feature, has] of Object.entries(included))
        expect([feature, features.includes(feature)]).toEqual([feature, has])
    })
  }
})
