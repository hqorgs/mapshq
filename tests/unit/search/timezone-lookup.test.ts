import type { TimezoneFeature } from '../../../app/Data/Timezones'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { bandChains, encodeChains, isNauticalZone, microdegrees, writeTimezoneIndex } from '../../../app/Data/Timezones'
import { crossesOddly, TimezoneLookup } from '../../../app/Search/Lookup/TimezoneLookup'
import { knownTimeZone, numericAbbreviation, parseAt, zoneOffset } from '../../../app/Search/Lookup/timezoneOffset'

/** A closed rectangle ring, `[lng, lat]`, counter-clockwise. */
function box(west: number, south: number, east: number, north: number): Array<[number, number]> {
  return [[west, south], [east, south], [east, north], [west, north], [west, south]]
}

const FEATURES: TimezoneFeature[] = [
  // A square with a hole, and an island zone filling the hole.
  { type: 'Feature', properties: { tzid: 'Test/Mainland' }, geometry: { type: 'Polygon', coordinates: [box(0, 0, 10, 10), box(4, 4, 6, 6)] } },
  { type: 'Feature', properties: { tzid: 'Test/Island' }, geometry: { type: 'Polygon', coordinates: [box(4, 4, 6, 6)] } },
  // Two parts far apart.
  { type: 'Feature', properties: { tzid: 'Test/Split' }, geometry: { type: 'MultiPolygon', coordinates: [[box(20, 0, 21, 1)], [box(-30, -10, -29, -9)]] } },
  // A tall, thin zone across hundreds of bands, with a jagged east edge.
  { type: 'Feature', properties: { tzid: 'Test/Tall' }, geometry: { type: 'Polygon', coordinates: [[[70, -60], [71, -60], [71.5, 0], [71, 60], [70, 60], [70, -60]]] } },
  // Open water.
  { type: 'Feature', properties: { tzid: 'Etc/GMT-3' }, geometry: { type: 'Polygon', coordinates: [box(37.5, 30, 52.5, 60)] } },
]

describe('timezone index', () => {
  let dir = ''
  let lookup: TimezoneLookup

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mapshq-tz-'))
    writeTimezoneIndex(FEATURES, join(dir, 'timezones.sqlite'), 'test1')
    lookup = TimezoneLookup.open(join(dir, 'timezones.sqlite'))
  })

  afterAll(() => {
    lookup.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('records what it was built from', () => {
    expect(lookup.version).toBe('test1')
  })

  it('answers the polygon a point is in, holes and islands included', () => {
    expect(lookup.lookup(2, 2)?.timezone).toBe('Test/Mainland')
    expect(lookup.lookup(5, 5)?.timezone).toBe('Test/Island')
    expect(lookup.lookup(5, 8)?.timezone).toBe('Test/Mainland')
    expect(lookup.lookup(0.5, 20.5)?.timezone).toBe('Test/Split')
    expect(lookup.lookup(-9.5, -29.5)?.timezone).toBe('Test/Split')
  })

  it('reads the right band, on band boundaries too', () => {
    for (const lat of [-59.9, -0.25, 0, 0.25, 10, 33.75, 59.75])
      expect(lookup.lookup(lat, 70.5)?.timezone).toBe('Test/Tall')
    // The jagged edge: inside near the equator, outside near the poles at the same longitude.
    expect(lookup.lookup(0, 71.4)?.timezone).toBe('Test/Tall')
    expect(lookup.lookup(55, 71.4)).toBeNull()
  })

  it('marks open water as nautical', () => {
    expect(lookup.lookup(45, 45)).toEqual({ timezone: 'Etc/GMT-3', nautical: true })
    expect(isNauticalZone('Etc/GMT')).toBe(true)
    expect(isNauticalZone('Etc/GMT+12')).toBe(true)
    expect(isNauticalZone('Europe/Berlin')).toBe(false)
    expect(isNauticalZone('Etc/UTC')).toBe(false)
  })

  it('answers nothing where no polygon is', () => {
    expect(lookup.lookup(-80, -170)).toBeNull()
  })

  it('stores each band as runs of consecutive vertices', () => {
    const bands = bandChains([box(0, 0, 1, 1)])
    // The square spans bands 0 to 4 (0.25° each); its sides cross every band.
    expect([...bands.keys()].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4])
    const blob = encodeChains(bands.get(2)!)
    expect(crossesOddly(blob, microdegrees(0.5), microdegrees(0.6))).toBe(true)
    expect(crossesOddly(blob, microdegrees(1.5), microdegrees(0.6))).toBe(false)
    // A blob inside a larger buffer still decodes.
    const shifted = new Uint8Array(blob.length + 1)
    shifted.set(blob, 1)
    expect(crossesOddly(shifted.subarray(1), microdegrees(0.5), microdegrees(0.6))).toBe(true)
  })

  it('refuses a file that is not a timezone index', () => {
    expect(() => TimezoneLookup.open(join(dir, 'missing.sqlite'))).toThrow()
  })
})

describe('zone offsets', () => {
  it('follows a daylight-saving change on both sides', () => {
    expect(zoneOffset('America/New_York', new Date('2026-03-08T06:59:59Z'))).toEqual({ utcOffsetSeconds: -18000, dst: false, abbreviation: 'EST' })
    expect(zoneOffset('America/New_York', new Date('2026-03-08T07:00:00Z'))).toEqual({ utcOffsetSeconds: -14400, dst: true, abbreviation: 'EDT' })
    // Southern hemisphere: Sydney leaves daylight time at 03:00 AEDT on 5 April 2026, 16:00 UTC the day before.
    expect(zoneOffset('Australia/Sydney', new Date('2026-04-04T15:59:59Z'))).toEqual({ utcOffsetSeconds: 39600, dst: true, abbreviation: 'AEDT' })
    expect(zoneOffset('Australia/Sydney', new Date('2026-04-04T16:00:00Z'))).toEqual({ utcOffsetSeconds: 36000, dst: false, abbreviation: 'AEST' })
    expect(zoneOffset('Europe/Berlin', new Date('2026-07-01T00:00:00Z'))).toEqual({ utcOffsetSeconds: 7200, dst: true, abbreviation: 'CEST' })
  })

  it('handles zones without daylight time, half hours and open water', () => {
    expect(zoneOffset('Asia/Kolkata', new Date('2026-06-01T00:00:00Z'))).toEqual({ utcOffsetSeconds: 19800, dst: false, abbreviation: 'IST' })
    expect(zoneOffset('America/Phoenix', new Date('2026-07-01T00:00:00Z'))).toMatchObject({ utcOffsetSeconds: -25200, dst: false })
    expect(zoneOffset('Asia/Kathmandu', new Date('2026-01-01T00:00:00Z'))).toEqual({ utcOffsetSeconds: 20700, dst: false, abbreviation: '+0545' })
    expect(zoneOffset('Etc/GMT+5', new Date('2026-06-01T00:00:00Z'))).toEqual({ utcOffsetSeconds: -18000, dst: false, abbreviation: '-05' })
    expect(zoneOffset('Europe/London', new Date('2026-01-15T12:00:00Z')).abbreviation).toBe('GMT')
    expect(zoneOffset('Europe/London', new Date('2026-07-15T12:00:00Z'))).toEqual({ utcOffsetSeconds: 3600, dst: true, abbreviation: 'BST' })
  })

  it('writes numeric abbreviations as the tz database does', () => {
    expect(numericAbbreviation(0)).toBe('GMT')
    expect(numericAbbreviation(-10800)).toBe('-03')
    expect(numericAbbreviation(-12600)).toBe('-0330')
    expect(numericAbbreviation(45900)).toBe('+1245')
  })

  it('says when the runtime does not know a zone', () => {
    expect(knownTimeZone('Europe/Paris')).toBe(true)
    expect(knownTimeZone('Mars/Olympus_Mons')).toBe(false)
    expect(() => zoneOffset('Mars/Olympus_Mons', new Date())).toThrow(RangeError)
  })
})

describe('the at parameter', () => {
  const now = Date.parse('2026-12-07T12:00:00Z')

  it('is now by default, else an ISO date-time with a zone or Unix seconds', () => {
    expect(parseAt(undefined, now).toISOString()).toBe('2026-12-07T12:00:00.000Z')
    expect(parseAt('2026-03-08T07:00:00Z', now).toISOString()).toBe('2026-03-08T07:00:00.000Z')
    expect(parseAt('2026-03-08T02:00:00-05:00', now).toISOString()).toBe('2026-03-08T07:00:00.000Z')
    expect(parseAt('1772953200', now).toISOString()).toBe('2026-03-08T07:00:00.000Z')
  })

  it('refuses anything else as invalid_parameter', () => {
    for (const bad of ['2026-03-08', '2026-03-08T07:00:00', 'yesterday', '1e9', '2026-02-30T00:00:00Z', '2026-03-08T24:00:00Z', '99999999999'])
      expect(() => parseAt(bad, now)).toThrow(expect.objectContaining({ code: 'invalid_parameter', param: 'at' }))
  })
})

/**
 * Against the real boundaries, when an index has been built locally
 * (`buddy maps:timezones --out <dir>`, then MAPS_TIMEZONE_INDEX=<dir>/timezones.sqlite).
 */
const REAL_INDEX = process.env.MAPS_TIMEZONE_INDEX
describe.skipIf(!REAL_INDEX || !existsSync(REAL_INDEX))('real timezone boundaries', () => {
  it('answers known points, near borders included', () => {
    const real = TimezoneLookup.open(REAL_INDEX!)
    const points: Array<[number, number, string]> = [
      [40.7128, -74.006, 'America/New_York'],
      [41.8781, -87.6298, 'America/Chicago'],
      [33.4484, -112.074, 'America/Phoenix'],
      [36.1699, -115.1398, 'America/Los_Angeles'],
      [31.7619, -106.485, 'America/Denver'], // El Paso
      [31.6904, -106.4245, 'America/Ciudad_Juarez'], // across the Rio Grande
      [32.5427, -117.0293, 'America/Los_Angeles'], // San Ysidro
      [32.5149, -117.0382, 'America/Tijuana'], // across the border
      [42.3314, -83.0458, 'America/Detroit'],
      [42.3149, -83.0364, 'America/Toronto'], // Windsor
      [47.5896, 7.5903, 'Europe/Zurich'], // Basel
      [47.5947, 7.6106, 'Europe/Berlin'], // Weil am Rhein
      [51.5074, -0.1278, 'Europe/London'],
      [-33.8688, 151.2093, 'Australia/Sydney'],
      [28.6139, 77.209, 'Asia/Kolkata'],
      [0, -150, 'Etc/GMT+10'],
      [30, -40, 'Etc/GMT+3'],
    ]
    try {
      for (const [lat, lng, timezone] of points)
        expect([lat, lng, real.lookup(lat, lng)?.timezone]).toEqual([lat, lng, timezone])
    }
    finally {
      real.close()
    }
  })
})
