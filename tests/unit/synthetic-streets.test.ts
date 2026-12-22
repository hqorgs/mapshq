import { describe, expect, it } from 'bun:test'
import { syntheticStreets } from '../../app/Data/bench/syntheticStreets'

describe('made-up benchmark streets (#7, #61)', () => {
  const streets = [...syntheticStreets(20_000, 500)]

  it('are the same on every run, with their own ids', () => {
    expect([...syntheticStreets(20_000, 500)]).toEqual(streets)
    expect(streets[0]!.id).toBe('500')
    expect(new Set(streets.map(s => s.id)).size).toBe(20_000)
  })

  it('share words the way real streets do: no first word on more than a fifth, and mostly distinct names', () => {
    const first = new Map<string, number>()
    for (const s of streets)
      first.set(s.name.split(' ')[0]!, (first.get(s.name.split(' ')[0]!) ?? 0) + 1)
    expect(Math.max(...first.values())).toBeLessThan(4_000)
    expect(new Set(streets.map(s => s.name)).size).toBeGreaterThan(12_000)
    expect(streets.every(s => Math.abs(s.location.lat) <= 90 && Math.abs(s.location.lng) <= 180)).toBe(true)
  })
})
