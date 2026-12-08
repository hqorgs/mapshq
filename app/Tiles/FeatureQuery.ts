/**
 * Tilequery geometry (#168): which features of decoded vector tiles lie at,
 * or within a radius of, a point, how far away each is, and the point on each
 * nearest the query.
 *
 * Everything is measured in a tile's own integer grid. Web Mercator is
 * conformal, so near the query point one grid unit is the same length in
 * every direction: the circumference at the point's latitude divided by the
 * number of grid units around the world (`2^z × extent`). Distances are exact
 * to well under a metre at the radii tilequery allows (config
 * `tiles.query.maxRadius`), without projecting a single vertex.
 *
 * Tiles carry a buffer of geometry from their neighbours, and polygons and
 * lines are clipped at its edge. Clipping only takes geometry away, so a
 * clipped feature is never nearer than the real one; every tile the radius
 * reaches is queried (`tilesAround`), and the nearest copy of each feature
 * wins (`dedupe`), which gives the real distance.
 */

/** Equatorial circumference of the WGS 84 ellipsoid, in metres, as Web Mercator uses it. */
export const EARTH_CIRCUMFERENCE = 40_075_016.686
/** Web Mercator's latitude limit. */
export const MAX_LATITUDE = 85.051_128_779_806_59

export type QueryGeometry = 'point' | 'linestring' | 'polygon'
export const QUERY_GEOMETRIES: readonly QueryGeometry[] = ['point', 'linestring', 'polygon']

/** Vector tile geometry types (MVT spec 4.3.4): 1 point, 2 line, 3 polygon. */
const GEOMETRY_OF: Record<number, QueryGeometry | undefined> = { 1: 'point', 2: 'linestring', 3: 'polygon' }

export interface GridPoint {
  x: number
  y: number
}

/** One feature of a decoded tile, as ts-maps/mvt gives it. */
export interface DecodedFeature {
  id?: number
  type: number
  properties: Record<string, string | number | boolean | null>
  loadGeometry: () => GridPoint[][]
}

export interface DecodedLayer {
  extent: number
  length: number
  feature: (i: number) => DecodedFeature
}

export interface DecodedTile {
  layers: Record<string, DecodedLayer>
}

/** A feature with its geometry read once, kept with the decoded tile. */
export interface PreparedFeature {
  id?: number
  geometry: QueryGeometry
  properties: Record<string, string | number | boolean | null>
  /**
   * Points, lines or rings, in grid units, each as `x0, y0, x1, y1, …`:
   * vector tile coordinates are integers, and a flat typed array costs 8
   * bytes a vertex where an `{ x, y }` object costs several times that.
   */
  parts: Int32Array[]
  /** `[minX, minY, maxX, maxY]` over every part. */
  box: [number, number, number, number]
}

export interface PreparedLayer {
  name: string
  extent: number
  features: PreparedFeature[]
}

export interface PreparedTile {
  layers: PreparedLayer[]
  /** Estimated memory the prepared tile holds: geometry, properties and per-feature overhead. */
  bytes: number
}

/**
 * Rough cost of one prepared feature's object, box, part array headers and
 * properties object, calibrated against the JavaScriptCore heap: a dense
 * city tile (Oakland, 14/2627/6331, 254 KB encoded, 4,600 features) is
 * estimated within a few percent of the 2.97 MB it measures.
 */
const FEATURE_OVERHEAD_BYTES = 280

/** Read every feature's geometry once; features of unknown type, or with no geometry, are left out. */
export function prepareTile(tile: DecodedTile): PreparedTile {
  const layers: PreparedLayer[] = []
  let bytes = 0
  for (const [name, layer] of Object.entries(tile.layers)) {
    const features: PreparedFeature[] = []
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i)
      const geometry = GEOMETRY_OF[feature.type]
      if (!geometry)
        continue
      const parts = feature.loadGeometry().filter(part => part.length > 0).map(flatten)
      if (parts.length === 0)
        continue
      features.push({ id: feature.id, geometry, properties: feature.properties, parts, box: boxOf(parts) })
      bytes += FEATURE_OVERHEAD_BYTES + parts.reduce((n, part) => n + part.byteLength + 48, 0) + propertyBytes(feature.properties)
    }
    layers.push({ name, extent: layer.extent, features })
  }
  return { layers, bytes }
}

function flatten(part: GridPoint[]): Int32Array {
  const flat = new Int32Array(part.length * 2)
  for (let i = 0; i < part.length; i++) {
    flat[i * 2] = part[i]!.x
    flat[i * 2 + 1] = part[i]!.y
  }
  return flat
}

function propertyBytes(properties: Record<string, unknown>): number {
  let n = 0
  for (const key in properties) {
    const value = properties[key]
    n += 16 + key.length * 2 + (typeof value === 'string' ? value.length * 2 : 8)
  }
  return n
}

function boxOf(parts: Int32Array[]): [number, number, number, number] {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 2) {
      const x = part[i]!
      const y = part[i + 1]!
      if (x < minX)
        minX = x
      if (y < minY)
        minY = y
      if (x > maxX)
        maxX = x
      if (y > maxY)
        maxY = y
    }
  }
  return [minX, minY, maxX, maxY]
}

/** A point's position on the Web Mercator square, both axes 0 to 1, `y` down. */
export function worldPosition(lng: number, lat: number): { x: number, y: number } {
  const clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat))
  const sin = Math.sin(clamped * Math.PI / 180)
  return {
    x: (lng + 180) / 360,
    y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI),
  }
}

/** Back from the Mercator square to longitude and latitude, rounded to 7 decimals (about a centimetre). */
export function lngLatOf(x: number, y: number): [number, number] {
  const lng = x * 360 - 180
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI
  return [round(wrapLongitude(lng), 7), round(lat, 7)]
}

function wrapLongitude(lng: number): number {
  return lng < -180 || lng > 180 ? ((lng + 180) % 360 + 360) % 360 - 180 : lng
}

/** Metres along the ground per unit of the Mercator square, at a latitude. */
export function metresPerWorldUnit(lat: number): number {
  return EARTH_CIRCUMFERENCE * Math.cos(Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat)) * Math.PI / 180)
}

/**
 * A tile the query reaches. `x` is unwrapped (it may be -1, or `2^z`, beside
 * the antimeridian), so the query point stays in one continuous grid;
 * `fetchX` is the tile to read.
 */
export interface TileAddress {
  z: number
  x: number
  y: number
  fetchX: number
}

/** Every tile at `z` that a circle of `radius` metres around the point touches, the point's own first. */
export function tilesAround(lng: number, lat: number, z: number, radius: number): TileAddress[] {
  const n = 2 ** z
  const world = worldPosition(lng, lat)
  const reach = radius / metresPerWorldUnit(lat)
  const own = { x: Math.min(n - 1, Math.floor(world.x * n)), y: Math.min(n - 1, Math.floor(world.y * n)) }
  const minX = Math.floor((world.x - reach) * n)
  const maxX = Math.floor((world.x + reach) * n)
  const minY = Math.max(0, Math.floor((world.y - reach) * n))
  const maxY = Math.min(n - 1, Math.floor((world.y + reach) * n))

  const tiles: TileAddress[] = [{ z, x: own.x, y: own.y, fetchX: own.x }]
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (x === own.x && y === own.y)
        continue
      // Wider than the world only at the poles; never read a tile twice.
      if (maxX - minX + 1 > n && (x < 0 || x >= n))
        continue
      tiles.push({ z, x, y, fetchX: ((x % n) + n) % n })
    }
  }
  return tiles
}

export interface TilequeryOptions {
  /** Metres; 0 returns only polygons holding the point and features exactly on it. */
  radius: number
  limit: number
  /** Only these layers; every layer when absent. */
  layers?: readonly string[]
  /** Only these geometry types; every type when absent. */
  geometry?: readonly QueryGeometry[]
  /** One result per feature (its nearest copy) when true; every copy, one per tile, when false. */
  dedupe: boolean
}

export interface TilequeryFeature {
  type: 'Feature'
  id?: number
  /** The point of the feature nearest the query: the query point itself inside a polygon. */
  geometry: { type: 'Point', coordinates: [number, number] }
  properties: Record<string, unknown> & {
    tilequery: { distance: number, geometry: QueryGeometry, layer: string }
  }
}

export interface QueriedTile {
  address: TileAddress
  tile: PreparedTile
}

interface Hit {
  key: string
  distance: number
  feature: TilequeryFeature
  order: number
}

/** The features within `radius` of the point across the given tiles, nearest first. */
export function queryTiles(lng: number, lat: number, tiles: readonly QueriedTile[], options: TilequeryOptions): TilequeryFeature[] {
  const world = worldPosition(lng, lat)
  const perWorld = metresPerWorldUnit(lat)
  const layerFilter = options.layers ? new Set(options.layers) : undefined
  const geometryFilter = options.geometry ? new Set(options.geometry) : undefined

  const hits: Hit[] = []
  let order = 0
  for (const { address, tile } of tiles) {
    const n = 2 ** address.z
    for (const layer of tile.layers) {
      if (layerFilter && !layerFilter.has(layer.name))
        continue
      const scale = n * layer.extent
      // The query point and radius in this tile's grid.
      const px = (world.x * n - address.x) * layer.extent
      const py = (world.y * n - address.y) * layer.extent
      const metresPerUnit = perWorld / scale
      const reach = options.radius / metresPerUnit

      for (const feature of layer.features) {
        if (geometryFilter && !geometryFilter.has(feature.geometry))
          continue
        const [minX, minY, maxX, maxY] = feature.box
        if (px < minX - reach || px > maxX + reach || py < minY - reach || py > maxY + reach)
          continue
        const nearest = nearestPoint(feature, px, py)
        if (!nearest)
          continue
        const distance = nearest.distance * metresPerUnit
        if (distance > options.radius)
          continue
        const coordinates = lngLatOf((address.x + nearest.x / layer.extent) / n, (address.y + nearest.y / layer.extent) / n)
        hits.push({
          key: dedupeKey(layer.name, feature),
          distance,
          order: order++,
          feature: {
            type: 'Feature',
            ...(feature.id !== undefined ? { id: feature.id } : {}),
            geometry: { type: 'Point', coordinates },
            properties: { ...feature.properties, tilequery: { distance: round(distance, 2), geometry: feature.geometry, layer: layer.name } },
          },
        })
      }
    }
  }

  let results = hits
  if (options.dedupe) {
    const best = new Map<string, Hit>()
    for (const hit of hits) {
      const kept = best.get(hit.key)
      if (!kept || hit.distance < kept.distance)
        best.set(hit.key, hit)
    }
    results = [...best.values()]
  }
  results.sort((a, b) => a.distance - b.distance || a.order - b.order)
  return results.slice(0, options.limit).map(hit => hit.feature)
}

/**
 * What makes two copies the same feature: its layer, geometry type and id,
 * or, for a feature without an id, its properties. Features a tile buffer
 * repeats carry the same id and properties in every tile.
 */
function dedupeKey(layer: string, feature: PreparedFeature): string {
  const identity = feature.id !== undefined ? `#${feature.id}` : JSON.stringify(feature.properties)
  return `${layer}\u0000${feature.geometry}\u0000${identity}`
}

interface Nearest {
  x: number
  y: number
  distance: number
}

/** The point of a feature nearest (px, py), in grid units; for a polygon holding the point, the point itself. */
export function nearestPoint(feature: Pick<PreparedFeature, 'geometry' | 'parts'>, px: number, py: number): Nearest | undefined {
  if (feature.geometry === 'polygon' && insideRings(feature.parts, px, py))
    return { x: px, y: py, distance: 0 }

  let best: Nearest | undefined
  for (const part of feature.parts) {
    if (feature.geometry === 'point' || part.length === 2) {
      for (let i = 0; i < part.length; i += 2) {
        const d = Math.hypot(part[i]! - px, part[i + 1]! - py)
        if (!best || d < best.distance)
          best = { x: part[i]!, y: part[i + 1]!, distance: d }
      }
      continue
    }
    for (let i = 2; i < part.length; i += 2) {
      const ax = part[i - 2]!
      const ay = part[i - 1]!
      const dx = part[i]! - ax
      const dy = part[i + 1]! - ay
      const length = dx * dx + dy * dy
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length))
      const x = ax + t * dx
      const y = ay + t * dy
      const distance = Math.hypot(x - px, y - py)
      if (!best || distance < best.distance)
        best = { x, y, distance }
    }
  }
  return best
}

/**
 * Even-odd test over every ring of a (multi)polygon. A vector tile's rings
 * never cross (spec 4.3.4.4), so holes and separate outer rings need no
 * winding bookkeeping.
 */
export function insideRings(rings: readonly Int32Array[], px: number, py: number): boolean {
  let inside = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ax = ring[i]!
      const ay = ring[i + 1]!
      const bx = ring[j]!
      const by = ring[j + 1]!
      if ((ay > py) !== (by > py) && px < (bx - ax) * (py - ay) / (by - ay) + ax)
        inside = !inside
    }
  }
  return inside
}

function round(value: number, places: number): number {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}
