import type { TimezoneFeature } from '../../../app/Data/Timezones'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { flushUsage } from '../../../app/Billing/meter'
import { writeTimezoneIndex } from '../../../app/Data/Timezones'
import { streetIndex } from '../../../app/Search/engine'
import { IpLookup, setIpLookup } from '../../../app/Search/Lookup/IpLookup'
import { setTimezoneLookup, TimezoneLookup } from '../../../app/Search/Lookup/TimezoneLookup'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { forgetResults } from '../../../app/Search/ResultCache'
import { buildIpFixture } from '../../fixtures/ip'
import { testKey, testProject } from '../../fixtures/keys'
import { activateSampleRelease } from '../../fixtures/release'

/**
 * `GET /v1/ip` (#157), end to end over the fixture IP database
 * (tests/fixtures/ip.ts, built by an offline refresh) and a timezone index
 * that puts the fixture's Example Valley in America/Los_Angeles.
 */

const box = (w: number, s: number, e: number, n: number): Array<[number, number]> => [[w, s], [e, s], [e, n], [w, n], [w, s]]
const ZONES: TimezoneFeature[] = [{ properties: { tzid: 'America/Los_Angeles' }, geometry: { type: 'Polygon', coordinates: [box(-125, 32, -114, 42)] } }]

describe('GET /v1/ip', () => {
  let dir = ''
  let lookup: IpLookup
  let paid: { 'X-MapsHQ-Key': string }
  let free: { 'X-MapsHQ-Key': string }
  let paidKeyId = 0
  let freeKeyId = 0
  let restoreRelease: () => Promise<void> = async () => {}

  beforeAll(async () => {
    await refreshDatabase()
    dir = mkdtempSync(join(tmpdir(), 'mapshq-ip-feature-'))
    lookup = IpLookup.open(await buildIpFixture(join(dir, 'ip')))
    setIpLookup(lookup)
    writeTimezoneIndex(ZONES, join(dir, 'timezones.sqlite'), 'fixture')
    setTimezoneLookup(TimezoneLookup.open(join(dir, 'timezones.sqlite')))
    const index = streetIndex()
    if (index instanceof MemoryStreetIndex)
      restoreRelease = await activateSampleRelease(index, 'ip-sample')
    // The shared feature team is on Business, which includes ipGeolocation.
    paid = (await testKey(['geocode'])).headers
    paidKeyId = await lastKeyId()
    const { projectId } = await testProject('IP Free Team')
    free = { 'X-MapsHQ-Key': (await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'free ip', kind: 'secret', scopes: ['geocode'] })).plaintext }
    freeKeyId = await lastKeyId()
  }, 60_000)

  afterAll(async () => {
    await restoreRelease()
    setIpLookup(undefined)
    setTimezoneLookup(undefined)
    lookup?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const ask = (address: string, headers: Record<string, string> = paid) => http.get(`/v1/ip/${encodeURIComponent(address)}`, { headers })

  it('answers where an address is, with its network, timezone, sources and credit', async () => {
    const res = await ask('8.8.8.8')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-ip-release')).toBe(lookup.info.release)
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400')
    expect(await res.json()).toEqual({
      ip: '8.8.8.8',
      version: 4,
      country: { code: 'US', name: 'United States' },
      region: 'California',
      city: 'Example Valley',
      postcode: '94000',
      location: { lat: 37.4, lng: -122.1 },
      precision: 'city',
      timezone: 'America/Los_Angeles',
      asn: { number: 15169, name: 'Example LLC' },
      sources: [
        { dataset: 'ip2location-lite-db11', layer: 'location', license: 'CC-BY-SA-4.0' },
        { dataset: 'ip2location-lite-asn', layer: 'network', license: 'CC-BY-SA-4.0' },
      ],
      attribution: 'MapsHQ uses the IP2Location LITE database for IP geolocation. https://www.ip2location.com; MapsHQ uses the IP2Location ASN LITE database for autonomous system lookup. https://www.ip2location.com',
      release: lookup.info.release,
    })
  })

  it('credits DB-IP where it filled the answer, and says when only the country is known', async () => {
    const filled = await (await ask('5.0.0.9')).json() as Record<string, any>
    expect(filled).toMatchObject({ city: 'Fillstadt', precision: 'city', postcode: null, asn: { number: 3320 } })
    expect(filled.sources).toEqual([
      { dataset: 'dbip-city-lite', layer: 'location', license: 'CC-BY-4.0' },
      { dataset: 'dbip-asn-lite', layer: 'network', license: 'CC-BY-4.0' },
    ])
    expect(filled.attribution).toBe('IP Geolocation by DB-IP (https://db-ip.com)')
    // Outside the timezone fixture, a city still has no zone.
    expect(filled.timezone).toBeNull()

    const country = await (await ask('81.3.4.5')).json() as Record<string, any>
    expect(country).toMatchObject({ country: { code: 'GB', name: 'United Kingdom' }, region: null, city: null, precision: 'country', timezone: null })
  })

  it('answers IPv6, and locates an IPv4 address carried in IPv6 as that address', async () => {
    expect(await (await ask('2001:4860:4860:0:0:0:0:8888')).json()).toMatchObject({ ip: '2001:4860:4860::8888', version: 6, city: 'Example Valley', asn: { number: 15169 } })
    const mapped = await (await ask('[::ffff:8.8.8.8]')).json() as Record<string, unknown>
    expect(mapped).toMatchObject({ ip: '::ffff:8.8.8.8', version: 6, located_as: '8.8.8.8', city: 'Example Valley' })
    expect(await (await ask('2002:808:808::1')).json()).toMatchObject({ located_as: '8.8.8.8' })
  })

  it('answers for the caller without an address, never cached', async () => {
    const res = await http.get('/v1/ip', { headers: { ...paid, 'X-Forwarded-For': '193.0.6.139' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toMatchObject({ ip: '193.0.6.139', city: 'Testdam', asn: { number: 3333 } })
  })

  it('refuses malformed and reserved addresses, and says when nothing is known', async () => {
    const bad = await ask('8.8.8')
    expect(bad.status).toBe(400)
    expect(await bad.json()).toMatchObject({ code: 'invalid_parameter', param: 'address' })
    expect((await ask('010.0.0.1')).status).toBe(400)
    for (const reserved of ['10.0.0.1', '192.168.1.1', '127.0.0.1', '2001:db8::1', 'fe80::1', '::ffff:10.0.0.1']) {
      const res = await ask(reserved)
      expect([reserved, res.status]).toEqual([reserved, 422])
      expect(await res.json()).toMatchObject({ code: 'reserved_address' })
    }
    // A caller on a private network is refused the same way.
    expect(await (await http.get('/v1/ip', { headers: { ...paid, 'X-Forwarded-For': '10.1.2.3' } })).json()).toMatchObject({ code: 'reserved_address' })
    // The in-process test client has no address at all.
    const nowhere = await http.get('/v1/ip', { headers: paid })
    expect(nowhere.status).toBe(422)
    expect(await nowhere.json()).toMatchObject({ code: 'unprocessable' })
    const unknown = await ask('9.9.9.9')
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toMatchObject({ code: 'not_found' })
  })

  it('is refused to plans without ipGeolocation, with an upgrade link, before metering', async () => {
    const res = await ask('8.8.8.8', free)
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'plan_not_entitled', upgrade_url: expect.any(String) })
    await flushUsage()
    expect(await counted(freeKeyId)).toBe(0)
  })

  it('bills one ip_requests per answer, nothing for a refusal', async () => {
    await flushUsage()
    const before = await counted(paidKeyId)
    await ask('8.8.8.8')
    await ask('2001:4860::1')
    await ask('10.0.0.1')
    await ask('nonsense')
    await ask('9.9.9.9')
    await flushUsage()
    expect(await counted(paidKeyId)).toBe(before + 2)
  })

  it('answers unavailable while no IP database is installed', async () => {
    setIpLookup(null)
    try {
      const res = await ask('8.8.8.8')
      expect(res.status).toBe(503)
      expect(res.headers.get('retry-after')).toBe('300')
      expect(await res.json()).toMatchObject({ code: 'unavailable' })
    }
    finally {
      setIpLookup(lookup)
    }
  })

  it('lists the IP datasets on /v1/attribution', async () => {
    const body = await (await http.get('/v1/attribution', { headers: paid })).json() as { datasets: Array<Record<string, string>> }
    const ip = body.datasets.filter(d => d.endpoint === '/v1/ip')
    expect(ip.map(d => [d.slug, d.version, d.licenseSpdx])).toEqual([
      ['ip2location-lite-db11', '2026-12-01', 'CC-BY-SA-4.0'],
      ['ip2location-lite-asn', '2026-12-01', 'CC-BY-SA-4.0'],
      ['dbip-city-lite', '2026-12', 'CC-BY-4.0'],
      ['dbip-asn-lite', '2026-12', 'CC-BY-4.0'],
    ])
  })

  it('biases suggest by the caller\'s city with proximity=ip, on any plan', async () => {
    // A street query: with a house number and no address store loaded, answers are degraded and never cached.
    forgetResults()
    const fromIp = await http.get('/v1/suggest', { query: { q: 'pennsylvania av', proximity: 'ip' }, headers: { ...free, 'X-Forwarded-For': '8.8.8.8' } })
    expect(fromIp.status).toBe(200)
    expect(fromIp.headers.get('server-timing')).toContain('cache;desc=miss')
    // The same query with the city's point is the same cached answer: proximity=ip resolved to it.
    const explicit = await http.get('/v1/suggest', { query: { q: 'pennsylvania av', proximity: '37.4,-122.1' }, headers: free })
    expect(explicit.headers.get('server-timing')).toMatch(/^cache;desc=hit/)
    // An address with no city runs as if no proximity were sent.
    const plain = await http.get('/v1/suggest', { query: { q: 'pennsylvania av' }, headers: free })
    expect(plain.headers.get('server-timing')).toContain('cache;desc=miss')
    const unplaced = await http.get('/v1/suggest', { query: { q: 'pennsylvania av', proximity: 'ip' }, headers: { ...free, 'X-Forwarded-For': '81.3.4.5' } })
    expect(unplaced.headers.get('server-timing')).toMatch(/^cache;desc=hit/)
  })

  it('biases suggest towards the country of the caller\'s address when nothing more specific was sent', async () => {
    forgetResults()
    resetThrottle()
    const timing = async (query: Record<string, string>, headers: Record<string, string> = {}): Promise<string | null> => {
      const res = await http.get('/v1/suggest', { query, headers: { ...free, ...headers } })
      expect(res.status).toBe(200)
      return res.headers.get('server-timing')
    }
    // From a loopback address there is no country to bias towards.
    expect(await timing({ q: 'pennsylvania av' })).toContain('cache;desc=miss')
    // From an address in the United States the US bias makes it another answer, cached as such.
    expect(await timing({ q: 'pennsylvania av' }, { 'X-Forwarded-For': '8.8.8.8' })).toContain('cache;desc=miss')
    expect(await timing({ q: 'pennsylvania av' }, { 'X-Forwarded-For': '8.8.8.8' })).toMatch(/^cache;desc=hit/)
    // A CF-IPCountry header decides instead (trusted only behind the origin check, so here no bias at all).
    expect(await timing({ q: 'pennsylvania av' }, { 'X-Forwarded-For': '8.8.8.8', 'CF-IPCountry': 'FR' })).toMatch(/^cache;desc=hit/)
    // So does an explicit point: the country of the address is not looked up.
    expect(await timing({ q: 'pennsylvania av', proximity: '40.7,-74' })).toContain('cache;desc=miss')
    expect(await timing({ q: 'pennsylvania av', proximity: '40.7,-74' }, { 'X-Forwarded-For': '8.8.8.8' })).toMatch(/^cache;desc=hit/)
    // The bias can be turned off.
    config.mapshq.ip.biasSuggest = false
    try {
      expect(await timing({ q: 'pennsylvania av' }, { 'X-Forwarded-For': '8.8.8.8' })).toMatch(/^cache;desc=hit/)
    }
    finally {
      config.mapshq.ip.biasSuggest = true
    }
  })
})

async function lastKeyId(): Promise<number> {
  return Number((await db.selectFrom('api_keys').select('id').orderBy('id', 'desc').limit(1).executeTakeFirst() as { id: number }).id)
}

async function counted(keyId: number): Promise<number> {
  const rows = await db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', keyId).where('meter', '=', 'ip_requests').execute() as Array<{ count: number }>
  return rows.reduce((n, r) => n + Number(r.count), 0)
}
