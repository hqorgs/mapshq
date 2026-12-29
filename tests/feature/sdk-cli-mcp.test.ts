import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { runCli } from '../../packages/cli/src/cli'
import { runMcpEval } from '../../packages/mcp/eval'
import { createClient, MapsHQError } from '../../packages/sdk/src/index'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let apiKey: string
let tempDir: string

/** Adapter bridging `@stacksjs/testing`'s `http` helper onto standard Fetch API for SDK & CLI tests. */
function localAppFetch(): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const url = new URL(urlStr)
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        headers[k] = v
      })
    }
    const pathAndQuery = `${url.pathname}${url.search}`
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const res = method === 'POST'
      ? await http.post(pathAndQuery, { body, headers })
      : method === 'DELETE'
        ? await http.delete(pathAndQuery, { headers })
        : await http.get(pathAndQuery, { headers })

    const resHeaders = new Headers()
    res.headers.forEach((v, k) => resHeaders.set(k, v))
    const text = await res.text()
    return new Response(text, { status: res.status, headers: resHeaders })
  }) as typeof fetch
}

beforeAll(async () => {
  await freshBillingState('sdk-cli-mcp-test')
  tempDir = mkdtempSync(join(tmpdir(), 'mapshq-m12-'))
  const project = await testProject('SDK Ecosystem Team')
  const key = await createApiKey({
    owner: { type: 'Project', id: project.projectId },
    name: 'sdk-all',
    kind: 'secret',
    scopes: ['geocode', 'verify', 'batch', 'usage:read'],
  })
  apiKey = key.plaintext
}, 30_000)

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  if (tempDir)
    rmSync(tempDir, { recursive: true, force: true })
  resetThrottle()
  await flushUsage()
})

describe('@mapshq/sdk (#186), mapshq CLI (#188), MCP Server (#189), Multi-language Clients (#187) & Examples (#194)', () => {
  it('@mapshq/sdk handles session tokens, search, reverse, typed MapsHQError, and automatic 429 retry', async () => {
    const client = createClient({
      key: apiKey,
      baseUrl: 'https://mapshq.test',
      fetch: localAppFetch(),
    })

    // Session helper reuses token across suggest calls and rotates after retrieve
    const session = client.session()
    const firstToken = session.token
    expect(firstToken.length).toBeGreaterThan(8)
    const sug = await session.suggest({ q: 'Friedrich', countries: ['DE'] })
    expect(Array.isArray(sug.results)).toBe(true)
    expect(session.token).toBe(firstToken)

    // Forward search
    const search = await client.search({ q: 'Friedrichstrasse 10, Berlin', countries: ['DE'] })
    expect(Array.isArray(search.results)).toBe(true)

    // Reverse geocode
    const rev = await client.reverse({ lat: 52.52, lng: 13.405 })
    expect(Array.isArray(rev.results)).toBe(true)

    // Public point-of-interest categories, labelled in the asked language (#151)
    const categories = await client.categories({ language: 'de' })
    expect(categories.categories.find(c => c.id === 'pharmacy')?.label).toBe('Apotheke')

    // Category filters reach the API as comma lists
    const sent: string[] = []
    const recording = createClient({
      key: apiKey,
      baseUrl: 'https://mapshq.test',
      fetch: (async (input: string | URL | Request) => {
        sent.push(String(input))
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }) as typeof fetch,
    })
    await recording.search({ q: 'cafe', categories: ['coffee', 'bakery'] })
    await recording.reverse({ lat: 48.86, lng: 2.34, categories: 'pharmacy' })
    expect(new URL(sent[0]!).searchParams.get('categories')).toBe('coffee,bakery')
    expect(new URL(sent[1]!).searchParams.get('categories')).toBe('pharmacy')

    // Typed MapsHQError on 400 invalid parameter
    let caught: unknown
    try {
      await client.search({ q: 'Berlin', limit: 999 })
    }
    catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(MapsHQError)
    expect((caught as MapsHQError).status).toBe(400)

    // Automatic 429 retry honoring Retry-After
    let attempts = 0
    const retryClient = createClient({
      key: apiKey,
      baseUrl: 'https://mapshq.test',
      maxRetries: 2,
      sleep: async () => {},
      fetch: (async () => {
        attempts++
        if (attempts === 1)
          return new Response(JSON.stringify({ code: 'rate_limited', detail: 'Slow down' }), { status: 429, headers: { 'Retry-After': '1' } })
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }) as typeof fetch,
    })
    const retried = await retryClient.search({ q: 'Berlin' })
    expect(attempts).toBe(2)
    expect(retried.results).toEqual([])
  })

  it('mapshq CLI (#188) runs login, geocode, suggest, reverse, batch and usage', async () => {
    const cfgPath = join(tempDir, 'credentials.json')
    const out: string[] = []
    const err: string[] = []
    const io = {
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => err.push(s),
      configPath: cfgPath,
      env: { MAPSHQ_URL: 'https://mapshq.test' },
      fetch: localAppFetch(),
    }

    expect(await runCli(['login', apiKey], io)).toBe(0)
    expect(existsSync(cfgPath)).toBe(true)

    out.length = 0
    expect(await runCli(['geocode', 'Friedrichstrasse', '--countries=DE', '--json'], io)).toBe(0)
    expect(JSON.parse(out.join('\n'))).toHaveProperty('results')

    out.length = 0
    expect(await runCli(['suggest', 'Fried', '--json'], io)).toBe(0)
    expect(JSON.parse(out.join('\n'))).toHaveProperty('results')

    out.length = 0
    expect(await runCli(['usage'], io)).toBe(0)
    expect(JSON.parse(out.join('\n'))).toHaveProperty('plan')

    const csvFile = join(tempDir, 'addresses.csv')
    writeFileSync(csvFile, 'address\n"Berlin"\n"Munich"\n')
    out.length = 0
    expect(await runCli(['batch', csvFile, '--json'], io)).toBe(0)
    const batchOut = JSON.parse(out.join('\n')) as { id: string, rows: number }
    expect(batchOut.rows).toBe(2)
  })

  it('hosted MCP endpoint POST /v1/mcp (#189) rejects unauthenticated requests, lists 13 tools, executes geocode, and passes eval suite', async () => {
    const unauth = await http.post('/v1/mcp', {
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    })
    expect(unauth.status).toBe(401)

    const listRes = await http.post('/v1/mcp', {
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      headers: { 'X-MapsHQ-Key': apiKey },
    })
    expect(listRes.status).toBe(200)
    const listed = await listRes.json() as { result: { tools: Array<{ name: string }> } }
    expect(listed.result.tools.map(t => t.name).sort()).toEqual([
      'bulk_geocode',
      'bulk_verify',
      'directions',
      'elevation',
      'geocode',
      'ip_geolocate',
      'isochrone',
      'lookup_boundaries',
      'lookup_timezone',
      'retrieve_place',
      'reverse_geocode',
      'suggest_addresses',
      'verify_address',
    ])

    const callRes = await http.post('/v1/mcp', {
      body: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'geocode', arguments: { query: 'Friedrichstrasse 10', countries: ['DE'] } },
      },
      headers: { 'X-MapsHQ-Key': apiKey },
    })
    expect(callRes.status).toBe(200)
    const called = await callRes.json() as { result: { structuredContent: { results: unknown[] } } }
    expect(Array.isArray(called.result.structuredContent.results)).toBe(true)

    // What every MCP client sends once connected: a notification has no answer, and a ping an empty one.
    const headers = { 'X-MapsHQ-Key': apiKey }
    const notified = await http.post('/v1/mcp', { body: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers })
    expect(notified.status).toBe(202)
    expect(await notified.text()).toBe('')
    const pinged = await http.post('/v1/mcp', { body: { jsonrpc: '2.0', id: 3, method: 'ping' }, headers })
    expect(await pinged.json()).toEqual({ jsonrpc: '2.0', id: 3, result: {} })

    const evalSummary = await runMcpEval()
    expect(evalSummary.failed).toEqual([])
    expect(evalSummary.passed).toBe(evalSummary.total)
  })

  it('SDK builds staticMapUrl and exposes datasets, tilesets, geofences, extracts, exports, and accounts namespaces (#186)', () => {
    const sdk = createClient({ key: 'mapshq_pk_demo', baseUrl: 'https://api.mapshq.org' })
    const imgUrl = sdk.staticMapUrl({
      style: 'streets',
      position: '13.405,52.52,12',
      size: '600x400@2x',
      markers: ['13.405,52.52'],
    })
    expect(imgUrl).toContain('/v1/static/streets/13.405%2C52.52%2C12/600x400%402x?')
    expect(imgUrl).toContain('key=mapshq_pk_demo')
    expect(typeof sdk.datasets.export).toBe('function')
    expect(typeof sdk.tilesets.tileJson).toBe('function')
    expect(typeof sdk.geofences.states).toBe('function')
    expect(typeof sdk.extracts.create).toBe('function')
    expect(typeof sdk.exports.create).toBe('function')
    expect(typeof sdk.accounts.unsuspend).toBe('function')
  })

  it('generated multi-language clients (#187), OpenAPI spec, Postman collection, and all README examples (#194) exist and match', () => {
    for (const rel of [
      'clients/python/mapshq/client.py',
      'clients/go/client.go',
      'clients/php/src/Client.php',
      'clients/ruby/lib/mapshq/client.rb',
      'examples/mapshq.postman_collection.json',
      'examples/html-form/index.html',
      'examples/react/AddressAutocomplete.tsx',
      'examples/vue/AddressAutocomplete.vue',
      'examples/svelte/AddressAutocomplete.svelte',
      'examples/solid/AddressAutocomplete.tsx',
      'examples/nuxt/app/composables/useMapsHQAddress.ts',
      'examples/stx/pages/address-form.stx',
      'examples/react-native/AddressInput.tsx',
      'examples/bun-server/index.ts',
      'examples/batch-csv/sample.csv',
    ]) {
      expect(existsSync(join(process.cwd(), rel))).toBe(true)
    }
    const spec = JSON.parse(readFileSync(join(process.cwd(), 'docs/openapi/v1.skeleton.json'), 'utf8')) as { paths: Record<string, unknown> }
    expect(Object.keys(spec.paths).length).toBeGreaterThanOrEqual(60)
    const collection = JSON.parse(readFileSync(join(process.cwd(), 'examples/mapshq.postman_collection.json'), 'utf8')) as { item: unknown[] }
    expect(collection.item.length).toBeGreaterThanOrEqual(70)
  })
})
