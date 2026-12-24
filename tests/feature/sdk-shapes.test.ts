import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { runCli } from '../../packages/cli/src/cli'
import { handleMcpRequest } from '../../packages/mcp/src/server'
import { createClient, MapsHQError, type MapsHQClient } from '../../packages/sdk/src/index'
import { bootContractApp, routerFetch } from '../fixtures/contract'

/**
 * The SDK, CLI and MCP server read real answers of the `/v1` routes, field by
 * field. Checking only that `results` is an array once let the SDK describe a
 * shape the API never had.
 */

const BASE = 'http://localhost'
const WHITE_HOUSE = { line: '1600 Pennsylvania Ave NW', city: 'Washington', region: 'DC', postalCode: '20500', country: 'US' }
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

let app: Awaited<ReturnType<typeof bootContractApp>>
let maps: MapsHQClient
let dir = ''

beforeAll(async () => {
  app = await bootContractApp('sdk-shapes', 'sdk shapes')
  resetThrottle()
  maps = createClient({ key: app.apiKey, baseUrl: BASE, fetch: routerFetch })
  dir = mkdtempSync(join(tmpdir(), 'mapshq-sdk-shapes-'))
}, 60_000)

afterAll(async () => {
  rmSync(dir, { recursive: true, force: true })
  resetThrottle()
  await app.restore()
})

async function cli(...argv: string[]): Promise<{ code: number, out: string, err: string }> {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(argv, {
    stdout: line => out.push(line),
    stderr: line => err.push(line),
    env: { MAPSHQ_KEY: app.apiKey, MAPSHQ_URL: BASE },
    configPath: join(dir, 'none.json'),
    fetch: routerFetch,
  })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

describe('@mapshq/sdk (#186) against the real routes', () => {
  it('suggest and retrieve on a session give one whole place', async () => {
    const session = maps.session()
    const token = session.token
    const { results: [first], attribution } = await session.suggest({ q: '1600 pennsylvania', countries: ['US'] })
    expect(first?.text).toContain('Pennsylvania Avenue NW')
    expect(first?.id).toBeTruthy()
    // The sample release credits nobody.
    expect(attribution).toBe('')

    const { results: [place], storage } = await session.retrieve(first!.id!)
    expect(place.text).toContain('1600 Pennsylvania Avenue NW')
    expect(place.center).toEqual({ lat: 38.897676, lng: -77.03653 })
    expect(place.placeType).toBe('address')
    expect(place.properties).toMatchObject({ house_number: '1600', postcode: '20500', city: 'Washington', country_code: 'us', confidence: 'rooftop' })
    expect(storage).toBe('temporary')
    expect(session.token).not.toBe(token)
  })

  it('search biases by a point, and answers GeoJSON when asked', async () => {
    const found = await maps.search({ q: '1600 Pennsylvania Ave NW, Washington', proximity: { lat: 38.9, lng: -77.03 } })
    expect(found.results[0]?.properties?.street).toBe('Pennsylvania Avenue NW')

    const { type, features: [feature] } = await maps.search({ q: '1600 Pennsylvania Ave NW, Washington', format: 'geojson' })
    expect(type).toBe('FeatureCollection')
    expect(feature?.geometry.coordinates).toEqual([-77.03653, 38.897676])
    expect(feature?.properties.text).toContain('Pennsylvania Avenue NW')
  })

  it('verify, bulk verify and bulk geocode give the matched address', async () => {
    const { result, deliverability, storage } = await maps.verify(WHITE_HOUSE)
    expect(result).toMatchObject({ city: 'Washington', postalCode: '20500', latitude: 38.897676, longitude: -77.03653, confidence: 'rooftop' })
    expect(result?.line).toContain('1600 Pennsylvania')
    expect(['deliverable', 'partial']).toContain(deliverability.verdict)
    expect(storage).toBe('temporary')

    const verified = await maps.bulkVerify({ items: [WHITE_HOUSE] })
    expect(verified.summary).toEqual({ total: 1, succeeded: 1, failed: 0, matched: 1 })
    expect(verified.results[0]?.result?.postalCode).toBe('20500')

    const geocoded = await maps.bulkGeocode({ items: ['1600 Pennsylvania Ave NW, Washington', ''] })
    expect(geocoded.results[0]?.results?.[0]?.center.lat).toBe(38.897676)
    expect(geocoded.results[1]).toMatchObject({ ok: false, error: { code: 'invalid_parameter' } })
  })

  it('usage lists the meters', async () => {
    const usage = await maps.usage()
    expect(usage.meters.map(m => m.meter)).toContain('requests')
    expect(usage.meters.every(m => typeof m.used === 'number')).toBe(true)
    expect(usage.period.key).toMatch(/^\d{4}-\d{2}$/)
  })

  it('an unknown id throws with the API\'s reason', async () => {
    const refused = await maps.retrieve('not-an-id').catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(MapsHQError)
    expect((refused as MapsHQError).status).toBeGreaterThanOrEqual(400)
  })

  it('makes a session token the API takes where there is no crypto.randomUUID', async () => {
    const original = crypto.randomUUID
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true, writable: true })
    try {
      const session = maps.session()
      expect(session.token).toMatch(UUID_V4)
      expect((await session.suggest({ q: '1600 pennsylvania' })).results.length).toBeGreaterThan(0)
    }
    finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true, writable: true })
    }
  })
})

describe('mapshq CLI (#188) against the real routes', () => {
  it('prints the address, its point and its id', async () => {
    const geocode = await cli('geocode', '1600 Pennsylvania Ave NW, Washington', '--countries=US')
    expect(geocode).toMatchObject({ code: 0, err: '' })
    expect(geocode.out).toContain('1600 Pennsylvania Avenue NW')
    expect(geocode.out).toContain('(38.897676, -77.03653)')
    expect(geocode.out).toMatch(/\[.+\]/)
  })

  it('prints the verdict and the address as the data has it', async () => {
    const verified = await cli('verify', '--line=1600 Pennsylvania Ave NW', '--city=Washington', '--postal-code=20500', '--region=DC', '--country=US')
    expect(verified).toMatchObject({ code: 0, err: '' })
    expect(verified.out).toMatch(/^Verdict: (?:deliverable|partial)/)
    expect(verified.out).toContain('20500')
    expect(verified.out).toContain('(38.897676, -77.03653) rooftop')

    expect((await cli('verify', '--line=1600 Pennsylvania Ave NW', '--country=US')).err).toContain('Usage: mapshq verify')
  })

  it('reads CSV columns, quoted commas included', async () => {
    const addresses = join(dir, 'addresses.csv')
    writeFileSync(addresses, 'address,country\r\n"1600 Pennsylvania Ave NW, Washington",US\r\n')
    const geocoded = JSON.parse((await cli('bulk', addresses, '--json')).out)
    expect(geocoded.results[0].results[0].center.lat).toBe(38.897676)

    const parts = join(dir, 'parts.csv')
    writeFileSync(parts, 'line,city,postcode,state,country\n1600 Pennsylvania Ave NW,Washington,20500,DC,US\n')
    const verified = JSON.parse((await cli('bulk', parts, '--mode=verify', '--json')).out)
    expect(verified.summary.matched).toBe(1)

    const plain = join(dir, 'plain.csv')
    writeFileSync(plain, '"1600 Pennsylvania Ave NW, Washington"\n')
    expect(JSON.parse((await cli('bulk', plain, '--json')).out).summary.succeeded).toBe(1)
  })
})

describe('MCP tools (#189) against the real routes', () => {
  const call = async (name: string, args: Record<string, unknown>) => {
    const answer = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, maps)
    return answer!.result as { isError?: boolean, content: Array<{ text: string }>, structuredContent?: Record<string, any> }
  }

  it('verifies an address given as its schema says', async () => {
    const single = await call('verify_address', WHITE_HOUSE)
    expect(single.isError).toBeFalsy()
    expect(single.structuredContent?.result.postalCode).toBe('20500')

    const bulk = await call('bulk_verify', { items: [WHITE_HOUSE] })
    expect(bulk.structuredContent?.summary.matched).toBe(1)
  })

  it('names the part of an address that is missing', async () => {
    const missing = await call('verify_address', { line: '1600 Pennsylvania Ave NW', city: 'Washington' })
    expect(missing.isError).toBe(true)
    expect(missing.content[0]?.text).toContain('postalCode')
  })
})
