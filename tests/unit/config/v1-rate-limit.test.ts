import { describe, expect, it } from 'bun:test'
import mapshq from '../../../config/mapshq'
import security from '../../../config/security'
import { INTERNAL_SCOPE } from '../../../app/Billing/scopes'

type Limit = (request: Record<string, unknown>) => { max: number, per: string }
const v1 = (security as unknown as { rateLimiters: { v1: { limit: Limit } } }).rateLimiters.v1

const keyed = (scopes: string[], entitlements: { ratePerSecond: number, internal?: boolean }, extra: Record<string, unknown> = {}) =>
  ({ _maps: { key: { scopes }, entitlements, ...extra } })

// #61, #74: each key spends its team plan's rate; MapsHQ's own traffic does not.
describe('the /v1 rate limit', () => {
  it('holds a customer key to its plan', () => {
    expect(v1.limit(keyed(['geocode'], { ratePerSecond: 10 }))).toEqual({ max: 10, per: 'second' })
  })

  it('lets an internal key (probes, load tests) past its team plan\'s rate', () => {
    expect(v1.limit(keyed(['geocode', INTERNAL_SCOPE], { ratePerSecond: 10 }))).toEqual({ max: mapshq.internal.perSecond, per: 'second' })
    expect(mapshq.internal.perSecond).toBeGreaterThan(100)
  })

  it('lets any key of an internal account past its plan\'s rate (#113)', () => {
    expect(v1.limit(keyed(['geocode'], { ratePerSecond: 10, internal: true }))).toEqual({ max: mapshq.internal.perSecond, per: 'second' })
  })

  it('still holds a throttled customer key and the demo key to their own budgets', () => {
    expect(v1.limit(keyed(['geocode'], { ratePerSecond: 50 }, { throttled: true }))).toEqual({ max: mapshq.abuse.throttle.perSecond, per: 'second' })
    expect(v1.limit(keyed(['geocode'], { ratePerSecond: 50 }, { demo: true })).max).toBe(Math.min(mapshq.demo.perSecond, 50))
  })
})
