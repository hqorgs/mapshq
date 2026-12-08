/**
 * GeoJSON validation, bounding boxes, point-in-polygon/circle geofence tests,
 * zoom simplification, and Mapbox Vector Tile (MVT v2) encoding (#181, #182, #183).
 */

import { haversineMeters } from '../Routing/engine'

export type GeoJsonGeometry =
  | { type: 'Point', coordinates: [number, number] }
  | { type: 'MultiPoint', coordinates: Array<[number, number]> }
  | { type: 'LineString', coordinates: Array<[number, number]> }
  | { type: 'MultiLineString', coordinates: Array<Array<[number, number]>> }
  | { type: 'Polygon', coordinates: Array<Array<[number, number]>> }
  | { type: 'MultiPolygon', coordinates: Array<Array<Array<[number, number]>>> }

export type GeoBbox = [minLng: number, minLat: number, maxLng: number, maxLat: number]

export interface ValidatedGeometry {
  geometry: GeoJsonGeometry
  bbox: GeoBbox
  vertexCount: number
}

export class GeoValidationError extends Error {
  readonly path: string
  constructor(path: string, message: string) {
    super(message)
    this.name = 'GeoValidationError'
    this.path = path
  }
}

function validatePosition(pos: unknown, path: string): [number, number] {
  if (!Array.isArray(pos) || pos.length < 2)
    throw new GeoValidationError(path, 'Position must be [lng, lat]')
  const lng = Number(pos[0])
  const lat = Number(pos[1])
  if (!Number.isFinite(lng) || !Number.isFinite(lat))
    throw new GeoValidationError(path, 'Position coordinates must be finite numbers')
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90)
    throw new GeoValidationError(path, 'Position coordinates out of WGS84 range')
  return [lng, lat]
}

function validateRing(ring: unknown, path: string): Array<[number, number]> {
  if (!Array.isArray(ring) || ring.length < 4)
    throw new GeoValidationError(path, 'LinearRing must have at least 4 positions')
  const pts = ring.map((p, i) => validatePosition(p, `${path}[${i}]`))
  const first = pts[0]!
  const last = pts[pts.length - 1]!
  if (first[0] !== last[0] || first[1] !== last[1])
    throw new GeoValidationError(path, 'LinearRing must be closed (first and last positions must match)')
  return pts
}

/** Validate a GeoJSON geometry object, cap vertex count, and compute its bounding box (#181). */
export function validateGeoJsonGeometry(raw: unknown, maxVertices = 10_000, rootPath = 'geometry'): ValidatedGeometry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new GeoValidationError(rootPath, 'geometry must be a GeoJSON geometry object')

  const obj = raw as { type?: unknown, coordinates?: unknown }
  const type = String(obj.type ?? '')
  const coords = obj.coordinates
  let vertexCount = 0
  let minLng = 180
  let minLat = 90
  let maxLng = -180
  let maxLat = -90

  const track = (pt: [number, number]): [number, number] => {
    vertexCount++
    if (vertexCount > maxVertices)
      throw new GeoValidationError(`${rootPath}.coordinates`, `Feature exceeds maximum vertex count of ${maxVertices}`)
    if (pt[0] < minLng) minLng = pt[0]
    if (pt[0] > maxLng) maxLng = pt[0]
    if (pt[1] < minLat) minLat = pt[1]
    if (pt[1] > maxLat) maxLat = pt[1]
    return pt
  }

  let geometry: GeoJsonGeometry
  switch (type) {
    case 'Point': {
      geometry = { type: 'Point', coordinates: track(validatePosition(coords, `${rootPath}.coordinates`)) }
      break
    }
    case 'MultiPoint': {
      if (!Array.isArray(coords) || coords.length === 0)
        throw new GeoValidationError(`${rootPath}.coordinates`, 'MultiPoint coordinates must be a non-empty array')
      geometry = { type: 'MultiPoint', coordinates: coords.map((p, i) => track(validatePosition(p, `${rootPath}.coordinates[${i}]`))) }
      break
    }
    case 'LineString': {
      if (!Array.isArray(coords) || coords.length < 2)
        throw new GeoValidationError(`${rootPath}.coordinates`, 'LineString must contain at least 2 positions')
      geometry = { type: 'LineString', coordinates: coords.map((p, i) => track(validatePosition(p, `${rootPath}.coordinates[${i}]`))) }
      break
    }
    case 'MultiLineString': {
      if (!Array.isArray(coords) || coords.length === 0)
        throw new GeoValidationError(`${rootPath}.coordinates`, 'MultiLineString must be non-empty')
      geometry = {
        type: 'MultiLineString',
        coordinates: coords.map((line, i) => {
          if (!Array.isArray(line) || line.length < 2)
            throw new GeoValidationError(`${rootPath}.coordinates[${i}]`, 'Each LineString must have at least 2 positions')
          return line.map((p, j) => track(validatePosition(p, `${rootPath}.coordinates[${i}][${j}]`)))
        }),
      }
      break
    }
    case 'Polygon': {
      if (!Array.isArray(coords) || coords.length === 0)
        throw new GeoValidationError(`${rootPath}.coordinates`, 'Polygon must contain at least one LinearRing')
      geometry = {
        type: 'Polygon',
        coordinates: coords.map((r, i) => validateRing(r, `${rootPath}.coordinates[${i}]`).map(track)),
      }
      break
    }
    case 'MultiPolygon': {
      if (!Array.isArray(coords) || coords.length === 0)
        throw new GeoValidationError(`${rootPath}.coordinates`, 'MultiPolygon must contain at least one Polygon')
      geometry = {
        type: 'MultiPolygon',
        coordinates: coords.map((poly, i) => {
          if (!Array.isArray(poly) || poly.length === 0)
            throw new GeoValidationError(`${rootPath}.coordinates[${i}]`, 'Polygon must contain at least one LinearRing')
          return poly.map((r, j) => validateRing(r, `${rootPath}.coordinates[${i}][${j}]`).map(track))
        }),
      }
      break
    }
    default:
      throw new GeoValidationError(`${rootPath}.type`, `Unsupported GeoJSON geometry type "${type}"`)
  }

  return { geometry, bbox: [minLng, minLat, maxLng, maxLat], vertexCount }
}

/** Bounding box for a circle geofence (`center: [lng, lat]`, `radiusMeters`). */
export function circleBbox(centerLng: number, centerLat: number, radiusMeters: number): GeoBbox {
  const latDelta = radiusMeters / 111_320
  const cosLat = Math.max(0.01, Math.cos((centerLat * Math.PI) / 180))
  const lngDelta = radiusMeters / (111_320 * cosLat)
  return [
    Math.max(-180, centerLng - lngDelta),
    Math.max(-90, centerLat - latDelta),
    Math.min(180, centerLng + lngDelta),
    Math.min(90, centerLat + latDelta),
  ]
}

/** WGS84 bounding box [minLng, minLat, maxLng, maxLat] for XYZ tile (z, x, y) with optional buffer fraction (#182). */
export function tileBounds(z: number, x: number, y: number, bufferFraction = 0): GeoBbox {
  const n = 2 ** z
  const toLng = (tx: number) => (tx / n) * 360 - 180
  const toLat = (ty: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI
  const rawWest = toLng(x)
  const rawEast = toLng(x + 1)
  const rawNorth = toLat(y)
  const rawSouth = toLat(y + 1)
  const dLng = (rawEast - rawWest) * bufferFraction
  const dLat = (rawNorth - rawSouth) * bufferFraction
  return [
    Math.max(-180, rawWest - dLng),
    Math.max(-85.0511, rawSouth - dLat),
    Math.min(180, rawEast + dLng),
    Math.min(85.0511, rawNorth + dLat),
  ]
}

/** Fast axis-aligned bounding box intersection test (#182). */
export function bboxesIntersect(a: GeoBbox, b: GeoBbox): boolean {
  return a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3]
}

function sqSegDist(p: [number, number], a: [number, number], b: [number, number]): number {
  let x = a[0]
  let y = a[1]
  let dx = b[0] - x
  let dy = b[1] - y
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy)
    if (t > 1) {
      x = b[0]
      y = b[1]
    }
    else if (t > 0) {
      x += dx * t
      y += dy * t
    }
  }
  dx = p[0] - x
  dy = p[1] - y
  return dx * dx + dy * dy
}

/** Ramer-Douglas-Peucker polyline simplification in coordinate units (#182). */
export function simplifyLine(points: ReadonlyArray<[number, number]>, tolerance: number): Array<[number, number]> {
  if (points.length <= 2 || tolerance <= 0) return points.map(p => [p[0], p[1]])
  const sqTol = tolerance * tolerance
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack: Array<[number, number]> = [[0, points.length - 1]]

  while (stack.length > 0) {
    const [first, last] = stack.pop()!
    let maxDist = 0
    let index = -1
    for (let i = first + 1; i < last; i++) {
      const dist = sqSegDist(points[i]!, points[first]!, points[last]!)
      if (dist > maxDist) {
        maxDist = dist
        index = i
      }
    }
    if (maxDist > sqTol && index !== -1) {
      keep[index] = 1
      stack.push([first, index], [index, last])
    }
  }

  const out: Array<[number, number]> = []
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push([points[i]![0], points[i]![1]])
  }
  return out
}

function simplifyRing(ring: ReadonlyArray<[number, number]>, tolerance: number): Array<[number, number]> {
  if (ring.length <= 4) return ring.map(p => [p[0], p[1]])
  const simplified = simplifyLine(ring, tolerance)
  if (simplified.length < 4) return ring.slice(0, 4).map(p => [p[0], p[1]])
  const first = simplified[0]!
  const last = simplified[simplified.length - 1]!
  if (first[0] !== last[0] || first[1] !== last[1])
    simplified.push([first[0], first[1]])
  return simplified
}

/** Simplify a GeoJSON geometry using zoom-appropriate tolerance (~1.5 tile pixels at extent 4096, #182). */
export function simplifyGeometryForZoom(geometry: GeoJsonGeometry, z: number): GeoJsonGeometry {
  if (z >= 14 || geometry.type === 'Point' || geometry.type === 'MultiPoint')
    return geometry
  const tol = (360 / (2 ** z * 4096)) * 1.5
  switch (geometry.type) {
    case 'LineString':
      return { type: 'LineString', coordinates: simplifyLine(geometry.coordinates, tol) }
    case 'MultiLineString':
      return { type: 'MultiLineString', coordinates: geometry.coordinates.map(line => simplifyLine(line, tol)) }
    case 'Polygon':
      return { type: 'Polygon', coordinates: geometry.coordinates.map(ring => simplifyRing(ring, tol)) }
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geometry.coordinates.map(poly => poly.map(ring => simplifyRing(ring, tol))),
      }
  }
}

/** Ray-casting point-in-ring test. */
export function pointInRing(lng: number, lat: number, ring: ReadonlyArray<[number, number]>): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]
    const yi = ring[i]![1]
    const xj = ring[j]![0]
    const yj = ring[j]![1]
    const intersect = ((yi > lat) !== (yj > lat))
      && (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)
    if (intersect) inside = !inside
  }
  return inside
}

/** Point-in-polygon (outer ring minus holes). */
export function pointInPolygon(lng: number, lat: number, rings: ReadonlyArray<ReadonlyArray<[number, number]>>): boolean {
  if (rings.length === 0) return false
  if (!pointInRing(lng, lat, rings[0]!)) return false
  for (let i = 1; i < rings.length; i++) {
    if (pointInRing(lng, lat, rings[i]!)) return false
  }
  return true
}

/** Evaluate whether `(lat, lng)` is inside a polygon or circle geofence with bbox prefilter (#183). */
export function pointInGeofence(
  lat: number,
  lng: number,
  fence: { kind: string, geometry: string, minLng: number, minLat: number, maxLng: number, maxLat: number },
): boolean {
  if (lng < fence.minLng || lng > fence.maxLng || lat < fence.minLat || lat > fence.maxLat)
    return false
  const parsed = JSON.parse(fence.geometry) as Record<string, unknown>
  if (fence.kind === 'circle') {
    const center = parsed.center as [number, number]
    const radius = Number(parsed.radiusMeters ?? 0)
    return haversineMeters({ lat, lng }, { lat: center[1], lng: center[0] }) <= radius
  }
  if (parsed.type === 'Polygon')
    return pointInPolygon(lng, lat, parsed.coordinates as Array<Array<[number, number]>>)
  if (parsed.type === 'MultiPolygon')
    return (parsed.coordinates as Array<Array<Array<[number, number]>>>).some(poly => pointInPolygon(lng, lat, poly))
  return false
}

// --- Minimal MVT v2 encoder for customer tilesets (#182) --------------------

function encodeVarint(val: number): number[] {
  const out: number[] = []
  let v = val >>> 0
  while (v > 0x7F) {
    out.push((v & 0x7F) | 0x80)
    v >>>= 7
  }
  out.push(v)
  return out
}

function zigzag(n: number): number {
  return ((n << 1) ^ (n >> 31)) >>> 0
}

function writeFieldBytes(fieldNum: number, payload: Uint8Array): Uint8Array {
  const tag = encodeVarint((fieldNum << 3) | 2)
  const len = encodeVarint(payload.length)
  const out = new Uint8Array(tag.length + len.length + payload.length)
  out.set(tag, 0)
  out.set(len, tag.length)
  out.set(payload, tag.length + len.length)
  return out
}

function writeFieldVarint(fieldNum: number, value: number): Uint8Array {
  const tag = encodeVarint((fieldNum << 3) | 0)
  const val = encodeVarint(value)
  return new Uint8Array([...tag, ...val])
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.length
  }
  return out
}

function projectToTilePixel(lng: number, lat: number, z: number, tx: number, ty: number, extent = 4096): [number, number] {
  const n = 2 ** z
  const x = ((lng + 180) / 360) * n
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat))
  const rad = (clamped * Math.PI) / 180
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
  return [Math.round((x - tx) * extent), Math.round((y - ty) * extent)]
}

function encodePackedUint32(nums: number[]): Uint8Array {
  const bytes: number[] = []
  for (const n of nums) bytes.push(...encodeVarint(n))
  return new Uint8Array(bytes)
}

/** Encode GeoJSON features into a valid MVT v2 protobuf tile buffer (#182). */
export function encodeMvtTile(
  layerName: string,
  features: ReadonlyArray<{ id: number, geometry: GeoJsonGeometry, properties: Record<string, unknown> }>,
  z: number,
  tx: number,
  ty: number,
): Uint8Array {
  const encoder = new TextEncoder()
  const extent = 4096
  const keys: string[] = []
  const keyIndex = new Map<string, number>()
  const values: string[] = []
  const valIndex = new Map<string, number>()

  const getKey = (k: string): number => {
    let idx = keyIndex.get(k)
    if (idx === undefined) {
      idx = keys.length
      keys.push(k)
      keyIndex.set(k, idx)
    }
    return idx
  }
  const getVal = (v: string): number => {
    let idx = valIndex.get(v)
    if (idx === undefined) {
      idx = values.length
      values.push(v)
      valIndex.set(v, idx)
    }
    return idx
  }

  const featureChunks: Uint8Array[] = []
  for (const feat of features) {
    const tags: number[] = []
    for (const [k, v] of Object.entries(feat.properties)) {
      if (v === null || v === undefined) continue
      tags.push(getKey(k), getVal(String(v)))
    }

    let geomType = 1 // POINT
    const cmds: number[] = []
    let cx = 0
    let cy = 0

    const pushMove = (px: number, py: number): void => {
      cmds.push((1 & 0x7) | (1 << 3), zigzag(px - cx), zigzag(py - cy))
      cx = px
      cy = py
    }
    const pushLine = (pts: Array<[number, number]>, close: boolean): void => {
      if (pts.length === 0) return
      const [x0, y0] = pts[0]!
      pushMove(x0, y0)
      if (pts.length > 1) {
        cmds.push((2 & 0x7) | ((pts.length - 1) << 3))
        for (let i = 1; i < pts.length; i++) {
          const [px, py] = pts[i]!
          cmds.push(zigzag(px - cx), zigzag(py - cy))
          cx = px
          cy = py
        }
      }
      if (close) cmds.push((7 & 0x7) | (1 << 3))
    }

    if (feat.geometry.type === 'Point') {
      geomType = 1
      const [px, py] = projectToTilePixel(feat.geometry.coordinates[0], feat.geometry.coordinates[1], z, tx, ty, extent)
      pushMove(px, py)
    }
    else if (feat.geometry.type === 'MultiPoint') {
      geomType = 1
      for (const p of feat.geometry.coordinates) {
        const [px, py] = projectToTilePixel(p[0], p[1], z, tx, ty, extent)
        pushMove(px, py)
      }
    }
    else if (feat.geometry.type === 'LineString') {
      geomType = 2
      pushLine(feat.geometry.coordinates.map(p => projectToTilePixel(p[0], p[1], z, tx, ty, extent)), false)
    }
    else if (feat.geometry.type === 'MultiLineString') {
      geomType = 2
      for (const line of feat.geometry.coordinates)
        pushLine(line.map(p => projectToTilePixel(p[0], p[1], z, tx, ty, extent)), false)
    }
    else if (feat.geometry.type === 'Polygon') {
      geomType = 3
      for (const ring of feat.geometry.coordinates)
        pushLine(ring.slice(0, -1).map(p => projectToTilePixel(p[0], p[1], z, tx, ty, extent)), true)
    }
    else if (feat.geometry.type === 'MultiPolygon') {
      geomType = 3
      for (const poly of feat.geometry.coordinates) {
        for (const ring of poly)
          pushLine(ring.slice(0, -1).map(p => projectToTilePixel(p[0], p[1], z, tx, ty, extent)), true)
      }
    }

    const parts: Uint8Array[] = [
      writeFieldVarint(1, feat.id),
      ...(tags.length > 0 ? [writeFieldBytes(2, encodePackedUint32(tags))] : []),
      writeFieldVarint(3, geomType),
      writeFieldBytes(4, encodePackedUint32(cmds)),
    ]
    featureChunks.push(writeFieldBytes(2, concatBytes(parts)))
  }

  const layerParts: Uint8Array[] = [
    writeFieldVarint(15, 2), // MVT spec version 2
    writeFieldBytes(1, encoder.encode(layerName)),
    ...featureChunks,
    ...keys.map(k => writeFieldBytes(3, encoder.encode(k))),
    ...values.map(v => writeFieldBytes(4, writeFieldBytes(1, encoder.encode(v)))),
    writeFieldVarint(5, extent),
  ]

  return writeFieldBytes(3, concatBytes(layerParts))
}
