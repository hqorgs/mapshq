import type { B2Address, B2CellConfig } from '../../app/Data/bench/latency'
import type { LoadSample } from '../../app/Search/loadtest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { buildB2Queries, costByShape, evaluateB2Cell, formatB2Markdown, queryShape, runB2Cell, sampleB2Addresses } from '../../app/Data/bench/latency'
import { syntheticStreets } from '../../app/Data/bench/syntheticStreets'
import { runLoad, summarize } from '../../app/Search/loadtest'
import { streamStreetDocuments } from '../../app/Search/release'
import { makeSampleRelease } from '../fixtures/release'

const text = { withProximity: false, withCountries: false }
const both = { withProximity: true, withCountries: true }
const paris: B2Address = { q: '10 Rue de la Paix, 75002 Paris', country: 'FR', proximity: { lat: 48.9, lng: 2.3 } }
const boston: B2Address = { q: '120 W Concord St, Boston, MA 02118', country: 'US', proximity: { lat: 42.3, lng: -71.1 } }
const cell = (over: Partial<B2CellConfig> = {}): B2CellConfig => ({ instanceType: 'm7g.xlarge', rps: 40, state: 'warm', durationSec: 0.25, variant: text, tier2Included: true, ...over })
const answered = (ms: number, count: number): LoadSample[] => Array.from({ length: count }, () => ({ ms: ms + 30, status: 200, stages: { tier1: ms } }))

describe('Benchmark B2 addresses (#6)', () => {
  it('writes each address the way its country does, with a real house number from Tier 2', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-b2-sample-'))
    try {
      const release = join(dir, 'r')
      await makeSampleRelease(release, 'r')
      const addresses = await sampleB2Addresses(streamStreetDocuments(release), { count: 50, dir: release })
      expect(addresses.length).toBeGreaterThan(0)
      // Germany: street, then number, then a five-digit postcode before the city.
      const numbered = addresses.filter(a => /^\D+ \d+\S*, \d{5} \D+$/.test(a.q))
      expect(numbered.length).toBeGreaterThan(0)
      expect(addresses.every(a => a.country === 'DE')).toBe(true)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('samples the same addresses every time, over the whole index, and others for another seed', async () => {
    const sample = (seed: number): Promise<B2Address[]> => sampleB2Addresses(syntheticStreets(5000), { count: 200, seed })
    const first = await sample(1)
    expect(first).toHaveLength(200)
    expect(await sample(1)).toEqual(first)
    expect(await sample(2)).not.toEqual(first)
    expect(new Set(first.map(a => a.country)).size).toBeGreaterThan(4)
  })
})

describe('Benchmark B2 typing (#6)', () => {
  it('replays every prefix from three characters, with the address\'s own context only when asked', () => {
    const plain = buildB2Queries([paris], text, { typoRate: 0 })
    expect(plain.addresses).toBe(1)
    expect(plain.queries[0]).toEqual({ q: '10 R' })
    expect(plain.queries.at(-1)).toEqual({ q: paris.q })

    const enriched = buildB2Queries([paris, boston], both).queries
    expect(enriched[0]).toMatchObject({ countries: ['FR'], proximity: paris.proximity })
    expect(enriched.at(-1)).toMatchObject({ countries: ['US'], proximity: boston.proximity })
  })

  it('mistypes 5 to 10 percent of the queries', () => {
    const addresses = Array.from({ length: 40 }, (_, i) => ({ ...boston, q: `${i + 1} ${boston.q}` }))
    const typed = buildB2Queries(addresses, text).queries
    const clean = buildB2Queries(addresses, text, { typoRate: 0 }).queries
    const share = typed.filter((q, i) => q.q !== clean[i]!.q).length / typed.length
    expect(share).toBeGreaterThanOrEqual(0.05)
    expect(share).toBeLessThanOrEqual(0.1)
  })

  it('takes only as many addresses as the cell needs, from where the last one ended', () => {
    const first = buildB2Queries([paris, boston], text, { requests: 10, typoRate: 0 })
    expect(first.addresses).toBe(1)
    const second = buildB2Queries([paris, boston], text, { requests: 10, from: first.addresses, typoRate: 0 })
    expect(second.queries.at(-1)!.q).toBe(boston.q)
  })
})

describe('Benchmark B2 cells (#6)', () => {
  it('judges the time spent in search, not the way to it', () => {
    const report = summarize(answered(15, 100), 50, 2000)
    expect(report.latency.p50).toBe(45)
    expect(evaluateB2Cell(report)).toEqual({ passed: true, failures: [] })
  })

  it('names every part of the budget a cell misses, refusals included', () => {
    const slow = evaluateB2Cell(summarize([...answered(25, 90), ...answered(75, 10), { ms: 1, status: 503, stages: {} }], 50, 2000))
    expect(slow.passed).toBe(false)
    expect(slow.failures).toHaveLength(3)
    const refused = evaluateB2Cell(summarize([...answered(5, 50), ...Array.from({ length: 50 }, () => ({ ms: 1, status: 429, stages: {} }))], 50, 2000))
    expect(refused.failures.join()).toContain('refused by the rate limiter')
  })

  it('reads the machine while the cell runs, and carries on when a reading fails', async () => {
    let readings = 0
    const result = await runB2Cell({
      config: cell(),
      queries: buildB2Queries([boston], text).queries,
      send: async () => ({ status: 200, serverTiming: 'tier1;dur=2.0, tier2;dur=0.5' }),
      sampleEveryMs: 20,
      sampleSystem: async () => {
        if (++readings === 2)
          throw new Error('metrics did not answer')
        return { engineRssMb: 100 * readings, pipelineRssMb: 50, cpuPct: 40 }
      },
    })
    expect(result.passedTarget).toBe(true)
    expect(result.report.server!.p50).toBe(2.5)
    expect(result.trace.length).toBeGreaterThan(2)
    expect(result.trace.map(s => s.engineRssMb)).not.toContain(200)
  })

  it('says which typing took the time, and counts what got no answer', async () => {
    expect(['w', '120', 'ave k', '31 west k', '10 Rue de la Paix, 750', 'main st'].map(queryShape)).toEqual([
      'one word, ending in one letter', 'one word, ending in a number', 'two words, ending in one letter',
      'three words or more, ending in one letter', 'three words or more, ending in a number', 'two words, ending in 2 letters',
    ])
    const result = await runB2Cell({
      config: cell({ rps: 40, durationSec: 0.1 }),
      queries: [{ q: 'ave k' }, { q: 'boston' }],
      send: async ({ q }) => {
        if (q === 'boston') throw new Error('timed out')
        return { status: 200, serverTiming: 'tier1;dur=30, tier2;dur=10' }
      },
    })
    expect(result.shapes).toEqual([
      { shape: 'two words, ending in one letter', answered: 2, failed: 0, p50Ms: 40, p95Ms: 40, share: 1, slowest: { q: 'ave k', ms: 40 } },
      { shape: 'one word, ending in four letters or more', answered: 0, failed: 2, p50Ms: 0, p95Ms: 0, share: 0, slowest: { q: '', ms: 0 } },
    ])
  })

  it('counts the wait for a search that holds the process, which a server would queue', async () => {
    const run = (inProcess: boolean) => runLoad({
      queries: [{ q: 'boston' }],
      rps: 100,
      durationSec: 0.1,
      inProcess,
      send: async () => {
        Bun.sleepSync(30)
        return { status: 200, serverTiming: 'tier1;dur=30' }
      },
    })
    expect((await run(false)).server!.p95).toBe(30)
    // Ten requests 10 ms apart, 30 ms of work each: the last starts about 180 ms late.
    expect((await run(true)).server!.p95).toBeGreaterThan(180)
  })

  it('reports each cell with its histogram and its CPU and memory over time', () => {
    const report = summarize([...answered(4, 60), ...answered(15, 35), ...answered(70, 5)], 50, 2000)
    const trace = [10, 20, 90].map((cpuPct, i) => ({ atSec: i, engineRssMb: 1000 + i, pipelineRssMb: 80, cpuPct }))
    const md = formatB2Markdown([
      { config: cell({ rps: 50, state: 'importing', variant: both }), report, trace, importedDocuments: 12_000, passedTarget: true, failures: [], shapes: costByShape([{ q: '31 west k', ms: 900 }, { q: '31 west k', ms: null }, { q: 'boston', ms: 100 }]) },
      { config: cell({ tier2Included: null }), report, trace: [], importedDocuments: null, passedTarget: false, failures: ['server p95 70.0 ms >= 60 ms'], shapes: [] },
    ], ['Index: 5 documents'])
    expect(md).toContain('- Index: 5 documents')
    expect(md).toContain('| m7g.xlarge | 50 | importing | yes | yes | yes | 4.0 | 15.0 | 70.0 | 0.00% | 90 | 1002 | PASS |')
    expect(md).toContain('| m7g.xlarge | 40 | warm | no | no | unknown | 4.0 | 15.0 | 70.0 | 0.00% | n/a | n/a | FAIL |')
    expect(md).toContain('12,000 documents were imported beside the searches.')
    expect(md).toContain('| 0 to 5 ms | 60 |')
    expect(md).toContain('| three words or more, ending in one letter | 1 | 1 | 900.0 | 900.0 | 90% | `31 west k`, 900 ms |')
    expect(md).toContain('| one word, ending in four letters or more | 1 | 0 | 100.0 | 100.0 | 10% | `boston`, 100 ms |')
    expect(md).toContain('| 10 to 20 ms | 35 |')
    expect(md).toContain('| 60 to 100 ms | 5 |')
    expect(md).toContain('CPU, 0 to 100%         ▁▂█')
    expect(md).toContain('Over budget: server p95 70.0 ms >= 60 ms')
  })
})
