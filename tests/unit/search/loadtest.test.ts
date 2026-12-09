import { describe, expect, it } from 'bun:test'
import { latencyBudgetExceeded } from '../../../app/Notifications/LatencyBudgetExceeded'
import { budgetFailures, parseCacheOutcome, parseServerTiming, prefixStreams, runLoad, summarize } from '../../../app/Search/loadtest'

describe('load test (#61)', () => {
  it('sends every prefix from three characters, skipping ones ending in a space, with a share of typos', () => {
    const plain = prefixStreams([{ q: 'rue jadin' }], { typoRate: 0 })
    expect(plain.map(q => q.q)).toEqual(['rue', 'rue j', 'rue ja', 'rue jad', 'rue jadi', 'rue jadin'])
    const many = prefixStreams(Array.from({ length: 20 }, (_, i) => ({ q: `${i} rue de miromesnil paris` })), { typoRate: 0.1 })
    const all = prefixStreams(Array.from({ length: 20 }, (_, i) => ({ q: `${i} rue de miromesnil paris` })), { typoRate: 0 })
    const changed = many.filter((q, i) => q.q !== all[i]!.q).length / many.length
    expect(changed).toBeGreaterThan(0.05)
    expect(changed).toBeLessThan(0.15)
    expect(prefixStreams([{ q: 'rue jadin' }], { typoRate: 0.5, seed: 3 })).toEqual(prefixStreams([{ q: 'rue jadin' }], { typoRate: 0.5, seed: 3 }))
  })

  it('reads stage durations from Server-Timing', () => {
    expect(parseServerTiming('parse;dur=3.1, tier1;dur=7.1, total;desc="x";dur=12')).toEqual({ parse: 3.1, tier1: 7.1, total: 12 })
    expect(parseServerTiming(null)).toEqual({})
  })

  it('reads the result cache outcome from Server-Timing (#60)', () => {
    expect(parseCacheOutcome('cache;desc=hit;dur=0.1')).toBe('hit')
    expect(parseCacheOutcome('parse;dur=1.0, tier1;dur=4.0, cache;desc="miss";dur=0.0')).toBe('miss')
    expect(parseCacheOutcome('parse;dur=1.0')).toBeUndefined()
    expect(parseCacheOutcome(null)).toBeUndefined()
  })

  it('reports percentiles, the error rate and per-stage times, and judges the budget', () => {
    const samples = Array.from({ length: 100 }, (_, i) => ({ ms: i + 1, status: i === 99 ? 503 : 200, stages: { tier1: i / 10 } }))
    const r = summarize(samples, 50, 2000)
    expect(r.latency).toEqual({ p50: 50, p95: 95, p99: 99 })
    expect(r.errorRate).toBe(0.01)
    expect(r.rps.achieved).toBe(50)
    expect(r.stages.tier1!.p95).toBeCloseTo(9.4)
    expect(budgetFailures(r, { p50: 20, p95: 60 })).toEqual(['p50 50.0 ms >= 20 ms', 'p95 95.0 ms >= 60 ms', 'error rate 1.00% > 0.10%'])
  })

  it('starts requests on schedule however slow the answers are, cycling through the queries', async () => {
    let clock = 0
    const sent: Array<{ q: string, at: number }> = []
    const report = await runLoad({
      queries: [{ q: 'a' }, { q: 'b' }],
      rps: 10,
      durationSec: 1,
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      send: async (query) => {
        sent.push({ q: query.q, at: clock })
        // The first time each query is seen it is computed; after that the result cache answers.
        return { status: 200, serverTiming: sent.filter(s => s.q === query.q).length === 1 ? 'tier1;dur=1, cache;desc=miss;dur=0.0' : 'cache;desc=hit;dur=0.1' }
      },
    })
    expect(sent.map(s => s.at)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900])
    expect(sent.slice(0, 3).map(s => s.q)).toEqual(['a', 'b', 'a'])
    expect(report.requests).toBe(10)
    expect(report.stages.tier1!.p50).toBe(1)
    expect(report.cache).toEqual({ hits: 8, misses: 2, hitRate: 0.8 })
  })

  it('formats a LatencyBudgetExceeded notification with violations and stage timings', () => {
    const samples = Array.from({ length: 100 }, (_, i) => ({ ms: i + 1, status: 200, stages: { tier1: 12, tier2: 4 } }))
    const report = summarize(samples, 50, 2000)
    const failures = budgetFailures(report, { p50: 20, p95: 60 })
    const payload = latencyBudgetExceeded({ baseUrl: 'https://api.mapshq.org', profile: '50', budget: { p50: 20, p95: 60 }, report, failures })
    expect(payload.subject).toContain('MapsHQ latency budget exceeded')
    expect(payload.body).toContain('p50 50.0 ms >= 20 ms')
    expect(payload.body).toContain('tier1: p50 12.0 ms')
  })
})
