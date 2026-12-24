import { describe, expect, it } from 'bun:test'
import { BILLING_METER_OF } from '../../app/Billing/meter'
import { buildLinePath, endpointBars, formatCount, inPlan, SESSION_METERS, shapeUsageOverview, usagePeriodQuery } from '../../resources/functions/usage/series'

describe('shared usage series shaping (#133)', () => {
  it('computes exact period totals, quota percentage, daily series, and endpoint bars', () => {
    const shaped = shapeUsageOverview({
      plan: 'pro',
      meters: [
        { meter: 'requests', used: 25_000, limit: 100_000 },
        { meter: 'sessions', used: 4_000, limit: 10_000 },
      ],
      daily: [
        { day: '2026-12-01', meter: 'suggest_sessions', count: 1_500 },
        { day: '2026-12-01', meter: 'geocode_requests', count: 8_000 },
        { day: '2026-12-01', meter: 'reverse_requests', count: 2_000 },
        { day: '2026-12-02', meter: 'suggest_sessions', count: 2_500 },
        { day: '2026-12-02', meter: 'verify_requests', count: 5_000 },
        { day: '2026-12-02', meter: 'geocode_permanent', count: 10_000 },
      ],
    })

    expect(shaped.planName).toBe('Pro')
    expect(shaped.requests).toBe(25_000)
    expect(shaped.sessions).toBe(4_000)
    expect(shaped.quotaPercent).toBe(40)
    expect(shaped.isEmpty).toBe(false)
    expect(shaped.daily).toEqual([
      { day: '2026-12-01', requests: 10_000, sessions: 1_500 },
      { day: '2026-12-02', requests: 15_000, sessions: 2_500 },
    ])
    expect(shaped.endpoints).toEqual([
      { key: 'suggest', label: 'Suggest + retrieve', count: 4_000 },
      { key: 'search', label: 'Search', count: 8_000 },
      { key: 'reverse', label: 'Reverse', count: 2_000 },
      { key: 'verify', label: 'Verify', count: 5_000 },
      { key: 'permanent', label: 'Permanent', count: 10_000 },
      { key: 'other', label: 'Other', count: 0 },
    ])

    const path = buildLinePath(shaped.daily.map(d => d.requests))
    expect(path.startsWith('M')).toBe(true)
    expect(path).toContain(' L')

    const bars = endpointBars(shaped.endpoints)
    expect(bars.map(b => [b.key, b.width])).toEqual([
      ['suggest', '40%'],
      ['search', '80%'],
      ['reverse', '20%'],
      ['verify', '50%'],
      ['permanent', '100%'],
      ['other', '0%'],
    ])
  })

  it('draws two lines on one scale when they share a top', () => {
    const lowest = (path: string): number => Math.min(...[...path.matchAll(/ ([\d.]+)(?= L|$)/g)].map(m => Number(m[1])))
    // y runs downwards: the line at the top of the chart is at the 12px padding.
    expect(lowest(buildLinePath([50, 100], 100))).toBe(12)
    expect(lowest(buildLinePath([25, 50], 100))).toBe(70)
  })

  it('keeps a barely used endpoint apart from an unused one', () => {
    const bars = endpointBars([
      { key: 'search', label: 'Search', count: 1_000_000 },
      { key: 'reverse', label: 'Reverse', count: 1 },
      { key: 'verify', label: 'Verify', count: 0 },
    ])
    expect(bars.map(b => b.width)).toEqual(['100%', '1%', '0%'])
  })

  it('groups the thousands of a count', () => {
    expect([0, 999, 38_412, 1_000_000].map(formatCount)).toEqual(['0', '999', '38,412', '1,000,000'])
  })

  it('marks zero-usage accounts as empty', () => {
    const shaped = shapeUsageOverview({
      plan: 'free',
      meters: [
        { meter: 'requests', used: 0, limit: 10_000 },
        { meter: 'sessions', used: 0, limit: 1_000 },
      ],
      daily: [],
    })
    expect(shaped.isEmpty).toBe(true)
    expect(buildLinePath([])).toBe('')
  })

  it('reads as sessions exactly the meters billing does', () => {
    expect([...SESSION_METERS].sort()).toEqual(Object.entries(BILLING_METER_OF).filter(([, billing]) => billing === 'sessions').map(([meter]) => meter).sort())
  })

  it('counts every unit in some bar, and draws quiet days as zero', () => {
    const shaped = shapeUsageOverview({
      period: { key: '2026-12', start: '2026-12-01T00:00:00.000Z', end: '2027-01-01T00:00:00.000Z' },
      daily: [{ day: '2026-12-02', meter: 'navigation', count: 2 }, { day: '2026-12-04', meter: 'batch_rows', count: 5 }],
    }, new Date('2026-12-05T10:00:00Z'))
    expect(shaped.endpoints.reduce((n, e) => n + e.count, 0)).toBe(7)
    expect(shaped.daily).toEqual([
      { day: '2026-12-01', requests: 0, sessions: 0 },
      { day: '2026-12-02', requests: 0, sessions: 2 },
      { day: '2026-12-03', requests: 0, sessions: 0 },
      { day: '2026-12-04', requests: 5, sessions: 0 },
      { day: '2026-12-05', requests: 0, sessions: 0 },
    ])
  })

  it('adds up a chosen range from its days, across months', () => {
    expect(usagePeriodQuery('last_30_days', new Date('2027-03-01T12:00:00Z'))).toEqual({ daily: '1', from: '2027-01-31', to: '2027-03-01' })
    const shaped = shapeUsageOverview({
      meters: [{ meter: 'requests', used: 1, limit: 10 }],
      range: { from: '2027-01-31', to: '2027-03-01' },
      daily: [{ day: '2027-01-31', meter: 'geocode_requests', count: 4 }, { day: '2027-03-01', meter: 'suggest_sessions', count: 3 }],
    })
    expect([shaped.requests, shaped.sessions, shaped.quotaPercent, shaped.daily.length]).toEqual([4, 3, 10, 30])
  })
})

describe('a meter the plan leaves out (#121)', () => {
  it('has an allowance of 0, unlike an unlimited one or one with use on it', () => {
    expect(inPlan({ used: 0, limit: 0 })).toBe(false)
    expect(inPlan({ used: 3, limit: 0 })).toBe(true)
    expect(inPlan({ used: 0, limit: null })).toBe(true)
    expect(inPlan({ used: 0, limit: 10 })).toBe(true)
  })
})
