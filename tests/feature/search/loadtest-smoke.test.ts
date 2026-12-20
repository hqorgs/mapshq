import type { LoadQuery } from '../../../app/Search/loadtest'
import { beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { INTERNAL_SCOPE } from '../../../app/Billing/meter'
import { LATENCY_BUDGET } from '../../../app/Commands/MapsLoadtest'
import { streetIndex } from '../../../app/Search/engine'
import { budgetFailures, prefixStreams, runLoad, withContexts } from '../../../app/Search/loadtest'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { forgetResults } from '../../../app/Search/ResultCache'
import { REGION_EXTRACT_BBOXES } from '../../../app/Tiles/extracts'
import { featureProject } from '../../fixtures/keys'
import { SAMPLE_STREETS, sampleDocuments } from '../../fixtures/sample'

/**
 * The load-test smoke profile on every pull request (#61): the prefix streams
 * `buddy maps:loadtest` replays, built from the sample (#15), sent through the
 * whole `/v1/suggest` stack (key, limits, metering, Server-Timing) with an
 * internal key, and judged by the nightly budget. It catches a gross
 * regression, not the production latency, which the nightly measures.
 */
let headers: Record<string, string> = {}
// With and without a country filter and a proximity, as `buddy maps:loadtest` sends them.
const sampleQueries = (): LoadQuery[] => prefixStreams(withContexts(SAMPLE_STREETS.flatMap(s => s.numbers.map(([number]) => ({ q: `${number} ${s.street} ${s.locality}`, country: s.country }))), REGION_EXTRACT_BBOXES), { seed: 61 })
const send = async (query: LoadQuery): Promise<{ status: number, serverTiming: string | null }> => {
  const res = await http.get('/v1/suggest', {
    query: {
      q: query.q,
      ...(query.countries ? { countries: query.countries.join(',') } : {}),
      ...(query.proximity ? { proximity: `${query.proximity.lat},${query.proximity.lng}` } : {}),
    },
    headers,
  })
  await res.text()
  return { status: res.status, serverTiming: res.headers.get('server-timing') }
}

beforeAll(async () => {
  await refreshDatabase()
  const index = streetIndex()
  if (!(index instanceof MemoryStreetIndex))
    throw new Error('feature tests run on the memory engine')
  if (!(await index.stats()).activeRelease) {
    await index.createRelease('loadtest-smoke')
    await index.import('loadtest-smoke', sampleDocuments())
    await index.activate('loadtest-smoke')
  }
  const { projectId } = await featureProject()
  const { plaintext } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'load test smoke', kind: 'secret', scopes: ['geocode', INTERNAL_SCOPE] })
  headers = { 'X-MapsHQ-Key': plaintext }
  resetRateLimiters()
}, 60_000)

describe('load-test smoke profile on the sample (#61)', () => {
  it('replays the sample\'s prefix streams through /v1/suggest within the latency budget', async () => {
    const queries = sampleQueries()
    expect(queries.length).toBeGreaterThan(100)
    // The proximity ranking is under load too, not only the country filter.
    expect(queries.some(q => q.proximity)).toBe(true)
    expect(queries.some(q => !q.proximity && !q.countries)).toBe(true)

    const report = await runLoad({ queries, rps: 50, durationSec: 3, send })

    expect(report.requests).toBe(150)
    expect(report.errorRate).toBe(0)
    expect(report.refusedRate).toBe(0)
    // Timed in the API, from Server-Timing, as the nightly judges it.
    expect(report.server).toBeDefined()
    expect(budgetFailures(report, LATENCY_BUDGET)).toEqual([])
  }, 30_000)

  it('fails the budget when the engine is slowed, as the nightly must on a slowed build', async () => {
    const index = streetIndex() as MemoryStreetIndex
    const search = index.search.bind(index)
    const slowed = spyOn(index, 'search').mockImplementation(async (...args: Parameters<MemoryStreetIndex['search']>) => {
      await new Promise(resolve => setTimeout(resolve, 80))
      return search(...args)
    })
    // Answers cached by the run above would never reach the engine.
    forgetResults()
    try {
      const report = await runLoad({ queries: sampleQueries(), rps: 20, durationSec: 2, send })
      expect(report.errorRate).toBe(0)
      expect(budgetFailures(report, LATENCY_BUDGET).join('\n')).toContain('server p50')
    }
    finally {
      slowed.mockRestore()
      forgetResults()
    }
  }, 30_000)
})
