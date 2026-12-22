import type { LoadQuery, LoadReport } from '../../app/Search/loadtest'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { INTERNAL_SCOPE } from '../../app/Billing/meter'
import { LATENCY_BUDGET } from '../../app/Commands/MapsLoadtest'
import { syntheticStreets } from '../../app/Data/bench/syntheticStreets'
import { streetIndex } from '../../app/Search/engine'
import { budgetFailures, prefixStreams, runLoad, withContexts } from '../../app/Search/loadtest'
import { forgetResults } from '../../app/Search/ResultCache'
import { REGION_EXTRACT_BBOXES } from '../../app/Tiles/extracts'
import { featureProject } from '../fixtures/keys'

/**
 * Suggest latency while an index imports (#61), on a real Typesense: the live
 * release answers the replayed typing while a second one loads beside it, as
 * a monthly refresh does. Weekly in load.yml, and by hand with
 * `LOAD_DURING_IMPORT=1` and a Typesense that holds nothing you need. The
 * same load runs first with no import, to show what the import costs.
 */
const LIVE = 'load-live'
const NEXT = 'load-next'
const LIVE_STREETS = 200_000
const RPS = 50
const SECONDS = 20

let headers: Record<string, string> = {}
const engineBefore = config.mapshq.engine

async function send(query: LoadQuery): Promise<{ status: number, serverTiming: string | null }> {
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

/**
 * Typing for one in every 4,999 of the live streets, from `offset` on, so the
 * searches read the whole index. Each run gets its own streets: Typesense
 * caches answers, and a run repeating the last one's typing would measure that.
 */
function queries(offset: number): LoadQuery[] {
  const streets = [...syntheticStreets(LIVE_STREETS)].filter((_, i) => i % 4999 === offset).map(d => ({ q: `${d.name} ${d.locality[0]}`, country: d.country }))
  return prefixStreams(withContexts(streets, REGION_EXTRACT_BBOXES), { seed: 61 + offset })
}

async function dropReleases(): Promise<void> {
  const index = streetIndex()
  for (const release of (await index.stats()).releases.filter(r => r === NEXT || r === LIVE))
    await index.drop(release).catch(() => {})
}

describe.skipIf(!Bun.env.LOAD_DURING_IMPORT)('suggest latency during an index import (#61)', () => {
  beforeAll(async () => {
    config.mapshq.engine = 'typesense'
    await refreshDatabase()
    await dropReleases()
    const index = streetIndex()
    await index.createRelease(LIVE)
    const loaded = await index.import(LIVE, syntheticStreets(LIVE_STREETS, 1_000_000))
    expect(loaded.failed).toBe(0)
    await index.activate(LIVE)
    const { projectId } = await featureProject()
    const { plaintext } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'load during import', kind: 'secret', scopes: ['geocode', INTERNAL_SCOPE] })
    headers = { 'X-MapsHQ-Key': plaintext }
    resetRateLimiters()
  }, 300_000)

  afterAll(async () => {
    await dropReleases()
    config.mapshq.engine = engineBefore
    forgetResults()
  })

  it('stays within the latency budget', async () => {
    const index = streetIndex()
    // Typing nobody measures: a new collection's first searches are slower.
    await runLoad({ queries: queries(3), rps: RPS, durationSec: 5, send })
    const quiet = await runLoad({ queries: queries(1), rps: RPS, durationSec: SECONDS, send })

    // Imports the next release for as long as the load runs, starting over when one finishes.
    let stop = false
    let imported = 0
    const importing = (async () => {
      while (!stop) {
        await index.createRelease(NEXT)
        await index.import(NEXT, (function* () {
          for (const street of syntheticStreets(LIVE_STREETS, 5_000_000)) {
            if (stop)
              return
            imported++
            yield street
          }
        })())
        await index.drop(NEXT)
      }
    })()
    const busy = await runLoad({ queries: queries(2), rps: RPS, durationSec: SECONDS, send }).finally(() => { stop = true })
    await importing

    const row = (name: string, r: LoadReport): string => `| ${name} | ${r.server!.p50.toFixed(1)} | ${r.server!.p95.toFixed(1)} | ${r.server!.p99.toFixed(1)} | ${(r.errorRate * 100).toFixed(2)}% | ${(r.cache.hitRate * 100).toFixed(0)}% |`
    const markdown = [
      `${RPS} requests a second for ${SECONDS} s, ${LIVE_STREETS.toLocaleString('en-US')} streets live, ${imported.toLocaleString('en-US')} imported during the second run. Milliseconds in the API.`,
      '',
      '| | p50 | p95 | p99 | Errors | Cached |',
      '|---|---:|---:|---:|---:|---:|',
      row('No import', quiet),
      row('During an import', busy),
    ].join('\n')
    console.log(markdown)
    if (Bun.env.LOAD_REPORT)
      writeFileSync(Bun.env.LOAD_REPORT, JSON.stringify({ budget: LATENCY_BUDGET, imported, quiet, busy, markdown }, null, 2))

    expect(imported).toBeGreaterThan(10_000)
    expect(busy.refusedRate).toBe(0)
    expect(budgetFailures(busy, LATENCY_BUDGET)).toEqual([])
  }, 180_000)
})
