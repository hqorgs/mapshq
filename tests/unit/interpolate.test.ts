import type { LatLng } from '../../app/Search/StreetIndex'
import type { HouseNumberEntry } from '../../app/Search/tier2/codec'
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { streetId } from '../../app/Data/StreetKey'
import { AddressStore } from '../../app/Search/AddressStore'
import { DEFAULT_MAX_INTERPOLATION_GAP_METERS, resolveHouseNumber } from '../../app/Search/resolveHouseNumber'
import { haversineMeters } from '../../app/Search/StreetIndex'
import { buildAddressStore, populateStreetGeometry } from '../../app/Search/tier2/build'
import { fromDegrees, Tier2FormatError } from '../../app/Search/tier2/codec'
import {
  clampToBbox,
  decodePolyline,
  encodePolyline,
  interpolateHouseNumber,
  pointAtDistance,
  projectOntoPolyline,
} from '../../app/Search/tier2/Interpolate'

function entry(number: number, lat: number, lng: number, extra: Partial<HouseNumberEntry> = {}): HouseNumberEntry {
  return {
    number,
    suffix: '',
    houseNumber: String(number),
    latE6: fromDegrees(lat),
    lngE6: fromDegrees(lng),
    placement: 'rooftop',
    sourceId: 0,
    source: 'overture',
    isAddress: true,
    ...extra,
  }
}

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mapshq-interp-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length)
    rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('house-number interpolation (#146)', () => {
  describe('polyline codec', () => {
    it('round-trips a street centreline to 1e-6 degree precision', () => {
      const line: LatLng[] = [
        { lat: 48.856614, lng: 2.352222 },
        { lat: 48.857123, lng: 2.353456 },
        { lat: 48.858001, lng: 2.352890 },
        { lat: 48.858950, lng: 2.351900 },
      ]
      const blob = encodePolyline(line)
      const decoded = decodePolyline(blob)
      expect(decoded).toHaveLength(line.length)
      for (let i = 0; i < line.length; i++) {
        expect(decoded[i]!.lat).toBeCloseTo(line[i]!.lat, 6)
        expect(decoded[i]!.lng).toBeCloseTo(line[i]!.lng, 6)
      }
    })

    it('rejects malformed or corrupt geometry blobs with Tier2FormatError', () => {
      expect(() => encodePolyline([{ lat: 0, lng: 0 }])).toThrow(Tier2FormatError)
      expect(() => encodePolyline([{ lat: 95, lng: 0 }, { lat: 0, lng: 0 }])).toThrow(Tier2FormatError)
      expect(() => decodePolyline(new Uint8Array([1]))).toThrow(Tier2FormatError)
      expect(() => decodePolyline(new Uint8Array([99, 2, 0, 0, 0, 0]))).toThrow(Tier2FormatError)
      const valid = encodePolyline([{ lat: 10, lng: 20 }, { lat: 10.001, lng: 20.001 }])
      const withTrailing = new Uint8Array(valid.length + 1)
      withTrailing.set(valid)
      withTrailing[valid.length] = 0x42
      expect(() => decodePolyline(withTrailing)).toThrow(Tier2FormatError)
      expect(() => decodePolyline(valid.subarray(0, valid.length - 1))).toThrow(Tier2FormatError)
    })
  })

  describe('curved street geometry placement', () => {
    // 90-degree L-shaped street: goes north ~111 m, then east ~111 m.
    const corner: LatLng[] = [
      { lat: 40.0000, lng: -74.0000 },
      { lat: 40.0010, lng: -74.0000 },
      { lat: 40.0010, lng: -73.9987 },
    ]

    it('places the midpoint along the road bend rather than cutting across the chord', () => {
      const below = entry(10, 40.0000, -74.0000)
      const above = entry(20, 40.0010, -73.9987)
      const trueCorner: LatLng = { lat: 40.0010, lng: -74.0000 }

      const onCurve = interpolateHouseNumber({
        number: 15,
        below,
        above,
        geometry: corner,
        maxGapMeters: 300,
      })
      // Odd number 15 cannot interpolate between even 10 and 20!
      expect(onCurve).toBeNull()

      const evenMid = interpolateHouseNumber({
        number: 14,
        below,
        above,
        geometry: corner,
        maxGapMeters: 300,
      })
      expect(evenMid).not.toBeNull()
      expect(evenMid!.confidence).toBe('interpolated')
      expect(evenMid!.accuracy).toBe('interpolated')
      expect(evenMid!.method).toBe('neighbours')
      expect(evenMid!.usedGeometry).toBe(true)

      const straight = interpolateHouseNumber({
        number: 14,
        below,
        above,
        maxGapMeters: 300,
      })
      expect(straight!.usedGeometry).toBe(false)

      // Number 14 is 40% along the ~222 m L-bend (~89 m north from start, still on the vertical leg).
      // Straight-line chord pulls it east by ~44 m off the street.
      expect(Math.abs(evenMid!.location.lng - (-74.0000))).toBeLessThan(1e-5)
      expect(haversineMeters(evenMid!.location, trueCorner)).toBeLessThan(30)
      expect(haversineMeters(straight!.location, evenMid!.location)).toBeGreaterThan(35)
    })

    it('follows a range\'s own line where the centreline stops short of it', () => {
      // The centreline ends at the corner's east leg; the block runs on for another 170 m.
      const range = { ...entry(100, 40.0010, -73.9985), placement: 'range' as const, range: { end: 198, parity: 'even' as const, endLatE6: 40_001_000, endLngE6: -73_996_500 } }
      const placed = interpolateHouseNumber({ number: 150, range, geometry: corner, streetBbox: [-74, 40, -73.9987, 40.001], maxGapMeters: 300 })
      expect(placed).toMatchObject({ accuracy: 'range', usedGeometry: false })
      expect(placed!.location.lng).toBeCloseTo(-73.99748, 4)

      // A block on the centreline still follows it.
      const onLine = { ...range, latE6: 40_001_000, lngE6: -74_000_000, range: { ...range.range, endLngE6: -73_998_700 } }
      expect(interpolateHouseNumber({ number: 150, range: onLine, geometry: corner, maxGapMeters: 300 })).toMatchObject({ usedGeometry: true })
    })

    it('projects and samples points along polylines accurately', () => {
      const proj = projectOntoPolyline({ lat: 40.0010, lng: -74.0000 }, corner)
      expect(proj.offsetMeters).toBeLessThan(0.5)
      const sampled = pointAtDistance(corner, proj.distanceAlongMeters)
      expect(sampled.lat).toBeCloseTo(40.0010, 5)
      expect(sampled.lng).toBeCloseTo(-74.0000, 5)
    })
  })

  describe('guardrails: parity, gaps, one-sided streets, locality boundary, bbox', () => {
    it('refuses to mix parities', () => {
      const below = entry(11, 40.0, -74.0)
      const above = entry(15, 40.001, -74.0)
      expect(interpolateHouseNumber({ number: 12, below, above, maxGapMeters: 300 })).toBeNull()
    })

    it('refuses one-sided streets with only a single neighbour', () => {
      const below = entry(10, 40.0, -74.0)
      const above = entry(20, 40.001, -74.0)
      expect(interpolateHouseNumber({ number: 14, below, maxGapMeters: 300 })).toBeNull()
      expect(interpolateHouseNumber({ number: 14, above, maxGapMeters: 300 })).toBeNull()
    })

    it('refuses gaps wider than maxGapMeters (both haversine and along polyline)', () => {
      const below = entry(10, 40.0, -74.0)
      const above = entry(20, 40.004, -74.0) // ~445 m
      expect(interpolateHouseNumber({ number: 14, below, above, maxGapMeters: 300 })).toBeNull()
      expect(interpolateHouseNumber({ number: 14, below, above, maxGapMeters: 500 })).not.toBeNull()

      // Switchback geometry longer than maxGapMeters even though chord is short.
      const switchback: LatLng[] = [
        { lat: 40.0000, lng: -74.0000 },
        { lat: 40.0020, lng: -74.0000 },
        { lat: 40.0020, lng: -73.9990 },
        { lat: 40.0000, lng: -73.9990 },
      ]
      const a = entry(10, 40.0000, -74.0000)
      const b = entry(20, 40.0000, -73.9990) // chord ~85 m, polyline ~530 m
      expect(interpolateHouseNumber({ number: 14, below: a, above: b, geometry: switchback, maxGapMeters: 300 })).toBeNull()
    })

    it('goes between houses farther apart only up to their own limit, in one postcode, and after a covering range (#416)', () => {
      const below = entry(10, 40.0, -74.0)
      const above = entry(20, 40.004, -74.0) // ~445 m
      const limits = { maxGapMeters: 300, maxNeighbourGapMeters: 600 }
      expect(interpolateHouseNumber({ number: 14, below, above, ...limits })).toMatchObject({ method: 'neighbours', accuracy: 'interpolated', confidence: 'interpolated' })
      expect(interpolateHouseNumber({ number: 14, below, above: entry(20, 40.006, -74.0), ...limits })).toBeNull() // ~667 m
      expect(interpolateHouseNumber({ number: 14, below: { ...below, postcode: '10001' }, above: { ...above, postcode: '10002' }, ...limits })).toBeNull()
      // A limit below the general one takes nothing away.
      expect(interpolateHouseNumber({ number: 14, below, above: entry(20, 40.002, -74.0), maxGapMeters: 300, maxNeighbourGapMeters: 100 })).not.toBeNull()
      const range = entry(12, 40.0010, -74.0, { placement: 'range', source: 'us-tiger', range: { end: 18, parity: 'even', endLatE6: fromDegrees(40.0020), endLngE6: fromDegrees(-74.0) } })
      expect(interpolateHouseNumber({ number: 14, below, above, range, ...limits })!.method).toBe('range')
      // The range keeps the general limit.
      const long = entry(12, 40.0, -74.0, { placement: 'range', source: 'us-tiger', range: { end: 18, parity: 'even', endLatE6: fromDegrees(40.004), endLngE6: fromDegrees(-74.0) } })
      expect(interpolateHouseNumber({ number: 14, range: long, ...limits })).toBeNull()
    })

    it('refuses to interpolate across a locality boundary', () => {
      const below = entry(10, 40.0, -74.0)
      const above = entry(20, 40.001, -74.0)
      expect(interpolateHouseNumber({
        number: 14,
        below,
        above,
        belowLocality: 'Springfield',
        aboveLocality: 'Shelbyville',
        maxGapMeters: 300,
      })).toBeNull()
    })

    it('clamps interpolated points inside the street bounding box', () => {
      const bbox: [number, number, number, number] = [-74.0005, 40.0000, -73.9995, 40.0010]
      const clamped = clampToBbox({ lat: 40.0020, lng: -73.9980 }, bbox)
      expect(clamped).toEqual({ lat: 40.0010, lng: -73.9995 })

      const range = entry(100, 40.0000, -74.0000, {
        placement: 'range',
        source: 'us-tiger',
        range: { end: 120, parity: 'even', endLatE6: fromDegrees(40.0010), endLngE6: fromDegrees(-74.0000) },
      })
      const placed = interpolateHouseNumber({
        number: 110,
        range,
        streetBbox: bbox,
        side: 'right',
        sideOffsetMeters: 500, // exaggerated offset must still be clamped inside streetBbox
        maxGapMeters: 300,
      })
      expect(placed).not.toBeNull()
      expect(placed!.confidence).toBe('interpolated')
      expect(placed!.accuracy).toBe('range')
      expect(placed!.location.lng).toBeLessThanOrEqual(bbox[2])
      expect(placed!.location.lng).toBeGreaterThanOrEqual(bbox[0])
      expect(placed!.location.lat).toBeLessThanOrEqual(bbox[3])
      expect(placed!.location.lat).toBeGreaterThanOrEqual(bbox[1])
    })
  })

  describe('range interpolation and side offset', () => {
    it('offsets left and right sides perpendicular to the street direction', () => {
      // Street runs due north from (40.0, -74.0) to (40.001, -74.0): right is east (+lng), left is west (-lng).
      const line: LatLng[] = [
        { lat: 40.0000, lng: -74.0000 },
        { lat: 40.0010, lng: -74.0000 },
      ]
      const range = entry(100, 40.0000, -74.0000, {
        placement: 'range',
        source: 'us-tiger',
        range: { end: 200, parity: 'all', endLatE6: fromDegrees(40.0010), endLngE6: fromDegrees(-74.0000) },
      })
      const right = interpolateHouseNumber({ number: 150, range, geometry: line, side: 'right', sideOffsetMeters: 10, maxGapMeters: 300 })!
      const left = interpolateHouseNumber({ number: 150, range, geometry: line, side: 'left', sideOffsetMeters: 10, maxGapMeters: 300 })!

      expect(right.confidence).toBe('interpolated')
      expect(right.accuracy).toBe('range')
      expect(right.location.lng).toBeGreaterThan(-74.0000)
      expect(left.location.lng).toBeLessThan(-74.0000)
      expect(haversineMeters(left.location, right.location)).toBeCloseTo(20, 0)
    })

    it('prefers same-parity neighbours over a covering range', () => {
      const below = entry(100, 40.0000, -74.0000)
      const above = entry(120, 40.0008, -74.0000)
      const range = entry(100, 40.0000, -74.0000, {
        placement: 'range',
        source: 'us-tiger',
        range: { end: 200, parity: 'even', endLatE6: fromDegrees(40.0010), endLngE6: fromDegrees(-74.0000) },
      })
      const result = interpolateHouseNumber({ number: 110, below, above, range, maxGapMeters: 300 })!
      expect(result.method).toBe('neighbours')
      expect(result.accuracy).toBe('interpolated')
      expect(result.confidence).toBe('interpolated')
    })
  })

  describe('Tier 2 geometry table + AddressStore worker integration', () => {
    it('stores street geometry in Tier 2 and returns it for interpolation when exact hit is absent', async () => {
      const dir = tempDir()
      const sid = streetId({ country: 'US', region: 'NY', locality: 'Albany', street: 'Bend Rd' })
      const shard = await buildAddressStore(
        [{
          id: sid,
          addresses: [
            { houseNumber: '10', latE6: fromDegrees(42.6500), lngE6: fromDegrees(-73.7500), source: 'us-tiger', placement: 'rooftop' },
            { houseNumber: '20', latE6: fromDegrees(42.6510), lngE6: fromDegrees(-73.7487), source: 'us-tiger', placement: 'rooftop' },
          ],
        }],
        { outDir: dir, shard: 'us', release: '2026-12-01.0' },
      )
      const corner: LatLng[] = [
        { lat: 42.6500, lng: -73.7500 },
        { lat: 42.6510, lng: -73.7500 },
        { lat: 42.6510, lng: -73.7487 },
      ]
      const resGeo = await populateStreetGeometry(shard.path, [{ streetId: sid, points: corner }])
      expect(resGeo.geometries).toBe(1)

      const store = await AddressStore.open({ path: dir, workers: 1 })
      try {
        const res = await store.lookupStreets([{ id: sid, country: 'US' }], { houseNumbers: '14' })
        expect(res.status).toBe('ok')
        if (res.status !== 'ok') throw new Error('expected ok lookup')
        expect(res.streets).toHaveLength(1)
        expect(res.streets[0]!.geometry).toHaveLength(3)
        const resolved = resolveHouseNumber({
          match: res.streets[0]!.match,
          houseNumber: '14',
          street: { lat: 42.6505, lng: -73.7495 },
          geometry: res.streets[0]!.geometry,
          streetBbox: [-73.7501, 42.6499, -73.7486, 42.6511],
          maxInterpolationGapMeters: DEFAULT_MAX_INTERPOLATION_GAP_METERS,
        })
        expect(resolved.confidence).toBe('interpolated')
        expect(resolved.accuracy).toBe('interpolated')
        expect(resolved.location).not.toBeNull()
        // Stays on the north-south leg of the corner rather than drifting east across the chord.
        expect(Math.abs(resolved.location!.lng - (-73.7500))).toBeLessThan(1e-5)
      }
      finally {
        await store.close()
      }
    })
  })
})
