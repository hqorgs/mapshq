import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { beforeAll, describe, expect, it } from 'bun:test'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { planOverage } from '../../app/Billing/policy'
import mapshq from '../../config/mapshq'
import saas from '../../config/saas'
import { cheapest, dollars, estimateAll, estimatePlan, units } from '../../resources/data/estimate'
import type { Translator } from '../../app/Support/i18n'
import type { PricingPagePlan } from '../../resources/data/pricing'
import { translator } from '../../app/Support/i18n'
import { estimatePlans, FEATURES, perThousand, pricingPlans as plansFor, pricingStructuredData } from '../../resources/data/pricing'

/**
 * The pricing page (#116): everything on it comes from config/saas.ts, every
 * paid button starts checkout for exactly its plan and interval, and the
 * calculator's bill is what overage invoicing (#79) would charge.
 */

interface ConfigPlan {
  key: string
  free?: boolean
  productName: string
  pricing: Array<{ key: string, price: number, interval: string, meter?: string }>
  limits: Record<string, number>
  features: string[]
}
const PLANS = saas.plans as unknown as ConfigPlan[]
const plan = (key: string) => estimatePlans.find(p => p.key === key)!

let html = ''
let tr: Translator
let pricingPlans: PricingPagePlan[]

beforeAll(async () => {
  tr = await translator('en')
  pricingPlans = plansFor(tr)
  html = await renderTemplate('resources/views/pricing.stx', { options: await loadStxConfig(process.cwd()) })
}, 60_000)

describe('the calculator (#116)', () => {
  it('worked example 1: 5,000 sessions and 2,000 requests fit Free, at nothing', () => {
    const best = cheapest(estimatePlans, { sessions: 5_000, requests: 2_000 })
    expect(best).toMatchObject({ plan: 'free', interval: 'month', total: 0 })
  })

  it('worked example 2: 150,000 sessions and 120,000 requests are cheapest on monthly Pro, with overage', () => {
    // By hand: $29.00 + 50,000 × $0.0015 ($75.00) + 20,000 × $0.00075 ($15.00) = $119.00.
    const usage = { sessions: 150_000, requests: 120_000 }
    const best = cheapest(estimatePlans, usage)!
    expect(best).toMatchObject({ plan: 'pro', interval: 'month', base: 2900, overage: { sessions: 7500, requests: 1500 }, total: 11_900 })
    // Free is capped, and a yearly price carries no overage, so neither can serve it.
    expect(estimatePlan(plan('free'), usage, 'month')!.fits).toBe(false)
    expect(estimatePlan(plan('pro'), usage, 'year')!.fits).toBe(false)
  })

  it('worked example 3: 1,000,000 sessions and 300,000 requests are cheapest on yearly Business', () => {
    // By hand: Pro monthly $29 + 900,000 × $0.0015 + 200,000 × $0.00075 = $1,529.00;
    // Business monthly $199.00 (inside its allowance); Business yearly $1,990 / 12 = $165.83.
    const usage = { sessions: 1_000_000, requests: 300_000 }
    const all = estimateAll(estimatePlans, usage)
    expect(all.find(e => e.plan === 'pro' && e.interval === 'month')!.total).toBe(152_900)
    expect(all.find(e => e.plan === 'business' && e.interval === 'month')!.total).toBe(19_900)
    expect(cheapest(estimatePlans, usage)).toMatchObject({ plan: 'business', interval: 'year', total: 16_583 })
  })

  it('bills overage at the prices overage invoicing reports to Stripe', () => {
    for (const p of estimatePlans.filter(e => e.overage)) {
      expect(p.overage!.sessions).toBe(planOverage(p.key, 'sessions')!.centsPerUnit!)
      expect(p.overage!.requests).toBe(planOverage(p.key, 'requests')!.centsPerUnit!)
    }
    expect(planOverage('free', 'sessions')).toBeNull()
    expect(plan('free').overage).toBeNull()
  })

  it('finds nothing past every yearly allowance when no monthly plan bills overage', () => {
    const capped = estimatePlans.map(p => ({ ...p, overage: null }))
    expect(cheapest(capped, { sessions: 5_000_000, requests: 0 })).toBeNull()
  })

  it('reads what was typed as whole, non-negative units', () => {
    expect(units('12,5')).toBe(0)
    expect(units('1500.9')).toBe(1500)
    expect(units('-3')).toBe(0)
    expect(units('')).toBe(0)
  })

  it('formats amounts with one formatter per locale (#130)', () => {
    // Built for each amount, the formatters were half the page's hydration on a phone.
    const NumberFormat = Intl.NumberFormat
    let made = 0
    Intl.NumberFormat = function (...args: ConstructorParameters<typeof NumberFormat>) {
      made++
      return new NumberFormat(...args)
    } as unknown as typeof Intl.NumberFormat
    try {
      const amounts = Array.from({ length: 50 }, (_, i) => dollars(i * 12_345, 'en-GB'))
      expect(amounts[1]).toBe('US$123.45')
      expect(dollars(152_900, 'de-DE').replace(/\s/g, ' ')).toBe('1.529,00 $')
      expect(dollars(152_900, 'de-DE')).toBe(dollars(152_900, 'de-DE'))
      expect(made).toBeLessThanOrEqual(2)
    }
    finally {
      Intl.NumberFormat = NumberFormat
    }
  })
})

describe('plan data from config/saas.ts (#116)', () => {
  it('labels every feature a plan grants, so none is left off the page', () => {
    const granted = new Set(PLANS.flatMap(p => p.features))
    for (const feature of granted)
      expect(FEATURES as readonly string[], `config/saas.ts grants "${feature}" but the pricing page does not list it`).toContain(feature)
  })

  it('takes every price, allowance and overage rate from the plan definitions', () => {
    for (const config of PLANS) {
      const shown = pricingPlans.find(p => p.id === config.key)!
      const month = config.pricing.find(p => !p.meter && p.interval === 'month')
      const year = config.pricing.find(p => !p.meter && p.interval === 'year')
      expect(shown.prices).toEqual(config.free ? { month: 0, year: 0 } : { month: month!.price / 100, year: year!.price / 100 })
      expect(shown.features!.sessions).toBe(config.limits.sessions)
      expect(shown.features!.requests).toBe(config.limits.requests)
      expect(shown.features!.ratePerSecond).toBe(config.limits.ratePerSecond)
      expect(shown.features!.seats).toBe(config.limits.seats)
    }
    expect(perThousand(tr, 0.15)).toBe('$1.50 per 1,000')
    expect(pricingPlans.find(p => p.id === 'pro')!.features!.overage_sessions).toBe('$1.50 per 1,000')
    expect(pricingPlans.find(p => p.id === 'free')!.features!.overage_sessions).toBe('Hard cap')
  })

  it('sends Free to sign-up and each paid plan to checkout of exactly that price, per interval', () => {
    for (const config of PLANS) {
      const shown = pricingPlans.find(p => p.id === config.key)!
      if (config.free) {
        expect(shown.ctas.month.href).toBe('/register')
        expect(shown.ctas.year.href).toBe('/register')
        continue
      }
      for (const interval of ['month', 'year'] as const) {
        const price = config.pricing.find(p => !p.meter && p.interval === interval)!
        expect(shown.ctas[interval].href).toBe(`/dashboard/billing?plan=${price.key}`)
      }
    }
  })

  it('describes every offer for search results', () => {
    const data = pricingStructuredData(tr) as { offers: Array<{ name: string, price: string }> }
    expect(data.offers.map(o => [o.name, o.price])).toEqual([
      ['Free', '0'],
      ['Pro, monthly', '29.00'],
      ['Pro, yearly', '290.00'],
      ['Business, monthly', '199.00'],
      ['Business, yearly', '1990.00'],
    ])
  })
})

describe('the page (#116)', () => {
  it('shows every plan in config/saas.ts, with both intervals\' buttons', () => {
    for (const config of PLANS) {
      expect(html).toContain(`data-stx-pricing-plan="${config.key}"`)
      expect(html).toContain(config.productName.replace(/^MapsHQ /, ''))
    }
    for (const key of ['mapshq_pro_monthly', 'mapshq_pro_yearly', 'mapshq_business_monthly', 'mapshq_business_yearly'])
      expect(html).toContain(`href="/dashboard/billing?plan=${key}"`)
    expect(html).toContain('href="/register"')
  })

  it('prints the prices, allowances and rates the config gives', () => {
    for (const text of ['$29', '$290', '$199', '$1,990', '10,000', '100,000', '1,000,000', '$1.50 per 1,000', '$0.75 per 1,000', '$1.00 per 1,000', '$0.50 per 1,000', 'Hard cap'])
      expect(html).toContain(text)
  })

  it('explains the free limit, the units, attribution and the FAQ, and carries the calculator', () => {
    for (const marker of ['free-limit', 'calculator', 'estimate', 'units', 'attribution', 'faq'])
      expect(html).toContain(`data-pricing="${marker}"`)
    expect(html).toContain('up to 50 suggest calls')
    expect(html).toContain('80% and 100%')
  })

  /*
   * A screen reader's heading list is the page's outline: the plan cards sit
   * straight under the page title, so their names are h2, not h3 under nothing.
   * PricingPlan takes the level from stx 83b3d8bcb8b; before a release with it
   * the cards stay h3, and this waits.
   */
  const takesHeadingLevel = readFileSync(resolve('node_modules/@stacksjs/components/src/ui/pricing/PricingPlan.stx'), 'utf8').includes('headingLevel')
  it.skipIf(!takesHeadingLevel)('skips no heading level, from the title down', () => {
    // From the page title on: the header's closed menu drawer has its own heading before it.
    const page = html.replace(/<(script|template)\b[\s\S]*?<\/\1>/gi, '')
    const levels = [...page.slice(page.search(/<h1\b/i)).matchAll(/<h([1-6])\b/gi)].map(m => Number(m[1]))
    expect(levels[0]).toBe(1)
    const skips = levels.flatMap((level, i) => i > 0 && level > levels[i - 1]! + 1 ? [`h${levels[i - 1]} -> h${level}`] : [])
    expect(skips).toEqual([])
  })

  it('is indexable at its canonical URL with product structured data', () => {
    expect(html).toContain('/pricing"')
    expect(html).toContain('"@type":"Product"')
    expect(html).not.toContain('noindex')
  })

  it('is the view behind /pricing, where the home page and quota refusals send people', async () => {
    // Pages are routed by file: resources/views/pricing.stx is /pricing.
    expect(await Bun.file('resources/views/pricing.stx').exists()).toBe(true)
    expect(String(mapshq.quota.upgradeUrl)).toEndWith('/pricing')
    expect(await Bun.file('resources/views/index.stx').text()).toContain('href="/pricing"')
  })
})
