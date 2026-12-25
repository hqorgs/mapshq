import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { B2_VARIANTS, buildB2Queries, runB2Cell, sampleB2Addresses } from '../../app/Data/bench/latency'
import { B2Target, benchDocuments } from '../../app/Data/bench/latencyTarget'
import { BENCH_PORT, hasLocalTypesense } from '../../app/Data/bench/localTypesense'
import { makeSampleRelease } from '../fixtures/release'

/** In a file of its own: the search driver keeps the first Typesense a process points it at. */
describe.skipIf(!hasLocalTypesense())('Benchmark B2 on both engines (#224)', () => {
  const before = config.searchEngine.typesense

  it('answers with the index on disk first and Typesense for the rest (#224)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-b2-both-'))
    const release = join(dir, 'release')
    await makeSampleRelease(release, 'r')
    const both = await B2Target.open({ release }, { dir: join(dir, 'both'), port: BENCH_PORT + 7, engine: 'disk-first' })
    try {
      const addresses = await sampleB2Addresses(benchDocuments({ release }), { count: 20, dir: release })
      const { queries } = buildB2Queries(addresses, B2_VARIANTS[3]!, { requests: 40 })
      for (const state of ['warm', 'cold'] as const) {
        await both.enter(state, { queries: queries.slice(0, 5), rps: 20, durationSec: 0.25 })
        const { report } = await runB2Cell({
          config: { instanceType: 'test', rps: 20, state, durationSec: 1, variant: B2_VARIANTS[3]!, tier2Included: both.tier2 },
          queries,
          send: both.send,
          sampleSystem: both.sampleSystem,
          sampleEveryMs: 200,
        })
        expect(report.requests).toBe(20)
        expect(report.errorRate).toBe(0)
      }
    }
    finally {
      await both.close()
      config.searchEngine.typesense = before
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
