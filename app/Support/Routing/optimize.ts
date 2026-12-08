/**
 * Single-vehicle route optimization (TSP) solver (#177).
 *
 * Pure, deterministic, zero-network solver over a duration/distance cost matrix:
 * - Exact Held-Karp dynamic programming for `n <= 12` stops (provably optimal).
 * - Deterministic nearest-neighbor + 2-opt + or-opt refinement for `13 <= n <= 25`.
 * Supports fixed start (`source: 'first'`), fixed end (`destination: 'last'`),
 * and closed tours (`roundtrip: true`) on symmetric or asymmetric cost matrices.
 */

export interface OptimizeOptions {
  /** Duration matrix `[i][j]` in seconds (`null` means unreachable). */
  durations: ReadonlyArray<ReadonlyArray<number | null>>
  /** Optional distance matrix `[i][j]` in metres (`null` means unreachable). */
  distances?: ReadonlyArray<ReadonlyArray<number | null>>
  /** `'first'` fixes stop 0 at the start; `'any'` allows any start. Default `'first'`. */
  source?: 'first' | 'any'
  /** `'last'` fixes stop `n - 1` at the end (ignored when `roundtrip: true`); `'any'` allows any end. Default `'any'`. */
  destination?: 'last' | 'any'
  /** Return to the starting stop at the end of the tour. Default `true`. */
  roundtrip?: boolean
}

export interface OptimizeSolution {
  /** Ordered original stop indices. When `roundtrip: true`, ends with the starting stop index. */
  order: number[]
  /** Total duration (sum of leg durations in the returned order). */
  totalDuration: number
  /** Total distance (sum of leg distances in the returned order, if distances provided). */
  totalDistance: number
  /** Per-leg breakdown matching `order[k] -> order[k + 1]`. */
  legs: Array<{ from: number, to: number, duration: number, distance: number }>
  /** Solver strategy used (`exact` or `heuristic`). */
  solver: 'exact' | 'heuristic'
}

const INF = Number.POSITIVE_INFINITY

function costAt(matrix: ReadonlyArray<ReadonlyArray<number | null>>, i: number, j: number): number {
  const v = matrix[i]?.[j]
  return typeof v === 'number' && Number.isFinite(v) ? v : INF
}

function tourCost(
  order: readonly number[],
  durations: ReadonlyArray<ReadonlyArray<number | null>>,
  roundtrip: boolean,
): number {
  let sum = 0
  for (let i = 0; i < order.length - 1; i++) {
    const c = costAt(durations, order[i]!, order[i + 1]!)
    if (!Number.isFinite(c)) return INF
    sum += c
  }
  if (roundtrip && order.length > 1) {
    const back = costAt(durations, order[order.length - 1]!, order[0]!)
    if (!Number.isFinite(back)) return INF
    sum += back
  }
  return sum
}

/** Exact Held-Karp DP for a given fixed start index and optional fixed end index. */
function solveHeldKarp(
  n: number,
  durations: ReadonlyArray<ReadonlyArray<number | null>>,
  start: number,
  fixedEnd: number | null,
  roundtrip: boolean,
): { order: number[], cost: number } | null {
  const fullMask = (1 << n) - 1
  const dp = new Float64Array((1 << n) * n).fill(INF)
  const parent = new Int32Array((1 << n) * n).fill(-1)

  const idx = (mask: number, last: number): number => mask * n + last
  dp[idx(1 << start, start)] = 0

  for (let mask = 1; mask <= fullMask; mask++) {
    if ((mask & (1 << start)) === 0) continue
    for (let last = 0; last < n; last++) {
      if ((mask & (1 << last)) === 0) continue
      const cur = dp[idx(mask, last)]!
      if (!Number.isFinite(cur)) continue
      for (let next = 0; next < n; next++) {
        if ((mask & (1 << next)) !== 0) continue
        if (fixedEnd !== null && next === fixedEnd && (mask | (1 << next)) !== fullMask)
          continue
        const step = costAt(durations, last, next)
        if (!Number.isFinite(step)) continue
        const nextMask = mask | (1 << next)
        const cand = cur + step
        const slot = idx(nextMask, next)
        if (cand < dp[slot]!) {
          dp[slot] = cand
          parent[slot] = last
        }
      }
    }
  }

  let bestCost = INF
  let bestEnd = -1
  const candidates = fixedEnd !== null ? [fixedEnd] : Array.from({ length: n }, (_, i) => i)
  for (const end of candidates) {
    if (end === start && n > 1) continue
    let total = dp[idx(fullMask, end)]!
    if (!Number.isFinite(total)) continue
    if (roundtrip) {
      const back = costAt(durations, end, start)
      if (!Number.isFinite(back)) continue
      total += back
    }
    if (total < bestCost) {
      bestCost = total
      bestEnd = end
    }
  }

  if (bestEnd === -1 || !Number.isFinite(bestCost))
    return null

  const order: number[] = []
  let mask = fullMask
  let cur = bestEnd
  while (cur !== -1) {
    order.push(cur)
    const prev = parent[idx(mask, cur)]!
    mask ^= 1 << cur
    cur = prev
  }
  order.reverse()
  return { order, cost: bestCost }
}

/** Deterministic nearest-neighbor + 2-opt + or-opt heuristic for `n > 12`. */
function solveHeuristic(
  n: number,
  durations: ReadonlyArray<ReadonlyArray<number | null>>,
  start: number,
  fixedEnd: number | null,
  roundtrip: boolean,
): { order: number[], cost: number } | null {
  const visited = new Uint8Array(n)
  const order: number[] = [start]
  visited[start] = 1
  if (fixedEnd !== null && fixedEnd !== start) visited[fixedEnd] = 1

  const middleCount = fixedEnd !== null && fixedEnd !== start ? n - 2 : n - 1
  let cur = start
  for (let step = 0; step < middleCount; step++) {
    let best = -1
    let bestCost = INF
    for (let cand = 0; cand < n; cand++) {
      if (visited[cand]) continue
      const c = costAt(durations, cur, cand)
      if (c < bestCost) {
        bestCost = c
        best = cand
      }
    }
    if (best === -1) return null
    visited[best] = 1
    order.push(best)
    cur = best
  }
  if (fixedEnd !== null && fixedEnd !== start) order.push(fixedEnd)

  let bestCost = tourCost(order, durations, roundtrip)
  if (!Number.isFinite(bestCost)) return null

  const mutableStart = 1
  const mutableEnd = fixedEnd !== null ? order.length - 1 : order.length

  let improved = true
  while (improved) {
    improved = false
    for (let i = mutableStart; i < mutableEnd - 1; i++) {
      for (let j = i + 1; j < mutableEnd; j++) {
        const candidate = [
          ...order.slice(0, i),
          ...order.slice(i, j + 1).reverse(),
          ...order.slice(j + 1),
        ]
        const c = tourCost(candidate, durations, roundtrip)
        if (c + 1e-9 < bestCost) {
          order.splice(0, order.length, ...candidate)
          bestCost = c
          improved = true
        }
      }
    }
    for (let i = mutableStart; i < mutableEnd; i++) {
      for (let j = mutableStart; j < mutableEnd; j++) {
        if (i === j) continue
        const candidate = [...order]
        const [moved] = candidate.splice(i, 1)
        candidate.splice(j, 0, moved!)
        const c = tourCost(candidate, durations, roundtrip)
        if (c + 1e-9 < bestCost) {
          order.splice(0, order.length, ...candidate)
          bestCost = c
          improved = true
        }
      }
    }
  }

  return { order, cost: bestCost }
}

/** Solve single-vehicle stop ordering over a duration matrix (#177). */
export function optimizeRoute(options: OptimizeOptions): OptimizeSolution {
  const { durations, distances } = options
  const n = durations.length
  if (n < 2)
    throw new Error('Route optimization requires at least 2 stops')

  const roundtrip = options.roundtrip ?? true
  const source = options.source ?? 'first'
  const destination = roundtrip ? 'any' : (options.destination ?? 'any')
  const fixedEnd = destination === 'last' ? n - 1 : null
  const starts = source === 'first'
    ? [0]
    : Array.from({ length: n }, (_, i) => i).filter(i => i !== fixedEnd)

  const useExact = n <= 12
  let best: { order: number[], cost: number } | null = null

  for (const s of starts) {
    const res = useExact
      ? solveHeldKarp(n, durations, s, fixedEnd, roundtrip)
      : solveHeuristic(n, durations, s, fixedEnd, roundtrip)
    if (res && (!best || res.cost < best.cost))
      best = res
  }

  if (!best)
    throw new Error('No feasible route connects all requested stops')

  const fullOrder = roundtrip ? [...best.order, best.order[0]!] : [...best.order]
  const legs: Array<{ from: number, to: number, duration: number, distance: number }> = []
  let totalDuration = 0
  let totalDistance = 0

  for (let i = 0; i < fullOrder.length - 1; i++) {
    const from = fullOrder[i]!
    const to = fullOrder[i + 1]!
    const duration = costAt(durations, from, to)
    const distance = distances ? (costAt(distances, from, to) === INF ? 0 : costAt(distances, from, to)) : 0
    legs.push({ from, to, duration, distance })
    totalDuration += duration
    totalDistance += distance
  }

  return {
    order: fullOrder,
    totalDuration,
    totalDistance,
    legs,
    solver: useExact ? 'exact' : 'heuristic',
  }
}
