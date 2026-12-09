import { describe, expect, it } from 'bun:test'
import { buildB2Queries, evaluateB2Cell, formatB2Markdown, runB2Cell } from '../../app/Data/bench/latency'

describe('Benchmark B2 latency harness (#6)', () => {
  it('expands sampled addresses into 3+ char prefixes and toggles proximity/countries cleanly', () => {
    const base = [{ q: '10 rue de la paix paris', country: 'FR' }]
    const plain = buildB2Queries(base, { withProximity: false, withCountries: false })
    expect(plain.length).toBeGreaterThan(10)
    expect(plain.every(q => q.q.length >= 3)).toBe(true)
    expect(plain.every(q => q.proximity === undefined && q.countries === undefined)).toBe(true)

    const enriched = buildB2Queries(base, { withProximity: true, withCountries: true }, { defaultCountries: ['FR'] })
    expect(enriched.every(q => q.proximity !== undefined && q.countries?.includes('FR'))).toBe(true)
  })

  it('runs a B2 matrix cell, evaluates p50/p95 budgets, and renders Markdown', async () => {
    const queries = buildB2Queries([{ q: '120 west concord st boston' }], { withProximity: false, withCountries: false })
    const result = await runB2Cell({
      config: {
        instanceType: 'm7g.xlarge',
        rps: 20,
        state: 'warm',
        durationSec: 0.25,
        variant: { withProximity: false, withCountries: false },
        tier2Included: true,
      },
      queries,
      send: async () => ({ status: 200, serverTiming: 't1;dur=2.0, t2;dur=0.5' }),
    })

    expect(result.report.requests).toBeGreaterThan(0)
    expect(result.passedTarget).toBe(true)
    expect(result.failures).toEqual([])

    const md = formatB2Markdown([result])
    expect(md).toContain('| m7g.xlarge | 20 | warm | no | no | yes |')
    expect(md).toContain('| PASS |')
  })

  it('flags p50, p95, and error-rate violations', () => {
    const verdict = evaluateB2Cell({
      requests: 100,
      errors: 5,
      errorRate: 0.05,
      rps: { target: 50, achieved: 49 },
      latency: { p50: 25, p95: 75, p99: 110, max: 140 },
      stages: {},
      cache: { hits: 0, misses: 0, hitRate: 0 },
    })
    expect(verdict.passed).toBe(false)
    expect(verdict.failures).toHaveLength(3)
  })
})
