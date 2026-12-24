/**
 * Tier 2 zoom-16 quadkey spatial cells (#140, docs/data/tier2-format.md).
 *
 * Each row of the `cell` table maps one zoom-16 Web Mercator tile (encoded as
 * a 32-bit unsigned Morton integer, identical bit-for-bit to the 16-digit
 * base-4 quadkey) to a packed blob of `(streetId, hnIndex, dLat, dLng)`
 * entries. Reverse geocoding reads the containing cell plus overlapping
 * neighbour cells, picks the nearest points within the search radius, and
 * resolves their `street.hn` rows in the same worker turn.
 *
 * Pure: no SQLite, no filesystem I/O. Both the builder (`build.ts`), the
 * address-store worker (`address-store.worker.ts`) and unit tests import it.
 */

import type { LatLng } from '../StreetIndex'
import { haversineMeters } from '../StreetIndex'
import { COORD_SCALE, Tier2FormatError, toDegrees } from './codec'

/** Zoom level for Tier 2 reverse-geocoding cells (~611 m at equator, ~405 m at 48°N). */
export const QUADKEY_ZOOM = 16

/** Cell blob format version. The decoder refuses any other value. */
export const CELL_BLOB_VERSION = 1

const MERCATOR_MAX_LAT = 85.05112878
const EARTH_RADIUS_METERS = 6_371_008.8

export interface TileCoord {
  x: number
  y: number
}

/** One address point indexed in a zoom-16 quadkey cell. */
export interface CellEntry {
  streetId: bigint
  /** 0-based index into `decodeStreet(street.hn).entries`. */
  hnIndex: number
  latE6: number
  lngE6: number
}

export interface NearestCellHit {
  streetId: string
  hnIndex: number
  latE6: number
  lngE6: number
  distanceMeters: number
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}

/** Project `(lat, lng)` to Web Mercator tile `(x, y)` at `zoom`. */
export function latLngToTile(lat: number, lng: number, zoom = QUADKEY_ZOOM): TileCoord {
  const n = 2 ** zoom
  const clampedLat = clamp(lat, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT)
  const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180
  const x = clamp(Math.floor(((wrappedLng + 180) / 360) * n), 0, n - 1)
  const sinLat = Math.sin(clampedLat * Math.PI / 180)
  const yNorm = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)
  const y = clamp(Math.floor(yNorm * n), 0, n - 1)
  return { x, y }
}

/**
 * Interleave `(x, y)` into an unsigned 32-bit Morton integer (standard
 * quadkey: bit 0 is x, bit 1 is y at every zoom level from MSB to LSB).
 */
export function tileToQuadkey(x: number, y: number, zoom = QUADKEY_ZOOM): number {
  let q = 0
  for (let i = zoom - 1; i >= 0; i--) {
    const bit = 1 << i
    const digit = ((x & bit) ? 1 : 0) | ((y & bit) ? 2 : 0)
    q = q * 4 + digit
  }
  return q
}

/** Unpack a quadkey integer back into `(x, y)` at `zoom`. */
export function quadkeyToTile(quadkey: number, zoom = QUADKEY_ZOOM): TileCoord {
  let x = 0
  let y = 0
  let q = quadkey
  for (let i = 0; i < zoom; i++) {
    const digit = q % 4
    q = Math.floor(q / 4)
    if (digit & 1) x |= 1 << i
    if (digit & 2) y |= 1 << i
  }
  return { x, y }
}

/** Zoom-16 quadkey integer for `(lat, lng)`. */
export function latLngToQuadkey(lat: number, lng: number, zoom = QUADKEY_ZOOM): number {
  const { x, y } = latLngToTile(lat, lng, zoom)
  return tileToQuadkey(x, y, zoom)
}

/** Canonical base-4 quadkey string (`'0'..'3'`, length `zoom`). */
export function quadkeyToString(quadkey: number, zoom = QUADKEY_ZOOM): string {
  return quadkey.toString(4).padStart(zoom, '0')
}

/** Parse a base-4 quadkey string back to its integer representation. */
export function quadkeyFromString(key: string): number {
  if (!/^[0-3]{1,16}$/.test(key))
    throw new Tier2FormatError(`invalid quadkey string: ${key}`)
  return Number.parseInt(key, 4)
}

/**
 * Deterministic cell origin (SW corner in millionths of a degree) used as the
 * coordinate reference for deltas inside that cell's blob.
 */
export function tileOriginE6(x: number, y: number, zoom = QUADKEY_ZOOM): { latE6: number, lngE6: number } {
  const n = 2 ** zoom
  const lng = (x / n) * 360 - 180
  const mercY = Math.PI * (1 - (2 * (y + 1)) / n)
  const lat = (Math.atan(Math.sinh(mercY)) * 180) / Math.PI
  return { latE6: Math.round(lat * COORD_SCALE), lngE6: Math.round(lng * COORD_SCALE) }
}

/**
 * Every quadkey whose tile overlaps the circle of `radiusMeters` around
 * `(lat, lng)`. For the default 75 m radius this returns 1 to 4 (at most 9)
 * cells, handling tile edges, high-latitude meridian convergence and the
 * ±180° antimeridian cleanly.
 */
export function cellsForRadius(lat: number, lng: number, radiusMeters: number, zoom = QUADKEY_ZOOM): number[] {
  const r = Math.max(0, radiusMeters)
  const n = 2 ** zoom
  const dLatDeg = (r / EARTH_RADIUS_METERS) * (180 / Math.PI)
  const minLat = clamp(lat - dLatDeg, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT)
  const maxLat = clamp(lat + dLatDeg, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT)
  const cosLat = Math.max(1e-6, Math.cos(clamp(Math.abs(lat), 0, MERCATOR_MAX_LAT) * Math.PI / 180))
  const dLngDeg = Math.min(180, dLatDeg / cosLat)

  const { y: yMin } = latLngToTile(maxLat, lng, zoom)
  const { y: yMax } = latLngToTile(minLat, lng, zoom)

  const xLeft = Math.floor((((lng - dLngDeg) + 180) / 360) * n)
  const xRight = Math.floor((((lng + dLngDeg) + 180) / 360) * n)
  const xSpan = Math.min(n - 1, Math.max(0, xRight - xLeft))

  const keys = new Set<number>()
  for (let dy = yMin; dy <= yMax; dy++) {
    for (let dx = 0; dx <= xSpan; dx++) {
      const x = (((xLeft + dx) % n) + n) % n
      keys.add(tileToQuadkey(x, dy, zoom))
    }
  }
  return [...keys].sort((a, b) => a - b)
}

// --- cell blob binary writer / reader ----------------------------------------

class CellWriter {
  private buf = new Uint8Array(128)
  length = 0

  private ensure(n: number): void {
    if (this.length + n <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.length + n) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buf.subarray(0, this.length))
    this.buf = next
  }

  byte(b: number): void {
    this.ensure(1)
    this.buf[this.length++] = b
  }

  varint(n: number): void {
    if (!Number.isSafeInteger(n) || n < 0)
      throw new Tier2FormatError(`cell varint out of range: ${n}`)
    this.ensure(8)
    while (n >= 0x80) {
      this.buf[this.length++] = (n % 0x80) | 0x80
      n = Math.floor(n / 0x80)
    }
    this.buf[this.length++] = n
  }

  bigVarint(n: bigint): void {
    if (n < 0n)
      throw new Tier2FormatError(`cell bigint varint negative: ${n}`)
    this.ensure(10)
    let v = n
    while (v >= 0x80n) {
      this.buf[this.length++] = Number(v & 0x7Fn) | 0x80
      v >>= 7n
    }
    this.buf[this.length++] = Number(v)
  }

  zigzag(n: number): void {
    this.varint(n >= 0 ? n * 2 : -n * 2 - 1)
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.length)
  }
}

class CellStreamReader {
  pos = 0
  constructor(private readonly buf: Uint8Array) {}

  get done(): boolean {
    return this.pos >= this.buf.length
  }

  byte(): number {
    if (this.pos >= this.buf.length)
      throw new Tier2FormatError('cell blob truncated')
    return this.buf[this.pos++]!
  }

  varint(): number {
    let result = 0
    let mul = 1
    for (let i = 0; i < 8; i++) {
      const b = this.byte()
      result += (b & 0x7F) * mul
      if (b < 0x80) return result
      mul *= 0x80
    }
    throw new Tier2FormatError('cell varint too long')
  }

  bigVarint(): bigint {
    let result = 0n
    let shift = 0n
    for (let i = 0; i < 10; i++) {
      const b = this.byte()
      result |= BigInt(b & 0x7F) << shift
      if (b < 0x80) return result
      shift += 7n
    }
    throw new Tier2FormatError('cell bigint varint too long')
  }

  zigzag(): number {
    const n = this.varint()
    return n % 2 === 0 ? n / 2 : -(n + 1) / 2
  }
}

/** Encode one zoom-16 cell's entries into a version 1 cell blob. */
export function encodeCellBlob(quadkey: number, entries: readonly CellEntry[], zoom = QUADKEY_ZOOM): Uint8Array {
  const sorted = [...entries].sort((a, b) =>
    a.streetId < b.streetId ? -1 : a.streetId > b.streetId ? 1 : a.hnIndex - b.hnIndex)
  const { x, y } = quadkeyToTile(quadkey, zoom)
  const origin = tileOriginE6(x, y, zoom)

  const w = new CellWriter()
  w.byte(CELL_BLOB_VERSION)
  w.varint(sorted.length)

  let prevStreetId = 0n
  for (const e of sorted) {
    if (!Number.isInteger(e.latE6) || Math.abs(e.latE6) > 90 * COORD_SCALE)
      throw new Tier2FormatError(`cell latE6 out of range: ${e.latE6}`)
    if (!Number.isInteger(e.lngE6) || Math.abs(e.lngE6) > 180 * COORD_SCALE)
      throw new Tier2FormatError(`cell lngE6 out of range: ${e.lngE6}`)
    if (!Number.isSafeInteger(e.hnIndex) || e.hnIndex < 0)
      throw new Tier2FormatError(`cell hnIndex out of range: ${e.hnIndex}`)
    if (e.streetId < prevStreetId)
      throw new Tier2FormatError('cell entries must be sorted by streetId')
    w.bigVarint(e.streetId - prevStreetId)
    w.varint(e.hnIndex)
    w.zigzag(e.latE6 - origin.latE6)
    w.zigzag(e.lngE6 - origin.lngE6)
    prevStreetId = e.streetId
  }
  return w.finish()
}

/** Decode a version 1 cell blob, validating every field and byte bound. */
export function decodeCellBlob(quadkey: number, blob: Uint8Array, zoom = QUADKEY_ZOOM): CellEntry[] {
  const r = new CellStreamReader(blob)
  const version = r.byte()
  if (version !== CELL_BLOB_VERSION)
    throw new Tier2FormatError(`unsupported cell blob version ${version} (this build reads ${CELL_BLOB_VERSION})`)
  const count = r.varint()
  // Every entry takes at least 4 bytes (streetIdDelta, hnIndex, dLat, dLng).
  if (count * 4 > blob.length - r.pos)
    throw new Tier2FormatError(`cell entry count ${count} exceeds blob`)

  const { x, y } = quadkeyToTile(quadkey, zoom)
  const origin = tileOriginE6(x, y, zoom)

  const entries: CellEntry[] = Array.from({ length: count })
  let streetId = 0n
  for (let i = 0; i < count; i++) {
    streetId += r.bigVarint()
    const hnIndex = r.varint()
    const latE6 = origin.latE6 + r.zigzag()
    const lngE6 = origin.lngE6 + r.zigzag()
    if (Math.abs(latE6) > 90 * COORD_SCALE || Math.abs(lngE6) > 180 * COORD_SCALE)
      throw new Tier2FormatError(`decoded cell coordinate out of range: (${latE6}, ${lngE6})`)
    entries[i] = { streetId, hnIndex, latE6, lngE6 }
  }
  if (!r.done)
    throw new Tier2FormatError('trailing bytes after the last cell entry')
  return entries
}

/**
 * Find the nearest `limit` address points within `radiusMeters` of `point`
 * by reading only the overlapping zoom-16 quadkey cells. With
 * `distinctStreets`, the nearest point of each of the nearest `limit` streets.
 */
export function findNearestInCells(
  readCell: (quadkey: number) => Uint8Array | null | undefined,
  point: LatLng,
  radiusMeters: number,
  limit: number,
  zoom = QUADKEY_ZOOM,
  distinctStreets = false,
): NearestCellHit[] {
  if (limit <= 0 || radiusMeters < 0)
    return []
  const quadkeys = cellsForRadius(point.lat, point.lng, radiusMeters, zoom)
  const hits: NearestCellHit[] = []
  for (const qk of quadkeys) {
    const blob = readCell(qk)
    if (!blob) continue
    for (const e of decodeCellBlob(qk, blob, zoom)) {
      const distanceMeters = haversineMeters(point, { lat: toDegrees(e.latE6), lng: toDegrees(e.lngE6) })
      if (distanceMeters <= radiusMeters) {
        hits.push({
          streetId: String(e.streetId),
          hnIndex: e.hnIndex,
          latE6: e.latE6,
          lngE6: e.lngE6,
          distanceMeters,
        })
      }
    }
  }
  hits.sort((a, b) =>
    a.distanceMeters - b.distanceMeters
    || a.streetId.localeCompare(b.streetId)
    || a.hnIndex - b.hnIndex)
  if (!distinctStreets)
    return hits.slice(0, limit)
  const nearest = new Map<string, NearestCellHit>()
  for (const hit of hits) {
    if (nearest.size === limit) break
    if (!nearest.has(hit.streetId)) nearest.set(hit.streetId, hit)
  }
  return [...nearest.values()]
}
