import { describe, expect, it } from 'bun:test'
import { optimizeRoute } from '../../../app/Support/Routing/optimize'

function bruteForceOpen(matrix: number[][], fixedStart: number | null, fixedEnd: number | null, roundtrip: boolean): number {
  const n = matrix.length
  const perm = (arr: number[]): number[][] => {
    if (arr.length <= 1) return [arr]
    const out: number[][] = []
    for (let i = 0; i < arr.length; i++) {
      const rest = [...arr.slice(0, i), ...arr.slice(i + 1)]
      for (const p of perm(rest)) out.push([arr[i]!, ...p])
    }
    return out
  }
  let best = Number.POSITIVE_INFINITY
  for (const order of perm(Array.from({ length: n }, (_, i) => i))) {
    if (fixedStart !== null && order[0] !== fixedStart) continue
    if (!roundtrip && fixedEnd !== null && order[n - 1] !== fixedEnd) continue
    let sum = 0
    for (let i = 0; i < n - 1; i++) sum += matrix[order[i]!]![order[i + 1]!]!
    if (roundtrip) sum += matrix[order[n - 1]!]![order[0]!]!
    if (sum < best) best = sum
  }
  return best
}

describe('route optimization solver (#177)', () => {
  it('matches exhaustive brute-force optimum on a fixed 8-stop asymmetric fixture', () => {
    // 8 points arranged around a ring with a known optimal cycle 0->2->5->1->7->3->6->4->0
    const coords = [
      [0, 0],
      [3, 1],
      [1, 0.2],
      [2.8, 3],
      [0.2, 2.2],
      [2, 0.4],
      [1.5, 3.2],
      [3.5, 2],
    ] as const
    const n = coords.length
    const durations = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => {
        if (i === j) return 0
        const dx = coords[i]![0] - coords[j]![0]
        const dy = coords[i]![1] - coords[j]![1]
        // Asymmetric slight bias
        return Math.round((Math.hypot(dx, dy) * 100) + (i < j ? 3 : 7))
      }))

    const expected = bruteForceOpen(durations, 0, null, true)
    const sol = optimizeRoute({ durations, distances: durations, source: 'first', roundtrip: true })
    expect(sol.solver).toBe('exact')
    expect(sol.order[0]).toBe(0)
    expect(sol.order[sol.order.length - 1]).toBe(0)
    expect(sol.totalDuration).toBe(expected)

    // Sum of leg durations equals totalDuration
    const legSum = sol.legs.reduce((s, l) => s + l.duration, 0)
    expect(legSum).toBe(sol.totalDuration)

    // Determinism: repeating produces identical order
    const sol2 = optimizeRoute({ durations, distances: durations, source: 'first', roundtrip: true })
    expect(sol2.order).toEqual(sol.order)
  })

  it('respects fixed start and fixed end on open tours', () => {
    const durations = [
      [0, 50, 10, 80, 90],
      [50, 0, 12, 15, 20],
      [10, 12, 0, 30, 60],
      [80, 15, 30, 0, 10],
      [90, 20, 60, 10, 0],
    ]
    const expected = bruteForceOpen(durations, 0, 4, false)
    const sol = optimizeRoute({ durations, source: 'first', destination: 'last', roundtrip: false })
    expect(sol.order[0]).toBe(0)
    expect(sol.order[sol.order.length - 1]).toBe(4)
    expect(sol.totalDuration).toBe(expected)
    expect(sol.order).toEqual([0, 2, 1, 3, 4])
  })

  it('solves 16-stop heuristic deterministically and visits every stop once', () => {
    const n = 16
    const pts = Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * ((i * 7) % n)) / n
      return [Math.cos(a) * 10, Math.sin(a) * 10] as const
    })
    const durations = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => Math.round(Math.hypot(pts[i]![0] - pts[j]![0], pts[i]![1] - pts[j]![1]) * 10)))

    const sol1 = optimizeRoute({ durations, source: 'first', roundtrip: true })
    const sol2 = optimizeRoute({ durations, source: 'first', roundtrip: true })
    expect(sol1.solver).toBe('heuristic')
    expect(sol1.order).toEqual(sol2.order)
    expect(new Set(sol1.order.slice(0, -1)).size).toBe(n)
    expect(sol1.order[0]).toBe(0)
    expect(sol1.order[sol1.order.length - 1]).toBe(0)
  })
})
