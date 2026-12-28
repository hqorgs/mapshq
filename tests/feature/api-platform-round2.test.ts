import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey, revokeApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { resetRateLimiters } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { toSearchDocument } from '../../app/Data/StreetDocument'
import { streetIndex } from '../../app/Search/engine'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { forgetResults } from '../../app/Search/ResultCache'
import { setAddressStore } from '../../app/Search/runtime'
import { invalidateClientTokenParent, mintClientToken, verifyClientToken } from '../../app/Support/clientTokens'
import { runCli } from '../../packages/cli/src/cli'
import { runMcpEval } from '../../packages/mcp/eval'
import { createClient } from '../../packages/sdk/src/index'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'
import { POIS } from '../fixtures/pois'
import { sampleDocuments, sampleStore } from '../fixtures/sample'

const RELEASE = 'api-round2-sample'

let paidAllKey = ''
let paidGeocodeKey = ''
let paidGeocodeKeyId = 0
let freeGeocodeKey = ''
let tempDir = ''

const poiCfg = config.mapshq.poi as { enabled: boolean, inDefaultTypes: boolean }
const savedPoi = { enabled: poiCfg.enabled, inDefaultTypes: poiCfg.inDefaultTypes }

function localFetch(): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const url = new URL(urlStr)
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    if (init?.headers)
      new Headers(init.headers).forEach((v, k) => { headers[k] = v })
    const pathAndQuery = `${url.pathname}${url.search}`
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const res = method === 'POST'
      ? await http.post(pathAndQuery, { body, headers })
      : method === 'DELETE'
        ? await http.delete(pathAndQuery, { headers })
        : await http.get(pathAndQuery, { headers })
    const resHeaders = new Headers()
    res.headers.forEach((v, k) => resHeaders.set(k, v))
    return new Response(await res.text(), { status: res.status, headers: resHeaders })
  }) as typeof fetch
}

async function keyUsageTotal(keyId: number, meter?: string): Promise<number> {
  await flushUsage()
  let q = db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', keyId)
  if (meter) q = q.where('meter', '=', meter)
  const rows = await q.execute() as Array<{ count: number }>
  return rows.reduce((sum, r) => sum + Number(r.count), 0)
}

beforeAll(async () => {
  await freshBillingState(`${RELEASE}-base`)
  tempDir = mkdtempSync(join(tmpdir(), 'mapshq-round2-'))
  const index = streetIndex()
  if (!(index instanceof MemoryStreetIndex))
    throw new Error('feature tests run on the memory engine')
  await index.createRelease(RELEASE)
  await index.import(RELEASE, [...sampleDocuments(), ...POIS.map(toSearchDocument)])
  await index.activate(RELEASE)
  setAddressStore(sampleStore(), { id: RELEASE, sources: new Set() })
  forgetResults()

  const paidProj = await testProject('Round2 Paid Team', { plan: 'mapshq_business_monthly' })
  const allCreated = await createApiKey({
    owner: { type: 'Project', id: paidProj.projectId },
    name: 'r2-paid-all',
    kind: 'secret',
    scopes: ['geocode', 'verify', 'batch', 'routing', 'tiles', 'usage:read'],
  })
  paidAllKey = allCreated.plaintext

  const geoCreated = await createApiKey({
    owner: { type: 'Project', id: paidProj.projectId },
    name: 'r2-paid-geo',
    kind: 'secret',
    scopes: ['geocode'],
  })
  paidGeocodeKey = geoCreated.plaintext
  paidGeocodeKeyId = Number(geoCreated.key.id)

  const freeProj = await testProject('Round2 Free Team')
  freeGeocodeKey = (await createApiKey({
    owner: { type: 'Project', id: freeProj.projectId },
    name: 'r2-free-geo',
    kind: 'secret',
    scopes: ['geocode'],
  })).plaintext
})

beforeEach(() => {
  poiCfg.enabled = true
  poiCfg.inDefaultTypes = false
  invalidateClientTokenParent()
  resetThrottle()
  resetRateLimiters()
})

afterAll(async () => {
  poiCfg.enabled = savedPoi.enabled
  poiCfg.inDefaultTypes = savedPoi.inDefaultTypes
  invalidateClientTokenParent()
  if (tempDir) rmSync(tempDir, { recursive: true, force: true })
  resetThrottle()
  resetRateLimiters()
  await flushUsage()
})

describe('Compat middleware hardening (client tokens + brute-force refusal cap)', () => {
  it('accepts signed client tokens on compat routes and enforces origin & scope', async () => {
    const minted = await http.post('/v1/tokens', {
      body: { scopes: ['geocode'], origins: ['https://compat.example'], ttl_seconds: 300 },
      headers: { 'X-MapsHQ-Key': paidAllKey },
    })
    expect(minted.status).toBe(201)
    const { token } = await minted.json() as { token: string }

    const ok = await http.get('/compat/mapbox/search/searchbox/v1/forward?q=Pennsylvania', {
      headers: { Authorization: `Bearer ${token}`, Origin: 'https://compat.example' },
    })
    expect(ok.status).toBe(200)

    const wrongOrigin = await http.get('/compat/mapbox/search/searchbox/v1/forward?q=Pennsylvania', {
      headers: { Authorization: `Bearer ${token}`, Origin: 'https://evil.example' },
    })
    expect(wrongOrigin.status).toBe(403)
  })

  it('caps repeated invalid keys per IP on compat routes with 429', async () => {
    const ip = '198.51.100.77'
    let saw429 = false
    for (let i = 0; i < 40; i++) {
      const res = await http.get(`/compat/google/maps/api/geocode/json?address=White+House&key=mapshq_pk_invalid_${i}`, {
        headers: { 'X-Forwarded-For': ip },
      })
      if (res.status === 429) {
        saw429 = true
        break
      }
      expect(res.status).toBe(401)
    }
    expect(saw429).toBe(true)
  })
})

describe('Bounded concurrency on bulk endpoints', () => {
  it('preserves exact input ordering across 25 concurrent bulk geocode items', async () => {
    const queries = Array.from({ length: 25 }, (_, idx) =>
      idx % 2 === 0 ? `1600 Pennsylvania Ave NW ${idx}` : { lat: 38.8977, lng: -77.0365, limit: 1 },
    )
    const res = await http.post('/v1/geocode/bulk', {
      body: { items: queries, countries: ['US'] },
      headers: { 'X-MapsHQ-Key': paidAllKey },
    })
    expect(res.status).toBe(200)
    const body = await res.json() as {
      results: Array<{ index: number, mode: string, ok: boolean }>
      summary: { total: number, succeeded: number, failed: number }
    }
    expect(body.summary.total).toBe(25)
    expect(body.summary.succeeded).toBe(25)
    expect(body.results.map(r => r.index)).toEqual(Array.from({ length: 25 }, (_, i) => i))
    expect(body.results[0]?.mode).toBe('search')
    expect(body.results[1]?.mode).toBe('reverse')
  })

  it('preserves exact input ordering across 20 concurrent bulk verify items', async () => {
    const items = Array.from({ length: 20 }, (_, idx) => ({
      line: idx % 2 === 0 ? '1600 Pennsylvania Ave NW' : '1600 Pennslvania Ave NW',
      city: 'Washington',
      postalCode: '20500',
      country: 'US',
    }))
    const res = await http.post('/v1/verify/bulk', {
      body: { items },
      headers: { 'X-MapsHQ-Key': paidAllKey },
    })
    expect(res.status).toBe(200)
    const body = await res.json() as {
      results: Array<{ index: number, ok: boolean, deliverability?: { verdict: string } }>
      summary: { total: number, succeeded: number, failed: number }
    }
    expect(body.summary.total).toBe(20)
    expect(body.summary.succeeded).toBe(20)
    expect(body.results.map(r => r.index)).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })

  it('refuses empty or null reverse coordinates in bulk geocode, degenerate verify bboxes, and malformed postcode URIs', async () => {
    const bulk = await http.post('/v1/geocode/bulk', {
      body: {
        items: [
          { lat: '', lng: '' },
          { lat: null, lng: null },
          { lat: 38.8977, lng: -77.0365, radius: true },
        ],
      },
      headers: { 'X-MapsHQ-Key': paidAllKey },
    })
    expect(bulk.status).toBe(200)
    const bulkBody = await bulk.json() as {
      results: Array<{ ok: boolean, error?: { code: string, param?: string } }>
      summary: { succeeded: number, failed: number }
    }
    expect(bulkBody.summary).toEqual({ total: 3, succeeded: 0, failed: 3 })
    expect(bulkBody.results.map(r => r.error?.param)).toEqual(['lat', 'lat', 'radius'])

    for (const bbox of [['', '', '', ''], ',,,', [0, 10, 1, 10], [5, 0, 5, 1]]) {
      const badBbox = await http.post('/v1/verify', {
        body: { line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500', country: 'US', bbox },
        headers: { 'X-MapsHQ-Key': paidAllKey },
      })
      expect(badBbox.status).toBe(400)
      expect((await badBbox.json() as { code: string, param?: string })).toMatchObject({ code: 'invalid_parameter', param: 'bbox' })
    }

    const badUri = await http.get('/v1/postcodes/US/%E0%A4%A', { headers: { 'X-MapsHQ-Key': paidAllKey } })
    expect(badUri.status).toBe(400)
    expect((await badUri.json() as { code: string, param?: string })).toMatchObject({ code: 'invalid_parameter', param: 'code' })

    for (const [path, param] of [
      ['/compat/mapbox/search/searchbox/v1/retrieve/%E0%A4%A', 'id'],
      ['/compat/mapbox/directions/v5/mapbox/driving/%E0%A4%A', 'coordinates'],
      ['/v1/fonts/%E0%A4%A/0-255.pbf', 'fontstack'],
      ['/v1/fonts/Inter/%E0%A4%A.pbf', 'range'],
      ['/v1/static/light/%E0%A4%A/400x300.png', 'position'],
      ['/v1/static/light/0,0,5/%E0%A4%A', 'size'],
    ] as const) {
      const res = await http.get(path, { headers: { 'X-MapsHQ-Key': paidAllKey } })
      expect(res.status, path).toBe(400)
      expect((await res.json() as { code: string, param?: string }), path).toMatchObject({ code: 'invalid_parameter', param })
    }
  })
})

describe('Client token parent-key cache & per-subject RPS caps', () => {
  it('caches parent key lookups and evicts immediately on invalidateClientTokenParent()', async () => {
    const proj = await testProject('Token Cache Team', { plan: 'mapshq_business_monthly' })
    const created = await createApiKey({
      owner: { type: 'Project', id: proj.projectId },
      name: 'cache-parent',
      kind: 'secret',
      scopes: ['geocode'],
    })
    const keyId = Number(created.key.id)
    const minted = mintClientToken(created.key, {
      scopes: ['geocode'],
      ttlSeconds: 300,
    })

    // Populate the 15s cache
    const first = await verifyClientToken(minted.token, { useCache: true })
    expect(first.ok).toBe(true)

    // Revoke in DB directly — cached entry still hits until invalidated
    await revokeApiKey(keyId)
    const stillCached = await verifyClientToken(minted.token, { useCache: true })
    expect(stillCached.ok).toBe(true)

    // Explicit invalidation (as called by RevokeApiKeyAction) evicts immediately
    invalidateClientTokenParent(keyId)
    const afterInvalidate = await verifyClientToken(minted.token, { useCache: true })
    expect(afterInvalidate.ok).toBe(false)
    if (!afterInvalidate.ok) expect(afterInvalidate.reason).toBe('revoked')
  })

  it('enforces isolated per-subject rate_per_second caps on client tokens', async () => {
    const sdk = createClient({ key: paidAllKey, baseUrl: 'https://mapshq.test', fetch: localFetch(), maxRetries: 0 })
    const tokA = await sdk.createToken({ scopes: ['geocode'], subject: 'tenant-a', rate_per_second: 2, ttl_seconds: 300 })
    const tokB = await sdk.createToken({ scopes: ['geocode'], subject: 'tenant-b', rate_per_second: 2, ttl_seconds: 300 })
    expect(tokA.rate_per_second).toBe(2)
    expect(tokB.rate_per_second).toBe(2)

    // Exhaust tenant-a's 2 req/s bucket
    const a1 = await http.get('/v1/search?q=Pennsylvania', { headers: { 'X-MapsHQ-Key': tokA.token } })
    const a2 = await http.get('/v1/search?q=Pennsylvania', { headers: { 'X-MapsHQ-Key': tokA.token } })
    const a3 = await http.get('/v1/search?q=Pennsylvania', { headers: { 'X-MapsHQ-Key': tokA.token } })
    expect(a1.status).toBe(200)
    expect(a2.status).toBe(200)
    expect(a3.status).toBe(429)

    // tenant-b shares the same parent key but has its own isolated per-subject bucket
    const b1 = await http.get('/v1/search?q=Pennsylvania', { headers: { 'X-MapsHQ-Key': tokB.token } })
    expect(b1.status).toBe(200)
  })
})

describe('Expanded MCP tools (retrieve_place, bulk_geocode, bulk_verify, types/categories)', () => {
  it('executes retrieve_place, bulk_geocode (accurate metering), and bulk_verify (scope-enforced)', async () => {
    const sugRes = await http.get('/v1/suggest?q=1600+Pennsylvania&countries=US', {
      headers: { 'X-MapsHQ-Key': paidAllKey },
    })
    const sugBody = await sugRes.json() as { results: Array<{ id: string }> }
    const placeId = sugBody.results[0]?.id
    expect(placeId).toBeTruthy()

    // retrieve_place
    const retMcp = await http.post('/v1/mcp', {
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'retrieve_place', arguments: { id: placeId } },
      },
      headers: { 'X-MapsHQ-Key': paidAllKey },
    })
    expect(retMcp.status).toBe(200)
    const retJson = await retMcp.json() as { result: { isError?: boolean, structuredContent: { results?: unknown[], result?: unknown } } }
    expect(retJson.result.isError).toBeUndefined()
    expect(retJson.result.structuredContent).toBeDefined()

    // retrieve_place POI blocked on free plan
    const freePoi = await http.post('/v1/mcp', {
      body: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'retrieve_place', arguments: { id: 'mhq:poi:coffee-1' } },
      },
      headers: { 'X-MapsHQ-Key': freeGeocodeKey },
    })
    expect(freePoi.status).toBe(403)

    // bulk_geocode meters per succeeded item (3 items -> +3 usage)
    const before = await keyUsageTotal(paidGeocodeKeyId, 'geocode_requests')
    const bulkGeo = await http.post('/v1/mcp', {
      body: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'bulk_geocode',
          arguments: {
            items: ['1600 Pennsylvania Ave NW', '1600 Pennsylvania', { lat: 38.8977, lng: -77.0365 }],
            countries: ['US'],
          },
        },
      },
      headers: { 'X-MapsHQ-Key': paidGeocodeKey },
    })
    expect(bulkGeo.status).toBe(200)
    const bulkGeoBody = await bulkGeo.json() as { result: { structuredContent: { summary: { succeeded: number } } } }
    expect(bulkGeoBody.result.structuredContent.summary.succeeded).toBe(3)
    const after = await keyUsageTotal(paidGeocodeKeyId, 'geocode_requests')
    expect(after - before).toBe(3)

    // bulk_verify requires verify scope
    const deniedVerify = await http.post('/v1/mcp', {
      body: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'bulk_verify',
          arguments: { items: [{ line: '1600 Pennsylvania Ave NW', city: 'Washington', country: 'US' }] },
        },
      },
      headers: { 'X-MapsHQ-Key': paidGeocodeKey },
    })
    expect(deniedVerify.status).toBe(403)

    // bulk_verify succeeds with verify scope
    const okVerify = await http.post('/v1/mcp', {
      body: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'bulk_verify',
          arguments: { items: [{ line: '1600 Pennsylvania Ave NW', city: 'Washington', postalCode: '20500', country: 'US' }] },
        },
      },
      headers: { 'X-MapsHQ-Key': paidAllKey },
    })
    expect(okVerify.status).toBe(200)
    const okVerifyBody = await okVerify.json() as { result: { structuredContent: { summary: { total: number, succeeded: number } } } }
    expect(okVerifyBody.result.structuredContent.summary.total).toBe(1)
    expect(okVerifyBody.result.structuredContent.summary.succeeded).toBe(1)

    // Full MCP eval harness passes 100%
    const evalRes = await runMcpEval()
    expect(evalRes.failed).toEqual([])
    expect(evalRes.passed).toBe(evalRes.total)
  })
})

describe('mapshq CLI keyless mode, new commands, and formatting flags', () => {
  it('runs keyless suggest and retrieve, rejects keyless geocode, and supports verify, bulk, token, geojson/fields', async () => {
    const emptyCfg = join(tempDir, 'no-creds.json')
    const out: string[] = []
    const err: string[] = []
    const keylessIo = {
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => err.push(s),
      configPath: emptyCfg,
      env: { MAPSHQ_URL: 'https://mapshq.test' },
      fetch: localFetch(),
    }

    // Keyless suggest works without credentials
    expect(await runCli(['suggest', '1600 Pennsylvania', '--countries=US', '--json'], keylessIo)).toBe(0)
    const sugJson = JSON.parse(out.join('\n')) as { results: Array<{ id: string }> }
    expect(sugJson.results.length).toBeGreaterThan(0)
    const firstId = sugJson.results[0]!.id

    // Keyless retrieve works without credentials
    out.length = 0
    expect(await runCli(['retrieve', firstId, '--json'], keylessIo)).toBe(0)
    const retJson = JSON.parse(out.join('\n')) as { results?: unknown[], result?: unknown }
    expect(retJson.results || retJson.result).toBeDefined()

    // Non-public command without key fails with helpful tip
    err.length = 0
    expect(await runCli(['geocode', 'White House'], keylessIo)).toBe(1)
    expect(err.join('\n')).toContain('suggest')

    // Authenticated CLI tests
    const authIo = {
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => err.push(s),
      configPath: emptyCfg,
      env: { MAPSHQ_URL: 'https://mapshq.test', MAPSHQ_KEY: paidAllKey },
      fetch: localFetch(),
    }

    // --format=geojson & --fields
    out.length = 0
    expect(await runCli(['geocode', '1600 Pennsylvania', '--countries=US', '--format=geojson'], authIo)).toBe(0)
    const geojson = JSON.parse(out.join('\n')) as { type: string, features: unknown[] }
    expect(geojson.type).toBe('FeatureCollection')
    expect(Array.isArray(geojson.features)).toBe(true)

    out.length = 0
    expect(await runCli(['geocode', '1600 Pennsylvania', '--countries=US', '--fields=id,text', '--json'], authIo)).toBe(0)
    const projected = JSON.parse(out.join('\n')) as { results: Array<Record<string, unknown>> }
    if (projected.results[0]) {
      expect(Object.keys(projected.results[0]).sort()).toEqual(['id', 'text'])
    }

    // verify command
    out.length = 0
    expect(await runCli(['verify', '--line=1600 Pennsylvania Ave NW', '--city=Washington', '--postcode=20500', '--country=US', '--json'], authIo)).toBe(0)
    const verJson = JSON.parse(out.join('\n')) as { deliverability?: { verdict: string } }
    expect(verJson.deliverability?.verdict).toBeDefined()

    // bulk command (JSON) with idempotency key
    const bulkFile = join(tempDir, 'bulk.json')
    writeFileSync(bulkFile, JSON.stringify(['1600 Pennsylvania Ave NW', { lat: 38.8977, lng: -77.0365 }]))
    out.length = 0
    expect(await runCli(['bulk', bulkFile, '--countries=US', '--idempotency-key=cli-bulk-1', '--json'], authIo)).toBe(0)
    const bulkJson = JSON.parse(out.join('\n')) as { summary: { total: number, succeeded: number } }
    expect(bulkJson.summary.total).toBe(2)
    expect(bulkJson.summary.succeeded).toBe(2)

    // token command with --rps
    out.length = 0
    expect(await runCli(['token', '--scopes=geocode,tiles', '--ttl=600', '--rps=5', '--json'], authIo)).toBe(0)
    const tokJson = JSON.parse(out.join('\n')) as { token: string, scopes: string[], rate_per_second: number }
    expect(tokJson.token.startsWith('mapshq_tok_')).toBe(true)
    expect(tokJson.scopes).toEqual(['geocode', 'tiles'])
    expect(tokJson.rate_per_second).toBe(5)
  })
})

describe('Public API discovery (GET /v1, GET /v1/openapi.json) and multi-language clients', () => {
  it('serves GET /v1 discovery index with ETag/304 and public metadata', async () => {
    const res = await http.get('/v1')
    expect(res.status).toBe(200)
    const etag = res.headers.get('etag')
    expect(etag).toBeTruthy()
    expect(res.headers.get('cache-control')).toContain('public')

    const body = await res.json() as {
      name: string
      version: string
      openapi_url: string
      signup_url: string
      public_access: { endpoints: string[], rate_limit_per_hour: number }
      capabilities: { formats: string[], idempotency_key: boolean }
      endpoints: Record<string, string>
    }
    expect(body.name).toBe('MapsHQ API')
    expect(body.version).toBe('v1')
    expect(body.openapi_url).toContain('/v1/openapi.json')
    expect(body.signup_url).toBeTruthy()
    expect(body.public_access.endpoints).toContain('/v1/suggest')
    expect(body.public_access.endpoints).toContain('/v1/retrieve/{id}')
    expect(body.capabilities.formats).toEqual(['json', 'geojson'])
    expect(body.capabilities.idempotency_key).toBe(true)
    expect(body.endpoints.bulk_geocode).toBe('/v1/geocode/bulk')
    expect(body.endpoints.tokens).toBe('/v1/tokens')

    const notMod = await http.get('/v1', { headers: { 'If-None-Match': etag! } })
    expect(notMod.status).toBe(304)
  })

  it('serves GET /v1/openapi.json with ETag/304 and valid OpenAPI 3.1 contract', async () => {
    const res = await http.get('/v1/openapi.json')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/openapi+json')
    const etag = res.headers.get('etag')
    expect(etag).toBeTruthy()

    const spec = await res.json() as { openapi: string, paths: Record<string, unknown> }
    expect(spec.openapi).toBe('3.1.0')
    expect(spec.paths['/v1']).toBeDefined()
    expect(spec.paths['/v1/openapi.json']).toBeDefined()
    expect(spec.paths['/v1/suggest']).toBeDefined()
    expect(spec.paths['/v1/geocode/bulk']).toBeDefined()
    expect(spec.paths['/v1/verify/bulk']).toBeDefined()
    expect(spec.paths['/v1/tokens']).toBeDefined()

    const notMod = await http.get('/v1/openapi.json', { headers: { 'If-None-Match': etag! } })
    expect(notMod.status).toBe(304)
  })

  it('generated Python, Go, PHP, and Ruby clients expose keyless mode, bulk, tokens, idempotency, and signup URLs', () => {
    const py = readFileSync(join(process.cwd(), 'clients/python/mapshq/client.py'), 'utf8')
    expect(py).toContain('key: Optional[str] = None')
    expect(py).toContain('def bulk_geocode(')
    expect(py).toContain('def bulk_verify(')
    expect(py).toContain('def create_token(')
    expect(py).toContain('Idempotency-Key')
    expect(py).toContain('signup_url')

    const go = readFileSync(join(process.cwd(), 'clients/go/client.go'), 'utf8')
    expect(go).toContain('NewPublicClient()')
    expect(go).toContain('func (c *Client) Retrieve(')
    expect(go).toContain('func (c *Client) BulkGeocode(')
    expect(go).toContain('func (c *Client) BulkVerify(')
    expect(go).toContain('func (c *Client) CreateToken(')
    expect(go).toContain('Idempotency-Key')
    expect(go).toContain('SignupURL')

    const php = readFileSync(join(process.cwd(), 'clients/php/src/Client.php'), 'utf8')
    expect(php).toContain('?string $apiKey = null')
    expect(php).toContain('function retrieve(')
    expect(php).toContain('function bulkGeocode(')
    expect(php).toContain('function bulkVerify(')
    expect(php).toContain('function createToken(')
    expect(php).toContain('Idempotency-Key')
    expect(php).toContain('$signupUrl')

    const rb = readFileSync(join(process.cwd(), 'clients/ruby/lib/mapshq/client.rb'), 'utf8')
    expect(rb).toContain('def initialize(key: nil,')
    expect(rb).toContain('def retrieve(')
    expect(rb).toContain('def bulk_geocode(')
    expect(rb).toContain('def bulk_verify(')
    expect(rb).toContain('def create_token(')
    expect(rb).toContain('Idempotency-Key')
    expect(rb).toContain(':signup_url')
  })
})
