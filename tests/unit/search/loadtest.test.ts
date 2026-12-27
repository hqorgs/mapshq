import { describe, expect, it } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadAddresses } from '../../../app/Commands/MapsLoadtest'
import { latencyBudgetExceeded } from '../../../app/Notifications/LatencyBudgetExceeded'
import { GOLDEN_DIR, readGoldenFile } from '../../../app/Search/goldenSearch'
import { askAgain, budgetFailures, errorsAllowed, failureReason, parseCacheOutcome, parseServerTiming, prefixStreams, runLoad, slowest, summarize, typistsAt, withContexts, withNumberedStreets } from '../../../app/Search/loadtest'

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

  it('types addresses of every country in a short run, others for another seed (#343)', async () => {
    const order = async (seed?: number) => (await loadAddresses(seed === undefined ? {} : { seed })).map(a => a.q)
    const [first, again, other] = [await order(), await order(1), await order(2)]
    expect(again).toEqual(first)
    expect(other.slice(0, 250).filter(q => first.slice(0, 250).includes(q)).length).toBeLessThan(25)
    const golden = readdirSync(GOLDEN_DIR).filter(f => /^[a-z]{2}\.jsonl$/.test(f)).flatMap(f => readGoldenFile(join(GOLDEN_DIR, f)).filter(r => r.class === 'clean'))
    const countryOf = new Map(golden.map(r => [r.q, r.country]))
    expect(new Set(first.slice(0, 250).map(q => countryOf.get(q)).filter(Boolean)).size).toBeGreaterThan(20)
  })

  it('lets as many people type side by side as the rate takes (#343)', () => {
    expect([typistsAt(1), typistsAt(20), typistsAt(50)]).toEqual([1, 4, 10])
    const addresses = ['rue a', 'via bb', 'calle'].map(q => ({ q }))
    const alone = prefixStreams(addresses, { typoRate: 0 }).map(a => a.q)
    const together = prefixStreams(addresses, { typoRate: 0, typists: 2 }).map(a => a.q)
    expect(together).toEqual(['rue', 'via', 'rue a', 'via b', 'cal', 'via bb', 'call', 'calle'])
    expect(together.toSorted()).toEqual(alone.toSorted())
  })

  it('names the slowest searches, each text once, as they can be asked for again (#343)', () => {
    const near = { lat: 48.86, lng: 2.35 }
    const timed = [
      { query: { q: 'rue' }, ms: 900 },
      { query: { q: 'rue de', countries: ['FR'], proximity: near }, ms: 1200 },
      { query: { q: 'rue', proximity: near }, ms: 1000 },
      { query: { q: 'main st', countries: ['US'] }, ms: 40 },
    ]
    expect(slowest(timed, 3).map(({ query, ms }) => [askAgain(query), ms])).toEqual([['fr@48.86,2.35:rue de', 1200], ['@48.86,2.35:rue', 1000], ['us:main st', 40]])
    expect(slowest(timed, 1)).toHaveLength(1)
    expect(askAgain({ q: 'via', countries: ['IT', 'CH'] })).toBe(':via')
  })

  it('types numbered streets, whose one-letter prefix is the costliest search (#230)', async () => {
    const rows = withNumberedStreets(Array.from({ length: 1000 }, (_, i) => ({ q: `row ${i}`, country: 'FR' })))
    const streets = rows.filter(r => r.country === 'US').map(r => r.q)
    expect(streets.length).toBe(100)
    expect(rows[1]!.q).toBe('100 1st st')
    expect(streets.every(q => /^\d+ \d*(1st|2nd|3rd|[04-9]th|1[123]th) (st|ave)$/.test(q))).toBe(true)
    expect(new Set(streets.map(q => q.split(' ')[1])).size).toBe(99)
    expect(prefixStreams([{ q: streets[0]! }], { typoRate: 0 }).map(q => q.q)).toContain('100 1st s')

    const typed = async (country?: string) => (await loadAddresses(country ? { country } : {})).filter(a => /^\d+ \d+(st|nd|rd|th) /.test(a.q)).length
    expect(await typed()).toBeGreaterThan(20)
    expect(await typed('fr')).toBe(0)
  })

  it('spreads the corpus over no context, a country filter, a proximity and both, as typing in a real form does', () => {
    const bboxes = { US: [-125.0, 24.4, -66.9, 49.4] as [number, number, number, number] }
    const rows = Array.from({ length: 40 }, (_, i) => ({ q: `${i} exeter street boston`, country: 'US' }))
    const out = withContexts(rows, bboxes)
    expect(out.map(q => q.q)).toEqual(rows.map(r => r.q))
    const kinds = out.map(q => `${q.countries ? 'c' : '-'}${q.proximity ? 'p' : '-'}`)
    for (const kind of ['--', 'c-', '-p', 'cp'])
      expect(kinds.filter(k => k === kind)).toHaveLength(10)
    for (const q of out.filter(q => q.countries))
      expect(q.countries).toEqual(['US'])
    for (const { proximity } of out.filter(q => q.proximity)) {
      expect(proximity!.lng).toBeGreaterThan(-125)
      expect(proximity!.lng).toBeLessThan(-66.9)
      expect(proximity!.lat).toBeGreaterThan(24.4)
      expect(proximity!.lat).toBeLessThan(49.4)
    }
    // Not one point for the whole run: real visitors are spread out.
    expect(new Set(out.filter(q => q.proximity).map(q => `${q.proximity!.lat},${q.proximity!.lng}`)).size).toBeGreaterThan(5)
    expect(withContexts(rows, bboxes)).toEqual(out)

    // A row that names its own context keeps it; a country with no bbox gets no proximity.
    expect(withContexts([{ q: 'pirniefield place edinburgh', country: 'GB', countries: ['GB'] }], bboxes)).toEqual([{ q: 'pirniefield place edinburgh', countries: ['GB'] }])
    expect(withContexts(Array.from({ length: 4 }, (_, i) => ({ q: `${i} rue jadin`, country: 'FR' })), bboxes).some(q => q.proximity)).toBe(false)
  })

  it('reads stage durations from Server-Timing', () => {
    expect(parseServerTiming('parse;dur=3.1, tier1;dur=7.1, total;desc="x";dur=12')).toEqual({ parse: 3.1, tier1: 7.1, total: 12 })
    expect(parseServerTiming(null)).toEqual({})
  })

  it('says of a failed answer whether the API sent it (#393)', () => {
    expect(failureReason('{"code":"unavailable","detail":"Search is starting."}')).toBe('unavailable: Search is starting.')
    expect(failureReason('{"code":"internal_error"}')).toBe('internal_error')
    expect(failureReason('<h1>502 Bad Gateway</h1>')).toBe('not from the API')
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
    expect(r.refusedRate).toBe(0)
    expect(r.rps.achieved).toBe(50)
    expect(r.stages.tier1!.p95).toBeCloseTo(9.4)
    // The API's own time is under budget; only the failed request misses it.
    expect(budgetFailures(r, { p50: 20, p95: 60 })).toEqual(['error rate 1.00% > 0.10%'])
  })

  it('judges the round trip when the API sends no Server-Timing', () => {
    const samples = Array.from({ length: 100 }, (_, i) => ({ ms: i + 1, status: 200, stages: {} }))
    const r = summarize(samples, 50, 2000)
    expect(r.server).toBeNull()
    expect(budgetFailures(r, { p50: 20, p95: 60 })).toEqual(['p50 50.0 ms >= 20 ms', 'p95 95.0 ms >= 60 ms'])
  })

  it('judges the time in the API, not the network to it, when Server-Timing is there (#61)', () => {
    // A run from CI: 80 ms of network on top of 5-15 ms in the API.
    const samples = Array.from({ length: 100 }, (_, i) => ({ ms: 80 + 5 + i / 10, status: 200, stages: { parse: 1, tier1: 4 + i / 10 } }))
    const r = summarize(samples, 50, 2000)
    expect(r.latency.p50).toBeGreaterThan(80)
    expect(r.server!.p50).toBeCloseTo(10, 0)
    expect(budgetFailures(r, { p50: 20, p95: 60 })).toEqual([])
    const slow = summarize(samples.map(s => ({ ...s, stages: { tier1: 70 } })), 50, 2000)
    expect(budgetFailures(slow, { p50: 20, p95: 60 })).toEqual(['server p50 70.0 ms >= 20 ms', 'server p95 70.0 ms >= 60 ms'])
  })

  it('fails a run the rate limiter refused, whose times are the limiter\'s (#61)', () => {
    // Refusals answer at once and never reach search: they would flatter the percentiles.
    const samples = Array.from({ length: 100 }, (_, i) => ({ ms: 5, status: i < 80 ? 429 : 200, stages: i < 80 ? {} : { tier1: 5 } }))
    const r = summarize(samples, 50, 2000)
    expect(r.refusedRate).toBe(0.8)
    expect(r.errorRate).toBe(0)
    expect(r.server!.p50).toBe(5)
    const failures = budgetFailures(r, { p50: 20, p95: 60 })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('80.00% refused by the rate limiter')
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

  it('stops once it has failed too often to pass, so visitors get the engine back (#262)', async () => {
    let clock = 0
    let sent = 0
    const run = (stopAfterErrors: number | undefined, failFrom: number) => {
      clock = 0
      sent = 0
      return runLoad({
        queries: [{ q: 'a' }],
        rps: 50,
        durationSec: 120,
        ...(stopAfterErrors === undefined ? {} : { stopAfterErrors }),
        now: () => clock,
        sleep: async (ms) => { clock += ms },
        send: async () => {
          sent++
          if (sent > failFrom && sent % 2) throw new Error('reset')
          return { status: sent > failFrom ? 503 : 200, serverTiming: 'tier1;dur=5' }
        },
      })
    }
    // 0.1% of 6,000: six may fail, the seventh settles it.
    expect(errorsAllowed(50, 120)).toBe(6)
    const stopped = await run(errorsAllowed(50, 120) + 1, 1000)
    expect(sent).toBeGreaterThanOrEqual(1007)
    expect(sent).toBeLessThan(1015)
    expect(stopped).toMatchObject({ requests: sent, stoppedOf: 6000 })
    // A verdict without a reason sent people looking in the wrong place (#393): what failed, and when.
    expect(stopped.failed!.map(f => f.what)).toEqual(expect.arrayContaining(['503', 'no answer (Error)']))
    expect(stopped.failed!.reduce((n, f) => n + f.count, 0)).toBeGreaterThanOrEqual(7)
    expect(Math.min(...stopped.failed!.map(f => f.fromMs))).toBeGreaterThanOrEqual(1000 * 20)
    const failures = budgetFailures(stopped, { p50: 20, p95: 60 })
    expect(failures).toHaveLength(2)
    expect(failures[1]).toStartWith(`stopped after ${sent} of 6000 requests`)

    // Six failures, the last six: it runs to the end and passes.
    const passed = await run(errorsAllowed(50, 120) + 1, 5994)
    expect(sent).toBe(6000)
    expect(passed.stoppedOf).toBeUndefined()
    expect(budgetFailures(passed, { p50: 20, p95: 60 })).toEqual([])
    // Without the option it sends them all.
    await run(undefined, 0)
    expect(sent).toBe(6000)
  })

  it('formats a LatencyBudgetExceeded notification with violations and stage timings', () => {
    const samples = Array.from({ length: 100 }, (_, i) => ({ ms: i + 1, status: 200, stages: { tier1: 42, tier2: 4 } }))
    const report = summarize(samples, 50, 2000)
    const failures = budgetFailures(report, { p50: 20, p95: 60 })
    const payload = latencyBudgetExceeded({ baseUrl: 'https://api.mapshq.org', profile: '50', budget: { p50: 20, p95: 60 }, report, failures })
    expect(payload.subject).toContain('MapsHQ latency budget exceeded')
    expect(payload.body).toContain('server p50 46.0 ms >= 20 ms')
    expect(payload.body).toContain('tier1: p50 42.0 ms')
  })
})
