import type { RankCandidate } from '../../../app/Search/rank'
import type { Resolution } from '../../../app/Search/resolveHouseNumber'
import type { StreetDocument, StreetHit } from '../../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { rank } from '../../../app/Search/rank'

const doc = (id: string, extra: Partial<StreetDocument> = {}): StreetDocument =>
  ({ id, kind: 'street', name: id, locality: ['x'], country: 'US', location: { lat: 0, lng: 0 }, importance: 100, ...extra })
const hit = (id: string, textScore: number, extra: Partial<StreetDocument> = {}, distanceMeters?: number): StreetHit =>
  ({ document: doc(id, extra), textScore, typos: 0, ...(distanceMeters !== undefined ? { distanceMeters } : {}) })
const res = (numberHit: Resolution['numberHit'], houseNumber = '1600'): Resolution =>
  ({ confidence: numberHit === 'exact' ? 'rooftop' : numberHit === 'none' ? 'street' : 'interpolated', accuracy: 'rooftop', numberHit, location: null, sources: [], houseNumber })

describe('ranking (#51)', () => {
  it('puts the Pennsylvania Avenue that has 1600 above those that do not', () => {
    const candidates: RankCandidate[] = [
      { hit: hit('pa-ave-pittsburgh', 0.9, { importance: 5000 }), resolution: res('none') },
      { hit: hit('pa-ave-dc', 0.9, { importance: 3000 }), resolution: res('exact') },
      { hit: hit('pa-ave-baltimore', 0.9, { importance: 4000 }), resolution: res('interpolated') },
    ]
    expect(rank(candidates, { hasNumber: true, hasProximity: false, limit: 10 }).map(r => r.id))
      .toEqual(['pa-ave-dc:1600', 'pa-ave-baltimore:1600', 'pa-ave-pittsburgh'])
  })

  it('keeps the text bucket primary: a stronger text match beats a number hit', () => {
    const out = rank([
      { hit: hit('weak', 0.4), resolution: res('exact') },
      { hit: hit('strong', 0.95), resolution: res('none') },
    ], { hasNumber: true, hasProximity: false, limit: 10 })
    expect(out.map(r => r.hit.document.id)).toEqual(['strong', 'weak'])
  })

  it('lets a place outrank a street only on a strictly stronger bucket', () => {
    const place = (s: number): RankCandidate => ({ hit: hit('paris', s, { kind: 'place', importance: 1_000_000 }) })
    const street = { hit: hit('rue-de-paris', 0.9, { importance: 1 }) }
    expect(rank([place(0.9), street], { hasNumber: false, hasProximity: false, limit: 5 })[0]!.hit.document.id).toBe('rue-de-paris')
    expect(rank([place(0.99), { hit: hit('rue-de-paris', 0.7) }], { hasNumber: false, hasProximity: false, limit: 5 })[0]!.hit.document.id).toBe('paris')
  })

  it('prefers the nearer of two equal streets when a proximity point is given', () => {
    const out = rank([
      { hit: hit('far', 0.9, {}, 400_000) },
      { hit: hit('near', 0.9, {}, 2_000) },
    ], { hasNumber: false, hasProximity: true, limit: 5 })
    expect(out.map(r => r.id)).toEqual(['near', 'far'])
  })

  it('collapses duplicates by id, keeping the best, and truncates after ranking', () => {
    const out = rank([
      { hit: hit('a', 0.5) },
      { hit: hit('a', 0.9) },
      { hit: hit('b', 0.8) },
      { hit: hit('c', 0.99) },
    ], { hasNumber: false, hasProximity: false, limit: 2 })
    // a (0.9) and c (0.99) share the top bucket and tie, so the id breaks it.
    expect(out.map(r => r.id)).toEqual(['a', 'c'])
    expect(out[0]!.hit.textScore).toBe(0.9)
  })

  it('is deterministic, in 0..1, and non-increasing', () => {
    const many: RankCandidate[] = Array.from({ length: 200 }, (_, i) => ({
      hit: hit(`s${(i * 7919) % 200}`, ((i * 31) % 100) / 100, { importance: (i * 13) % 50 }, (i * 977) % 50_000),
      resolution: res((['exact', 'interpolated', 'none'] as const)[i % 3]!, String(i)),
    }))
    const ctx = { hasNumber: true, hasProximity: true, limit: 500 }
    const a = rank(many, ctx)
    const b = rank([...many].reverse(), ctx)
    expect(a.map(r => r.id)).toEqual(b.map(r => r.id))
    for (let i = 0; i < a.length; i++) {
      expect(a[i]!.relevance).toBeGreaterThanOrEqual(0)
      expect(a[i]!.relevance).toBeLessThanOrEqual(1)
      if (i) expect(a[i]!.relevance).toBeLessThanOrEqual(a[i - 1]!.relevance)
    }
  })

  it('attaches score parts only when asked', () => {
    const c = [{ hit: hit('a', 0.9) }]
    expect(rank(c, { hasNumber: false, hasProximity: false, limit: 1 })[0]!.parts).toBeUndefined()
    expect(rank(c, { hasNumber: false, hasProximity: false, limit: 1, debug: true })[0]!.parts).toMatchObject({ bucket: 5, tier: 11 })
  })
})
