import type { BenchSuiteReport } from '../../app/Data/bench/suite'
import { describe, expect, it } from 'bun:test'
import { compareSuiteReports, createBenchmarkSuite, formatSuiteMarkdown, runBenchmarkSuite } from '../../app/Data/bench/suite'

describe('MapsHQ hot-path benchmark suite', () => {
  it('registers all core subsystem suites with unique ids and positive budgets', () => {
    const cases = createBenchmarkSuite()
    expect(cases.length).toBeGreaterThanOrEqual(20)

    const ids = new Set(cases.map(c => c.id))
    expect(ids.size).toBe(cases.length)

    const suites = new Set(cases.map(c => c.suite))
    for (const required of ['normalize', 'query', 'geo', 'ranking', 'cache', 'featureId', 'streetIndex', 'tier2', 'tilequery', 'timezone', 'ip'])
      expect(suites.has(required)).toBe(true)

    for (const c of cases) {
      expect(c.batchSize).toBeGreaterThan(0)
      expect(c.budgetMeanUs).toBeGreaterThan(0)
    }
  })

  it('meets every hot-path p50 latency budget', async () => {
    // Allow extra headroom on shared 2-vCPU CI runners while still catching regressions.
    const budgetScale = Bun.env.CI ? 3 : 1.5
    const report = await runBenchmarkSuite({
      samples: 15,
      warmup: 3,
      budgetScale,
    })

    expect(report.results.length).toBeGreaterThanOrEqual(20)
    expect(report.failures).toEqual([])
    expect(report.passedBudgets).toBe(true)

    for (const r of report.results) {
      expect(r.opsPerSec).toBeGreaterThan(0)
      expect(r.p50Us).toBeGreaterThan(0)
      expect(r.p95Us).toBeGreaterThanOrEqual(r.p50Us)
    }
  })

  it('supports filtering by suite and substring', async () => {
    const bySuite = await runBenchmarkSuite({ suite: 'normalize', samples: 7, warmup: 2 })
    expect(bySuite.results.length).toBe(3)
    expect(bySuite.results.every(r => r.suite === 'normalize')).toBe(true)

    const byFilter = await runBenchmarkSuite({ filter: 'editDistance', samples: 7, warmup: 2 })
    expect(byFilter.results.length).toBe(1)
    expect(byFilter.results[0]!.id).toBe('streetIndex/editDistance-max1')
  })

  it('detects regressions and formats markdown comparison reports', () => {
    const makeReport = (aP50: number, bP50: number): BenchSuiteReport => ({
      generatedAt: '2026-12-10T00:00:00.000Z',
      runtime: 'bun 1.4.4',
      platform: 'darwin',
      arch: 'arm64',
      cpuCount: 8,
      results: [
        { id: 'a/fast', suite: 'a', name: 'Fast op', samples: 10, batchSize: 10, opsPerSec: Math.round(1e6 / aP50), meanUs: aP50, p50Us: aP50, p95Us: aP50 * 1.1, p99Us: aP50 * 1.2, minUs: aP50 * 0.9, maxUs: aP50 * 1.3, budgetMeanUs: 100, passedBudget: true },
        { id: 'b/slow', suite: 'b', name: 'Slow op', samples: 10, batchSize: 10, opsPerSec: Math.round(1e6 / bP50), meanUs: bP50, p50Us: bP50, p95Us: bP50 * 1.1, p99Us: bP50 * 1.2, minUs: bP50 * 0.9, maxUs: bP50 * 1.3, budgetMeanUs: 100, passedBudget: true },
      ],
      failures: [],
      passedBudgets: true,
    })

    const baseline = makeReport(10, 20)
    const regressed = makeReport(5, 30) // a improved 50% (2x), b regressed +50%
    const cmp = compareSuiteReports(baseline, regressed, 20)

    expect(cmp.passed).toBe(false)
    expect(cmp.regressions.map(r => r.id)).toEqual(['b/slow'])
    expect(cmp.improvements.map(r => r.id)).toEqual(['a/fast'])

    const md = formatSuiteMarkdown(regressed, cmp)
    expect(md).toContain('# MapsHQ Benchmark Suite')
    expect(md).toContain('`a/fast`')
    expect(md).toContain('2x')
    expect(md).toContain('1 REGRESSION(S)')
  })
})
