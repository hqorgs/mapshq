/**
 * Event-loop lag monitor (#49): how late a short interval timer fires.
 *
 * A timer set for every `intervalMs` that fires `intervalMs + d` after the
 * previous one means the loop was blocked for about `d`: every request in
 * flight waited that long. Used by the address-store tests, the B5 benchmark
 * and the load harness (#61), and read by `AddressStore.stats()` so the
 * metrics endpoint can export it.
 */

export interface LagSnapshot {
  /** Longest stall seen, in milliseconds. */
  maxMs: number
  /** 99th percentile stall over the retained samples. */
  p99Ms: number
  /** Timer firings observed. */
  samples: number
}

export interface LagMonitor {
  snapshot: () => LagSnapshot
  /** Stop the timer and return the final snapshot. */
  stop: () => LagSnapshot
}

/** Start a monitor. `capacity` bounds the samples kept for the percentile. */
export function lagMonitor(intervalMs = 1, capacity = 100_000): LagMonitor {
  const stalls = new Float64Array(capacity)
  let count = 0
  let max = 0
  let last = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    const stall = Math.max(0, now - last - intervalMs)
    last = now
    stalls[count % capacity] = stall
    count++
    if (stall > max) max = stall
  }, intervalMs)
  // A monitor must never keep a process alive on its own.
  ;(timer as { unref?: () => void }).unref?.()

  const snapshot = (): LagSnapshot => {
    const n = Math.min(count, capacity)
    if (!n) return { maxMs: 0, p99Ms: 0, samples: 0 }
    const sorted = stalls.slice(0, n).sort()
    return { maxMs: max, p99Ms: sorted[Math.min(n - 1, Math.ceil(n * 0.99) - 1)]!, samples: count }
  }
  return {
    snapshot,
    stop: () => {
      clearInterval(timer)
      return snapshot()
    },
  }
}
