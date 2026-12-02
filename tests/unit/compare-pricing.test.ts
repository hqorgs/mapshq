import { describe, expect, it } from 'bun:test'
import competitors from '../../content/compare/competitors.json'
import { comparison, googleSessionCost, mapshqCost, tieredCost } from '../../resources/data/compare'

const mapbox = competitors.vendors.mapbox

describe('tieredCost', () => {
  it('applies each tier price only to the units inside it', () => {
    const tiers = [{ upTo: 100, perThousand: 0 }, { upTo: 1100, perThousand: 2 }, { upTo: null, perThousand: 1 }]
    expect(tieredCost(50, tiers)).toBe(0)
    expect(tieredCost(1100, tiers)).toBe(2)
    expect(tieredCost(2100, tiers)).toBe(3)
  })

  it('returns null at a contact-sales tier', () => {
    expect(tieredCost(2_000_000, mapbox.sessionPricing[0].tiers)).toBeNull()
  })
})

// The figures quoted in the #117 issue comment, recomputed from the data files.
describe('comparison figures', () => {
  it('Mapbox Search Box sessions, standard and preview', () => {
    const [standard, preview] = mapbox.sessionPricing
    expect([10_000, 100_000, 1_000_000].map(n => tieredCost(n, standard.tiers))).toEqual([86.25, 1121.25, 7941.25])
    expect([10_000, 100_000, 1_000_000].map(n => tieredCost(n, preview.tiers))).toEqual([28.5, 298.5, 2648.5])
  })

  it('Google Places sessions at five Autocomplete requests per session', () => {
    expect([10_000, 100_000, 1_000_000].map(googleSessionCost)).toEqual([113.2, 1612.7, 8962.7])
  })

  it('MapsHQ picks the cheapest plan', () => {
    expect(mapshqCost(10_000, 'sessions')).toEqual({ plan: 'Free', cost: 0 })
    expect(mapshqCost(100_000, 'sessions')).toEqual({ plan: 'Pro', cost: 29 })
    expect(mapshqCost(1_000_000, 'sessions')).toEqual({ plan: 'Business', cost: 199 })
    expect(mapshqCost(150_000, 'sessions')).toEqual({ plan: 'Pro', cost: 104 })
  })

  it('every claim on both pages links a source with a read date', () => {
    for (const key of ['mapbox', 'google'] as const) {
      const page = comparison(key)
      for (const row of [...page.features, ...page.terms])
        expect(row.sourceUrl).toMatch(/^https:\/\//)
      for (const source of page.sources)
        expect(source.read).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(page.strengths.length).toBeGreaterThanOrEqual(2)
    }
  })
})
