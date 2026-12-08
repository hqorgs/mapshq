import type { TimezoneFeature } from '../../../app/Data/Timezones'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { db } from '@stacksjs/database'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { flushUsage } from '../../../app/Billing/meter'
import { TIMEZONE_DATASET, writeTimezoneIndex } from '../../../app/Data/Timezones'
import { streetIndex } from '../../../app/Search/engine'
import { setTimezoneLookup, TimezoneLookup } from '../../../app/Search/Lookup/TimezoneLookup'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { testKey } from '../../fixtures/keys'
import { activateSampleRelease } from '../../fixtures/release'

/**
 * `GET /v1/timezone` (#154), end to end over a small index written the way
 * the build writes the real one: New York's zone around Manhattan, Toronto's
 * to the north, and open water to the east.
 */

interface TimezoneBody {
  timezone: string
  nautical: boolean
  utc_offset_seconds: number
  dst: boolean
  abbreviation: string
  at: string
  attribution: string
}

const box = (w: number, s: number, e: number, n: number): Array<[number, number]> => [[w, s], [e, s], [e, n], [w, n], [w, s]]
const FEATURES: TimezoneFeature[] = [
  { properties: { tzid: 'America/New_York' }, geometry: { type: 'Polygon', coordinates: [box(-80, 38, -72, 42.5)] } },
  { properties: { tzid: 'America/Toronto' }, geometry: { type: 'Polygon', coordinates: [box(-80, 42.5, -72, 46)] } },
  { properties: { tzid: 'Etc/GMT+4' }, geometry: { type: 'Polygon', coordinates: [box(-72, 30, -52.5, 46)] } },
]

describe('GET /v1/timezone', () => {
  let dir = ''
  let auth: { 'X-MapsHQ-Key': string }
  let keyId = 0
  let restoreRelease: () => Promise<void> = async () => {}

  beforeAll(async () => {
    await refreshDatabase()
    dir = mkdtempSync(join(tmpdir(), 'mapshq-tz-feature-'))
    writeTimezoneIndex(FEATURES, join(dir, 'timezones.sqlite'), 'fixture')
    setTimezoneLookup(TimezoneLookup.open(join(dir, 'timezones.sqlite')))
    const index = streetIndex()
    if (index instanceof MemoryStreetIndex)
      restoreRelease = await activateSampleRelease(index, 'tz-sample')
    auth = (await testKey(['geocode'])).headers
    keyId = Number((await db.selectFrom('api_keys').select('id').orderBy('id', 'desc').limit(1).executeTakeFirst() as { id: number }).id)
  }, 60_000)

  afterAll(async () => {
    await restoreRelease()
    setTimezoneLookup(undefined)
    rmSync(dir, { recursive: true, force: true })
  })

  const ask = (query: Record<string, string>) => http.get('/v1/timezone', { query, headers: auth })

  it('answers the zone with its offset, on both sides of a daylight-saving change', async () => {
    const before = await ask({ lat: '40.7128', lng: '-74.0060', at: '2026-03-08T06:59:59Z' })
    expect(before.status).toBe(200)
    expect(before.headers.get('x-mapshq-timezones')).toBe('fixture')
    expect(await before.json()).toEqual({
      timezone: 'America/New_York',
      nautical: false,
      utc_offset_seconds: -18000,
      dst: false,
      abbreviation: 'EST',
      at: '2026-03-08T06:59:59.000Z',
      attribution: TIMEZONE_DATASET.attribution,
    } satisfies TimezoneBody)

    const after = await ask({ lat: '40.7128', lng: '-74.0060', at: '1772953200' })
    expect(await after.json()).toMatchObject({ timezone: 'America/New_York', utc_offset_seconds: -14400, dst: true, abbreviation: 'EDT' })
  })

  it('tells neighbouring zones apart at their border', async () => {
    expect((await (await ask({ lat: '42.49', lng: '-75' })).json() as TimezoneBody).timezone).toBe('America/New_York')
    expect((await (await ask({ lat: '42.51', lng: '-75' })).json() as TimezoneBody).timezone).toBe('America/Toronto')
  })

  it('answers the nautical zone over open water, not an error', async () => {
    const res = await ask({ lat: '38', lng: '-60' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ timezone: 'Etc/GMT+4', nautical: true, utc_offset_seconds: -14400, dst: false, abbreviation: '-04' })
  })

  it('uses now without at', async () => {
    const body = await (await ask({ lat: '40.7', lng: '-74' })).json() as TimezoneBody
    expect(Math.abs(Date.parse(body.at) - Date.now())).toBeLessThan(60_000)
  })

  it('refuses bad parameters by name', async () => {
    for (const [query, param] of [[{ lng: '-74' }, 'lat'], [{ lat: '40' }, 'lng'], [{ lat: '91', lng: '0' }, 'lat'], [{ lat: '40', lng: '-74', at: 'tomorrow' }, 'at']] as const) {
      const res = await ask(query)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid_parameter', param })
    }
  })

  it('answers unavailable where the index has no zone, or the release has no index', async () => {
    const outside = await ask({ lat: '-45', lng: '100' })
    expect(outside.status).toBe(503)
    expect(await outside.json()).toMatchObject({ code: 'unavailable' })

    setTimezoneLookup(null)
    try {
      const none = await ask({ lat: '40.7', lng: '-74' })
      expect(none.status).toBe(503)
      expect(none.headers.get('retry-after')).toBe('300')
    }
    finally {
      setTimezoneLookup(TimezoneLookup.open(join(dir, 'timezones.sqlite')))
    }
  })

  it('bills one timezone_requests per answer, nothing for a refusal', async () => {
    await flushUsage()
    const before = await counted(keyId)
    await ask({ lat: '40.7', lng: '-74' })
    await ask({ lat: '38', lng: '-60' })
    await ask({ lat: '400', lng: '-74' })
    await flushUsage()
    expect(await counted(keyId)).toBe(before + 2)
  })

  it('adds the zone to search and reverse results with include=timezone, and only then', async () => {
    type Results = { results: Array<{ center: { lat: number, lng: number }, properties: Record<string, unknown> }> }
    const search = await http.get('/v1/search', { query: { q: 'Pennsylvania Avenue NW, Washington', include: 'timezone' }, headers: auth })
    expect(search.status).toBe(200)
    const found = (await search.json() as Results).results
    expect(found.length).toBeGreaterThan(0)
    expect(found[0]!.properties.timezone).toBe('America/New_York')

    const plain = await http.get('/v1/search', { query: { q: 'Pennsylvania Avenue NW, Washington' }, headers: auth })
    expect((await plain.json() as Results).results[0]!.properties).not.toHaveProperty('timezone')

    const reverse = await http.get('/v1/reverse', { query: { lat: '38.8977', lng: '-77.0365', include: 'timezone' }, headers: auth })
    expect(reverse.status).toBe(200)
    for (const result of (await reverse.json() as Results).results)
      expect(result.properties.timezone).toBe(result.center.lng < -72 && result.center.lat < 42.5 ? 'America/New_York' : null)

    const bad = await http.get('/v1/search', { query: { q: 'Pennsylvania Avenue', include: 'weather' }, headers: auth })
    expect(bad.status).toBe(400)
    expect(await bad.json()).toMatchObject({ code: 'invalid_parameter', param: 'include' })
  })

  it('lists the timezone boundaries on /v1/attribution', async () => {
    const res = await http.get('/v1/attribution', { headers: auth })
    const body = await res.json() as { datasets: Array<Record<string, string>> }
    expect(body.datasets).toContainEqual(expect.objectContaining({ slug: 'timezone-boundary-builder', version: 'fixture', endpoint: '/v1/timezone', licenseSpdx: 'ODbL-1.0' }))
  })
})

async function counted(keyId: number): Promise<number> {
  const rows = await db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', keyId).where('meter', '=', 'timezone_requests').execute() as Array<{ count: number }>
  return rows.reduce((n, r) => n + Number(r.count), 0)
}
