import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { invalidateEntitlements } from '@stacksjs/payments'
import { route } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { usageCounter } from '../../../app/Billing/meter'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../../app/Search/runtime'
import { featureProject, testProject } from '../../fixtures/keys'
import { activateSampleRelease } from '../../fixtures/release'
import { sampleDocuments } from '../../fixtures/sample'

describe('/v1/verify, /v1/batch, and /v1/tiles.json', () => {
  let verifyKey = ''
  let batchKey = ''
  let otherBatchKey = ''
  let tilesKey = ''
  let tilesPubKey = ''
  let geocodeOnlyKey = ''
  let freeLimitBefore: number | null = null
  let restoreRelease: () => Promise<void> = async () => {}

  beforeAll(async () => {
    await refreshDatabase()
    usageCounter.reset()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    restoreRelease = await activateSampleRelease(index, 'vbt-sample')

    // Provide an in-memory Tier 2 store with 1600 Pennsylvania Ave NW
    const pennsylvania = sampleDocuments().find(d => d.name.includes('pennsylvania'))
    setAddressStore({
      lookupStreets: async (ids) => ({
        status: 'ok' as const,
        release: 'vbt-sample',
        streets: ids.map(ref => ({
          id: String(ref.id),
          found: pennsylvania ? String(ref.id) === pennsylvania.id : false,
          addresses: 1,
          match: pennsylvania && String(ref.id) === pennsylvania.id && ref.houseNumber === '1600'
            ? {
                exact: [{
                  number: 1600,
                  suffix: '',
                  houseNumber: '1600',
                  latE6: 38897676,
                  lngE6: -77036530,
                  placement: 'rooftop' as const,
                  sourceId: 0,
                  source: 'us-nad',
                  postcode: '20500',
                  isAddress: true,
                }],
                sameNumber: [],
              }
            : { exact: [], sameNumber: [] },
        })),
      }),
    }, { id: 'vbt-sample', sources: new Set(['us-nad']) })

    const project = await featureProject()
    const owner = { type: 'Project', id: project.projectId }
    verifyKey = (await createApiKey({ owner, name: 'Verify', kind: 'secret', scopes: ['verify'] })).plaintext
    batchKey = (await createApiKey({ owner, name: 'Batch', kind: 'secret', scopes: ['batch'] })).plaintext
    tilesKey = (await createApiKey({ owner, name: 'Tiles', kind: 'secret', scopes: ['tiles'] })).plaintext
    tilesPubKey = (await createApiKey({ owner, name: 'TilesWeb', kind: 'publishable', scopes: ['tiles'], allowedOrigins: ['https://maps.example'] })).plaintext
    geocodeOnlyKey = (await createApiKey({ owner, name: 'Geo', kind: 'secret', scopes: ['geocode'] })).plaintext

    const other = await testProject('Other Batch Team')
    otherBatchKey = (await createApiKey({ owner: { type: 'Project', id: other.projectId }, name: 'OtherBatch', kind: 'secret', scopes: ['batch'] })).plaintext

    const free = (config.saas as unknown as { plans: Array<{ key: string, limits: Record<string, number | null> }> }).plans.find(p => p.key === 'free')!
    freeLimitBefore = free.limits.requests ?? null
  }, 60_000)

  afterAll(async () => {
    await restoreRelease()
    const free = (config.saas as unknown as { plans: Array<{ key: string, limits: Record<string, number | null> }> }).plans.find(p => p.key === 'free')!
    free.limits.requests = freeLimitBefore
    invalidateEntitlements()
    setAddressStore(null, null)
  })

  it('POST /v1/verify verifies a structured address and returns VerifiedAddress', async () => {
    const res = await http.post('/v1/verify', {
      headers: { 'X-MapsHQ-Key': verifyKey },
      body: { line: '1600 Pennsylvania Ave NW', city: 'Washington', region: 'DC', postalCode: '20500', country: 'US' },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('X-MapsHQ-Release')).toBe('vbt-sample')
    const json = await res.json() as { result: Record<string, any> | null, attribution: string }
    expect(json.result).not.toBeNull()
    expect(json.result!.confidence).toBe('rooftop')
    expect(json.result!.postalCode).toBe('20500')
    expect(json.result!.latitude).toBeCloseTo(38.897676, 4)
    expect(json.result!.longitude).toBeCloseTo(-77.03653, 4)
    expect(json.result!.country).toBe('US')
  })

  it('POST /v1/verify returns result: null when nothing matches and 422 on invalid input', async () => {
    const unmatched = await http.post('/v1/verify', {
      headers: { 'X-MapsHQ-Key': verifyKey },
      body: { line: '99999 Nonexistent Zzzzz Way', city: 'Nowhereville', postalCode: '99999' },
    })
    expect(unmatched.status).toBe(200)
    expect((await unmatched.json() as { result: unknown }).result).toBeNull()

    const invalid = await http.post('/v1/verify', {
      headers: { 'X-MapsHQ-Key': verifyKey },
      body: { line: '1600 Pennsylvania Ave NW', city: '', postalCode: '20500' },
    })
    expect(invalid.status).toBe(422)

    const wrongScope = await http.post('/v1/verify', {
      headers: { 'X-MapsHQ-Key': geocodeOnlyKey },
      body: { line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500' },
    })
    expect(wrongScope.status).toBe(403)
  })

  it('POST/GET/DELETE /v1/batch processes JSON rows, streams NDJSON results, isolates teams, and cancels', async () => {
    const created = await http.post('/v1/batch', {
      headers: { 'X-MapsHQ-Key': batchKey },
      body: {
        rows: [
          { q: '1600 Pennsylvania Ave NW, Washington' },
          { line: '99999 Nonexistent Zzzzz Way', city: 'Nowhereville', postalCode: '99999' },
        ],
      },
    })
    expect(created.status).toBe(202)
    const job = await created.json() as { id: string, status: string, rows: number, processed: number }
    expect(job.id).toMatch(/^batch_/)
    expect(job.rows).toBe(2)

    // The test queue runs jobs as they are dispatched (QUEUE_DRIVER sync).
    const statusRes = await http.get(`/v1/batch/${job.id}`, { headers: { 'X-MapsHQ-Key': batchKey } })
    expect(statusRes.status).toBe(200)
    const status = await statusRes.json() as { id: string, status: string, rows: number, processed: number, result_url: string | null }
    expect(status).toMatchObject({ id: job.id, status: 'completed', rows: 2, processed: 2, result_url: `/v1/batch/${job.id}/results` })

    // Team isolation: another team's batch key gets 404
    expect((await http.get(`/v1/batch/${job.id}`, { headers: { 'X-MapsHQ-Key': otherBatchKey } })).status).toBe(404)
    expect((await http.get(`/v1/batch/${job.id}/results`, { headers: { 'X-MapsHQ-Key': otherBatchKey } })).status).toBe(404)
    expect((await http.delete(`/v1/batch/${job.id}`, { headers: { 'X-MapsHQ-Key': otherBatchKey } })).status).toBe(404)

    // Download NDJSON results
    const resultsRes = await http.get(`/v1/batch/${job.id}/results`, { headers: { 'X-MapsHQ-Key': batchKey } })
    expect(resultsRes.status).toBe(200)
    expect(resultsRes.headers.get('content-type')).toContain('application/x-ndjson')
    const lines = (await resultsRes.text()).trim().split('\n').map(l => JSON.parse(l) as Record<string, any>)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ row: 0, status: 'matched' })
    expect(lines[0]!.result.properties.housenumber).toBe('1600')
    expect(lines[1]).toMatchObject({ row: 1, status: 'unmatched', result: null })

    // Delete cleans up the job
    expect((await http.delete(`/v1/batch/${job.id}`, { headers: { 'X-MapsHQ-Key': batchKey } })).status).toBe(204)
    expect((await http.get(`/v1/batch/${job.id}`, { headers: { 'X-MapsHQ-Key': batchKey } })).status).toBe(404)
  })

  it('POST /v1/batch accepts CSV, refuses a per-request webhook_url, and enforces the Free quota up front', async () => {
    const csvReq = new Request('http://localhost/v1/batch', {
      method: 'POST',
      headers: { 'X-MapsHQ-Key': batchKey, 'Content-Type': 'text/csv' },
      body: 'q\n"1600 Pennsylvania Ave NW, Washington"\n',
    })
    const csvRes = await route.handleRequest(csvReq)
    expect(csvRes.status).toBe(202)
    const csvJob = await csvRes.json() as { id: string }
    const dl = await http.get(`/v1/batch/${csvJob.id}/results`, { headers: { 'X-MapsHQ-Key': batchKey } })
    expect(dl.status).toBe(200)
    const rows = (await dl.text()).trim().split('\n').map(l => JSON.parse(l))
    expect(rows[0].status).toBe('matched')

    // Completion goes to the team's signed endpoints, never to an address in the request.
    const withCallback = await http.post('/v1/batch', {
      headers: { 'X-MapsHQ-Key': batchKey },
      body: { rows: [{ q: 'Paris' }], webhook_url: 'https://169.254.169.254/latest/meta-data' },
    })
    expect(withCallback.status).toBe(400)
    expect(await withCallback.json()).toMatchObject({ code: 'invalid_parameter', param: 'webhook_url' })
    const csvCallback = await route.handleRequest(new Request('http://localhost/v1/batch?webhook_url=https%3A%2F%2Fexample.com%2Fhook', {
      method: 'POST',
      headers: { 'X-MapsHQ-Key': batchKey, 'Content-Type': 'text/csv' },
      body: 'q\nParis\n',
    }))
    expect(csvCallback.status).toBe(400)

    const free = (config.saas as unknown as { plans: Array<{ key: string, limits: Record<string, number | null> }> }).plans.find(p => p.key === 'free')!
    free.limits.requests = 5
    invalidateEntitlements()
    const tooBig = await http.post('/v1/batch', {
      headers: { 'X-MapsHQ-Key': otherBatchKey },
      body: { rows: Array.from({ length: 10 }, (_, i) => ({ q: `Address ${i}` })) },
    })
    expect(tooBig.status).toBe(429)
    expect(await tooBig.json()).toMatchObject({ code: 'quota_exceeded' })
    free.limits.requests = freeLimitBefore
    invalidateEntitlements()
  })

  it('GET /v1/tiles.json returns TileJSON 3.0.0 with ETag revalidation and enforces tiles scope', async () => {
    const res = await http.get('/v1/tiles.json', { headers: { 'X-MapsHQ-Key': tilesKey } })
    expect(res.status).toBe(200)
    const etag = res.headers.get('etag')
    expect(etag).toBeTruthy()
    const json = await res.json() as { tilejson: string, tiles: string[], attribution: string }
    expect(json.tilejson).toBe('3.0.0')
    expect(json.tiles[0]).toContain('tiles.mapshq.org/{z}/{x}/{y}.mvt')
    expect(json.attribution.length).toBeGreaterThan(0)

    // Weak ETag revalidation (RFC 9110)
    const cached = await http.get('/v1/tiles.json', { headers: { 'X-MapsHQ-Key': tilesKey, 'If-None-Match': `W/${etag}` } })
    expect(cached.status).toBe(304)

    // Publishable key with tiles scope + allowed origin works; geocode-only key gets 403
    const pub = await http.get('/v1/tiles.json', { headers: { Origin: 'https://maps.example' }, query: { key: tilesPubKey } })
    expect(pub.status).toBe(200)
    const denied = await http.get('/v1/tiles.json', { headers: { 'X-MapsHQ-Key': geocodeOnlyKey } })
    expect(denied.status).toBe(403)
  })
})
