import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { B2_VARIANTS, buildB2Queries, runB2Cell, sampleB2Addresses } from '../../app/Data/bench/latency'
import { B2Target, benchDocuments } from '../../app/Data/bench/latencyTarget'
import { BENCH_PORT, hasLocalTypesense } from '../../app/Data/bench/localTypesense'
import { makeSampleRelease } from '../fixtures/release'

/** B2's three index states (#6) on a throwaway Typesense of its own; skipped where there is none to start. */
describe.skipIf(!hasLocalTypesense())('Benchmark B2 target (#6)', () => {
  const before = config.searchEngine.typesense
  let dir: string
  let target: B2Target | undefined

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mapshq-b2-target-'))
    await makeSampleRelease(join(dir, 'release'), 'r')
    target = await B2Target.open({ release: join(dir, 'release') }, { dir: join(dir, 'engine'), port: BENCH_PORT + 6 })
  }, 60_000)

  afterAll(async () => {
    await target?.close()
    config.searchEngine.typesense = before
    rmSync(dir, { recursive: true, force: true })
  })

  for (const state of ['warm', 'cold', 'importing'] as const) {
    it(`answers from both tiers when ${state}`, async () => {
      const release = join(dir, 'release')
      const addresses = await sampleB2Addresses(benchDocuments({ release }), { count: 20, dir: release })
      const { queries } = buildB2Queries(addresses, B2_VARIANTS[3]!, { requests: 40 })
      await target!.enter(state, { queries: queries.slice(0, 5), rps: 20, durationSec: 0.25 })
      const result = await runB2Cell({
        config: { instanceType: 'test', rps: 20, state, durationSec: 1, variant: B2_VARIANTS[3]!, tier2Included: target!.tier2 },
        queries,
        send: target!.send,
        sampleSystem: target!.sampleSystem,
        sampleEveryMs: 200,
      })
      const imported = await target!.leave()

      expect(result.report.requests).toBe(20)
      expect(result.report.errorRate).toBe(0)
      expect(Object.keys(result.report.stages)).toContain('tier2')
      expect(result.config.tier2Included).toBe(true)
      expect(result.trace.length).toBeGreaterThan(0)
      expect(result.trace.every(s => s.engineRssMb > 1 && s.cpuPct >= 0 && s.cpuPct <= 100)).toBe(true)
      if (state === 'importing')
        expect(imported).toBeGreaterThan(0)
      else
        expect(imported).toBeNull()
    }, 60_000)
  }
})
