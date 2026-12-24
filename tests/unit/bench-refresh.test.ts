import { describe, expect, it } from 'bun:test'
import { formatB4Markdown, judgeB4, runRefreshCycles } from '../../app/Data/bench/refresh'

describe('Benchmark B4 refresh cycles harness (#7)', () => {
  it('executes sharded swap-and-drop cycles and passes when memory returns to baseline', async () => {
    let mem = 4_000_000_000
    const dropped: string[] = []
    const swapped: Array<[string, string]> = []

    const samples = await runRefreshCycles({
      mode: 'sharded',
      shards: 4,
      cycles: 3,
      driver: {
        readMemoryBytes: async () => mem,
        createAndImport: async () => { mem += 1_000_000_000 },
        swapAlias: async (alias, col) => { swapped.push([alias, col]) },
        dropCollection: async (col) => {
          dropped.push(col)
          mem -= 980_000_000
        },
      },
    })

    expect(samples).toHaveLength(3)
    expect(dropped).toHaveLength(12) // 4 shards * 3 cycles
    expect(swapped.length).toBeGreaterThanOrEqual(16)

    const verdict = judgeB4(samples)
    expect(verdict.passed).toBe(true)
    expect(verdict.maxSettledRatio).toBeLessThanOrEqual(1.15)

    const md = formatB4Markdown(samples, verdict, [{ kind: 'clean', documents: 2000, durationMs: 12_000, readyAfterMinutes: 0.2 }])
    expect(md).toContain('Verdict: **PASS**')
    expect(md).toContain('| clean | 2,000 | 12000 | 0.20 |')
  })

  it('fails the verdict when dropped collections leak memory or exceed the 13 GB peak ceiling', async () => {
    let mem = 11_000_000_000
    const samples = await runRefreshCycles({
      mode: 'whole',
      shards: 1,
      cycles: 2,
      driver: {
        readMemoryBytes: async () => mem,
        createAndImport: async () => { mem += 3_000_000_000 },
        swapAlias: async () => {},
        dropCollection: async () => { mem -= 500_000_000 }, // severe leak
      },
    })

    const verdict = judgeB4(samples)
    expect(verdict.passed).toBe(false)
    expect(verdict.reasons).toHaveLength(2)
    expect(verdict.reasons[0]).toContain('ceiling')
    expect(verdict.reasons[1]).toContain('settled RSS ratio')
  })

  it('reports each cycle as it ends and survives a reading the busy engine did not answer', async () => {
    let reads = 0
    const seen: number[] = []
    const samples = await runRefreshCycles({
      mode: 'whole',
      shards: 1,
      cycles: 2,
      onCycle: sofar => seen.push(sofar.length),
      driver: {
        // The second reading of each import is the sampler's: it times out.
        readMemoryBytes: async () => {
          if (++reads === 3) throw new Error('The operation timed out')
          return 2_000_000_000
        },
        createAndImport: () => Bun.sleep(300),
        swapAlias: async () => {},
        dropCollection: async () => {},
      },
    })
    expect(seen).toEqual([1, 2])
    expect(reads).toBeGreaterThan(3)
    expect(samples.map(s => s.peakBytes)).toEqual([2_000_000_000, 2_000_000_000])
  })

  it('catches a peak that is over by the time an import finishes', async () => {
    let mem = 1_000_000_000
    const [sample] = await runRefreshCycles({
      mode: 'whole',
      shards: 1,
      cycles: 1,
      driver: {
        readMemoryBytes: async () => mem,
        createAndImport: async () => {
          mem = 9_000_000_000
          await Bun.sleep(600)
          mem = 1_100_000_000
        },
        swapAlias: async () => {},
        dropCollection: async () => {},
      },
    })
    expect(sample!.peakBytes).toBe(9_000_000_000)
    expect(sample!.settledBytes).toBe(1_100_000_000)
  })
})
