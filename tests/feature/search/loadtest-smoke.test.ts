import type { LoadQuery } from '../../../app/Search/loadtest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { INTERNAL_SCOPE } from '../../../app/Billing/meter'
import { LATENCY_BUDGET } from '../../../app/Commands/MapsLoadtest'
import { streetIndex } from '../../../app/Search/engine'
import { budgetFailures, prefixStreams, runLoad } from '../../../app/Search/loadtest'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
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
    const addresses: LoadQuery[] = SAMPLE_STREETS.flatMap(s => s.numbers.map(([number]) => ({ q: `${number} ${s.street} ${s.locality}`, countries: [s.country] })))
    const queries = prefixStreams(addresses, { seed: 61 })
    expect(queries.length).toBeGreaterThan(100)

    const report = await runLoad({
      queries,
      rps: 50,
      durationSec: 3,
      send: async (query) => {
        const res = await http.get('/v1/suggest', { query: { q: query.q, ...(query.countries ? { countries: query.countries.join(',') } : {}) }, headers })
        await res.text()
        return { status: res.status, serverTiming: res.headers.get('server-timing') }
      },
    })

    expect(report.requests).toBe(150)
    expect(report.errorRate).toBe(0)
    expect(report.refusedRate).toBe(0)
    // Timed in the API, from Server-Timing, as the nightly judges it.
    expect(report.server).toBeDefined()
    expect(budgetFailures(report, LATENCY_BUDGET)).toEqual([])
  }, 30_000)
})
