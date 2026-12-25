import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { B2_VARIANTS, buildB2Queries, runB2Cell, sampleB2Addresses } from '../../app/Data/bench/latency'
import { B2Target, benchDocuments, benchPrefixFile } from '../../app/Data/bench/latencyTarget'
import { BENCH_PORT, hasLocalTypesense } from '../../app/Data/bench/localTypesense'
import { streamStreetDocuments } from '../../app/Search/release'
import { buildPrefixIndex, prefixIndexFileName } from '../../app/Search/SqlitePrefixStreetIndex'
import { buildTier1File } from '../../app/Search/SqliteStreetIndex'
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

/** The same cells on the SQLite engine (#224), with the file a release ships and without one. */
describe('Benchmark B2 on SQLite (#6, #224)', () => {
  it('measures a release\'s own index on disk only in the layout built today (#224)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-b2-layout-'))
    try {
      const release = join(dir, 'release')
      await makeSampleRelease(release, 'r')
      const shipped = join(release, prefixIndexFileName('r'))
      await buildPrefixIndex(shipped, streamStreetDocuments(release), 'r')
      expect(await benchPrefixFile({ release }, join(dir, 'built'))).toBe(shipped)

      // Layout 2 is searched as fast, but corrects no typing mistakes.
      const db = new Database(shipped)
      db.exec(`UPDATE meta SET value = '2' WHERE key = 'layout'`)
      db.close()
      const built = await benchPrefixFile({ release }, join(dir, 'built'))
      expect(built.startsWith(join(dir, 'built'))).toBe(true)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  for (const [engine, shipped] of [['sqlite', true], ['sqlite', false], ['sqlite-prefix', true], ['sqlite-prefix', false]] as const) {
    it(`answers from both tiers, warm and cold, on ${engine}, from ${shipped ? 'the file the release ships' : 'a file it imports itself'}`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'mapshq-b2-sqlite-'))
      const release = join(dir, 'release')
      let target: B2Target | undefined
      try {
        await makeSampleRelease(release, 'r')
        if (shipped && engine === 'sqlite')
          await buildTier1File(release, 'r', streamStreetDocuments(release))
        if (shipped && engine === 'sqlite-prefix')
          await buildPrefixIndex(join(release, prefixIndexFileName('r')), streamStreetDocuments(release), 'r')
        target = await B2Target.open({ release }, { dir: join(dir, 'engine'), port: 0, engine })
        expect(target.documents).toBeGreaterThan(0)
        const addresses = await sampleB2Addresses(benchDocuments({ release }), { count: 20, dir: release })
        const { queries } = buildB2Queries(addresses, B2_VARIANTS[3]!, { requests: 40 })
        for (const state of ['warm', 'cold'] as const) {
          await target.enter(state, { queries: queries.slice(0, 5), rps: 20, durationSec: 0.25 })
          const { report, trace } = await runB2Cell({
            config: { instanceType: 'test', rps: 40, state, durationSec: 0.5, variant: B2_VARIANTS[3]!, tier2Included: target.tier2 },
            queries,
            send: target.send,
            sampleSystem: target.sampleSystem,
            sampleEveryMs: 100,
            inProcess: true,
          })
          expect(await target.leave()).toBeNull()
          expect(report.errorRate).toBe(0)
          expect(Object.keys(report.stages)).toEqual(expect.arrayContaining(['tier1', 'tier2', 'wait']))
          expect(trace.length).toBeGreaterThan(0)
        }
        await expect(target.enter('importing', { queries: queries.slice(0, 5), rps: 20, durationSec: 0.1 })).rejects.toThrow('imports nothing')
      }
      finally {
        await target?.close()
        rmSync(dir, { recursive: true, force: true })
      }
    }, 60_000)
  }
})
