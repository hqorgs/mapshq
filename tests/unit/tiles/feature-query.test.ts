import type { DecodedTile, GridPoint, PreparedTile, QueriedTile, TilequeryOptions } from '../../../app/Tiles/FeatureQuery'
import { describe, expect, it } from 'bun:test'
import { gunzipSync } from 'node:zlib'
import { decodeVectorTile } from 'ts-maps/mvt'
import {
  insideRings,
  lngLatOf,
  metresPerWorldUnit,
  nearestPoint,
  prepareTile,
  queryTiles,
  tilesAround,
  worldPosition,
} from '../../../app/Tiles/FeatureQuery'

/**
 * Tilequery geometry (#168): tiles reached by a radius, point-in-polygon,
 * nearest points and metre distances, filters and deduplication, against
 * hand-made tiles and one real planet tile (tests/fixtures/tiles/README.md).
 */

const EXTENT = 4096
const Z = 14
const N = 2 ** Z

interface FakeFeature {
  id?: number
  type: 1 | 2 | 3
  properties: Record<string, string | number | boolean | null>
  geometry: GridPoint[][]
}

function tile(layers: Record<string, FakeFeature[]>): PreparedTile {
  const decoded: DecodedTile = { layers: {} }
  for (const [name, features] of Object.entries(layers)) {
    decoded.layers[name] = {
      extent: EXTENT,
      length: features.length,
      feature: i => ({ ...features[i]!, loadGeometry: () => features[i]!.geometry }),
    }
  }
  return prepareTile(decoded)
}

const square = (x0: number, y0: number, x1: number, y1: number): GridPoint[] =>
  [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }]
const flat = (points: GridPoint[]): Int32Array => Int32Array.from(points.flatMap(p => [p.x, p.y]))

/** The longitude and latitude of a grid position in tile (x, y) at zoom 14. */
function at(x: number, y: number, gx: number, gy: number): [number, number] {
  return lngLatOf((x + gx / EXTENT) / N, (y + gy / EXTENT) / N)
}

/** Great-circle distance, for checking the grid's metres. */
function haversine([lng1, lat1]: [number, number], [lng2, lat2]: [number, number]): number {
  const r = 6_371_008.8
  const rad = Math.PI / 180
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lng2 - lng1) * rad / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(a))
}

const defaults: TilequeryOptions = { radius: 0, limit: 5, dedupe: true }
const TX = 2627
const TY = 6331

describe('projection', () => {
  it('goes to the Mercator square and back', () => {
    for (const [lng, lat] of [[0, 0], [-122.2585, 37.8025], [151.2093, -33.8688], [179.999, 84.9]] as const) {
      const w = worldPosition(lng, lat)
      const [lng2, lat2] = lngLatOf(w.x, w.y)
      expect(lng2).toBeCloseTo(lng, 6)
      expect(lat2).toBeCloseTo(lat, 6)
    }
  })

  it('shrinks a world unit with latitude', () => {
    expect(metresPerWorldUnit(0)).toBeCloseTo(40_075_016.686, 0)
    expect(metresPerWorldUnit(60)).toBeCloseTo(40_075_016.686 / 2, 0)
  })
})

describe('tilesAround', () => {
  it('reads one tile for radius 0, the point\'s own', () => {
    const [lng, lat] = at(TX, TY, 2000, 2000)
    expect(tilesAround(lng, lat, Z, 0)).toEqual([{ z: Z, x: TX, y: TY, fetchX: TX }])
  })

  it('adds the neighbours a radius reaches, own tile first', () => {
    // 20 grid units from the west edge is about 4 m here; 50 m reaches across.
    const [lng, lat] = at(TX, TY, 20, 2000)
    const tiles = tilesAround(lng, lat, Z, 50)
    expect(tiles[0]).toEqual({ z: Z, x: TX, y: TY, fetchX: TX })
    expect(tiles.map(t => `${t.x}/${t.y}`).sort()).toEqual([`${TX - 1}/${TY}`, `${TX}/${TY}`])
  })

  it('reaches a corner\'s three neighbours', () => {
    const [lng, lat] = at(TX, TY, 10, 10)
    expect(tilesAround(lng, lat, Z, 50)).toHaveLength(4)
  })

  it('wraps across the antimeridian, keeping the grid continuous', () => {
    const [lng, lat] = at(0, TY, 10, 2000)
    const west = tilesAround(lng, lat, Z, 50).find(t => t.x === -1)
    expect(west).toEqual({ z: Z, x: -1, y: TY, fetchX: N - 1 })
  })

  it('never reads past the poles', () => {
    const tiles = tilesAround(0, 85.05, Z, 1000)
    expect(tiles.every(t => t.y >= 0)).toBe(true)
  })
})

describe('geometry', () => {
  it('tests holes and separate outer rings by even-odd', () => {
    const rings = [square(0, 0, 100, 100), square(25, 25, 75, 75), square(200, 0, 300, 100)].map(flat)
    expect(insideRings(rings, 10, 10)).toBe(true)
    expect(insideRings(rings, 50, 50)).toBe(false)
    expect(insideRings(rings, 250, 50)).toBe(true)
    expect(insideRings(rings, 150, 50)).toBe(false)
  })

  it('finds the nearest point on a line, inside a segment or at an end', () => {
    const line = { geometry: 'linestring' as const, parts: [Int32Array.of(0, 0, 100, 0)] }
    expect(nearestPoint(line, 40, 30)).toEqual({ x: 40, y: 0, distance: 30 })
    expect(nearestPoint(line, 130, 40)).toEqual({ x: 100, y: 0, distance: 50 })
  })

  it('answers the query point itself inside a polygon, and the nearest edge outside', () => {
    const polygon = { geometry: 'polygon' as const, parts: [flat(square(0, 0, 100, 100))] }
    expect(nearestPoint(polygon, 50, 50)).toEqual({ x: 50, y: 50, distance: 0 })
    expect(nearestPoint(polygon, 50, 130)).toEqual({ x: 50, y: 100, distance: 30 })
  })
})

describe('queryTiles', () => {
  const own = (t: PreparedTile): QueriedTile => ({ address: { z: Z, x: TX, y: TY, fetchX: TX }, tile: t })
  const sample = tile({
    water: [{ id: 1, type: 3, properties: { class: 'lake' }, geometry: [square(1000, 1000, 3000, 3000)] }],
    transportation: [{ id: 2, type: 2, properties: { class: 'primary' }, geometry: [[{ x: 0, y: 3100 }, { x: 4096, y: 3100 }]] }],
    poi: [{ id: 3, type: 1, properties: { name: 'Kiosk' }, geometry: [[{ x: 2000, y: 3050 }]] }],
  })

  it('returns a polygon holding the point at distance zero, and nothing else at radius 0', () => {
    const [lng, lat] = at(TX, TY, 2000, 2000)
    const features = queryTiles(lng, lat, [own(sample)], defaults)
    expect(features).toHaveLength(1)
    expect(features[0]!.properties).toEqual({ class: 'lake', tilequery: { distance: 0, geometry: 'polygon', layer: 'water' } })
    expect(features[0]!.geometry).toEqual({ type: 'Point', coordinates: [lng, lat] })
    expect(features[0]!.id).toBe(1)
  })

  it('measures metres that agree with the great circle, nearest first', () => {
    const query = at(TX, TY, 2000, 3060)
    const features = queryTiles(query[0], query[1], [own(sample)], { ...defaults, radius: 100 })
    expect(features.map(f => f.properties.tilequery.layer)).toEqual(['poi', 'transportation', 'water'])
    for (const feature of features) {
      const expected = haversine(query, feature.geometry.coordinates)
      expect(Math.abs(feature.properties.tilequery.distance - expected)).toBeLessThan(Math.max(0.05, expected * 0.002))
    }
    // The road runs 40 grid units south of the query: about 19 m at this latitude.
    expect(features[1]!.properties.tilequery.distance).toBeCloseTo(40 * metresPerWorldUnit(query[1]) / (N * EXTENT), 1)
  })

  it('leaves out what lies beyond the radius', () => {
    const [lng, lat] = at(TX, TY, 2000, 3060)
    const features = queryTiles(lng, lat, [own(sample)], { ...defaults, radius: 5 })
    expect(features.map(f => f.properties.tilequery.layer)).toEqual(['poi'])
  })

  it('keeps only the layers and geometry types asked for', () => {
    const [lng, lat] = at(TX, TY, 2000, 3060)
    expect(queryTiles(lng, lat, [own(sample)], { ...defaults, radius: 100, layers: ['transportation'] }).map(f => f.properties.tilequery.layer)).toEqual(['transportation'])
    expect(queryTiles(lng, lat, [own(sample)], { ...defaults, radius: 100, geometry: ['polygon', 'point'] }).map(f => f.properties.tilequery.geometry)).toEqual(['point', 'polygon'])
  })

  it('stops at limit', () => {
    const [lng, lat] = at(TX, TY, 2000, 3060)
    expect(queryTiles(lng, lat, [own(sample)], { ...defaults, radius: 100, limit: 2 })).toHaveLength(2)
  })

  it('keeps the nearest copy of a feature two tiles share, or every copy without dedupe', () => {
    // A road along the tiles' shared edge: the west tile's buffered copy is clipped short.
    const east = tile({ transportation: [{ id: 9, type: 2, properties: { class: 'minor' }, geometry: [[{ x: -64, y: 0 }, { x: -64, y: 4096 }]] }] })
    const west = tile({ transportation: [{ id: 9, type: 2, properties: { class: 'minor' }, geometry: [[{ x: 4032, y: 2000 }, { x: 4032, y: 4096 }]] }] })
    const tiles: QueriedTile[] = [
      { address: { z: Z, x: TX, y: TY, fetchX: TX }, tile: east },
      { address: { z: Z, x: TX - 1, y: TY, fetchX: TX - 1 }, tile: west },
    ]
    const [lng, lat] = at(TX, TY, 10, 100)
    // The east copy is 74 grid units away (about 35 m), the west one about 900 m.
    const deduped = queryTiles(lng, lat, tiles, { ...defaults, radius: 1000 })
    expect(deduped).toHaveLength(1)
    expect(deduped[0]!.properties.tilequery.distance).toBeCloseTo(74 * metresPerWorldUnit(lat) / (N * EXTENT), 1)
    expect(queryTiles(lng, lat, tiles, { ...defaults, radius: 1000, dedupe: false })).toHaveLength(2)
  })

  it('estimates the memory a prepared tile holds', () => {
    // Two vertices of 8 bytes each and one property, plus fixed overheads.
    expect(tile({ poi: [{ type: 1, properties: { name: 'ab' }, geometry: [[{ x: 1, y: 2 }]] }] }).bytes).toBe(280 + 8 + 48 + 16 + 8 + 4)
  })

  it('tells features without ids apart by their properties', () => {
    const two = tile({ building: [
      { type: 3, properties: { render_height: 10 }, geometry: [square(100, 100, 200, 200)] },
      { type: 3, properties: { render_height: 20 }, geometry: [square(300, 100, 400, 200)] },
    ] })
    const [lng, lat] = at(TX, TY, 250, 150)
    expect(queryTiles(lng, lat, [own(two)], { ...defaults, radius: 100 })).toHaveLength(2)
  })
})

describe('a real planet tile', async () => {
  const bytes = gunzipSync(await Bun.file(new URL('../../fixtures/tiles/oakland-14-2627-6331.pbf.gz', import.meta.url)).bytes())
  const real = prepareTile(decodeVectorTile(new Uint8Array(bytes)))
  const tiles = (lng: number, lat: number, radius: number): QueriedTile[] =>
    tilesAround(lng, lat, Z, radius).filter(a => a.x === TX && a.y === TY).map(address => ({ address, tile: real }))

  it('puts a point in Lake Merritt in a water lake at distance zero', () => {
    const features = queryTiles(-122.2585, 37.8025, tiles(-122.2585, 37.8025, 0), defaults)
    expect(features[0]!.properties).toMatchObject({ class: 'lake', tilequery: { distance: 0, geometry: 'polygon', layer: 'water' } })
  })

  it('finds Lakeside Drive beside a point north of it, a few metres away', () => {
    const [lng, lat] = [-122.2621894, 37.8054156]
    const features = queryTiles(lng, lat, tiles(lng, lat, 25), { ...defaults, radius: 25, limit: 50, layers: ['transportation_name'] })
    const road = features.find(f => f.properties.name === 'Lakeside Drive')
    expect(road).toBeDefined()
    expect(road!.properties.tilequery.distance).toBeGreaterThan(0)
    expect(road!.properties.tilequery.distance).toBeLessThan(25)
    expect(features.every(f => f.properties.tilequery.layer === 'transportation_name')).toBe(true)
  })
})
