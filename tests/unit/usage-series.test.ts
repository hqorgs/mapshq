import { describe, expect, it } from 'bun:test'
import { buildEndpointBars, buildLinePath, shapeUsageOverview } from '../../resources/functions/usage/series'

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
      { key: 'suggest', label: 'Suggest', count: 4_000 },
      { key: 'retrieve', label: 'Retrieve', count: 10_000 },
      { key: 'search', label: 'Search', count: 8_000 },
      { key: 'reverse', label: 'Reverse', count: 2_000 },
      { key: 'verify', label: 'Verify', count: 5_000 },
    ])

    const path = buildLinePath(shaped.daily.map(d => d.requests))
    expect(path.startsWith('M')).toBe(true)
    expect(path).toContain(' L')

    const bars = buildEndpointBars(shaped.endpoints)
    expect(bars).toHaveLength(5)
    expect(bars.find(b => b.key === 'retrieve')!.height).toBeGreaterThan(bars.find(b => b.key === 'reverse')!.height)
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
})
