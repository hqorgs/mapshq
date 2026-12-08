/**
 * House-number interpolation along street centrelines and address ranges (#146,
 * docs/data/tier2-format.md).
 *
 * Placement order when a typed house number has no exact address point:
 * 1. Same-parity neighbours (`below`, `above`) within `maxGapMeters`, projected
 *    onto the street's centreline polyline when available so curved streets stay
 *    on the road instead of cutting across a chord.
 * 2. Covering address range (`range`) within `maxGapMeters`, along the
 *    centreline (with optional left/right side offset) or linearly between the
 *    range's endpoints.
 * 3. `null` (caller falls back to the street centroid).
 *
 * Guardrails:
 * - Never mixes parities.
 * - Never interpolates across gaps wider than `maxGapMeters`.
 * - Never interpolates across a postcode/locality boundary when both endpoints
 *   carry different postcodes and no geometry connects them inside the gap.
 * - Never emits `rooftop` confidence.
 * - Never places a point outside the street's bounding box when one is known.
 */

import type { LatLng } from '../StreetIndex'
import type { HouseNumberEntry } from './codec'
import { haversineMeters } from '../StreetIndex'
import { COORD_SCALE, fromDegrees, Tier2FormatError, toDegrees } from './codec'

/** Polyline blob format version stored in Tier 2's `geometry` table. */
export const GEOMETRY_BLOB_VERSION = 1

const EARTH_RADIUS_METERS = 6_371_008.8

export type InterpolationSide = 'left' | 'right'

export interface InterpolationInput {
  number: number
  below?: HouseNumberEntry
  above?: HouseNumberEntry
  range?: HouseNumberEntry
  /** Simplified street centreline vertices in order, from Tier 2 `geometry` table. */
  geometry?: readonly LatLng[] | null
  /** Street bounding box `[west, south, east, north]`; interpolated points never leave it. */
  streetBbox?: readonly [number, number, number, number] | null
  /** Maximum gap between bracketing points or range endpoints, in metres. */
  maxGapMeters: number
  /** Optional side of the street (for range records that carry a side). */
  side?: InterpolationSide
  /** Perpendicular offset from centreline when `side` is known, in metres. Default 8 m. */
  sideOffsetMeters?: number
  /** Optional locality labels for `below` and `above`; mismatched localities refuse interpolation. */
  belowLocality?: string | null
  aboveLocality?: string | null
}

export interface InterpolationResult {
  location: LatLng
  confidence: 'interpolated'
  accuracy: 'interpolated' | 'range'
  method: 'neighbours' | 'range'
  usedGeometry: boolean
  sources: string[]
}

// --- polyline binary codec (version 1) ---------------------------------------

function writeVarint(buf: number[], n: number): void {
  if (!Number.isSafeInteger(n) || n < 0)
    throw new Tier2FormatError(`geometry varint out of range: ${n}`)
  let v = n
  while (v >= 0x80) {
    buf.push((v % 0x80) | 0x80)
    v = Math.floor(v / 0x80)
  }
  buf.push(v)
}

function writeZigzag(buf: number[], n: number): void {
  writeVarint(buf, n >= 0 ? n * 2 : -n * 2 - 1)
}

function readVarint(blob: Uint8Array, state: { pos: number }): number {
  let result = 0
  let mul = 1
  for (let i = 0; i < 8; i++) {
    if (state.pos >= blob.length)
      throw new Tier2FormatError('geometry blob truncated')
    const b = blob[state.pos++]!
    result += (b & 0x7F) * mul
    if (b < 0x80) return result
    mul *= 0x80
  }
  throw new Tier2FormatError('geometry varint too long')
}

function readZigzag(blob: Uint8Array, state: { pos: number }): number {
  const n = readVarint(blob, state)
  return n % 2 === 0 ? n / 2 : -(n + 1) / 2
}

/** Encode a street centreline polyline (`>= 2` vertices) into a version 1 blob. */
export function encodePolyline(points: readonly LatLng[]): Uint8Array {
  if (points.length < 2)
    throw new Tier2FormatError('street geometry requires at least 2 points')
  const out: number[] = [GEOMETRY_BLOB_VERSION]
  writeVarint(out, points.length)
  let prevLat = 0
  let prevLng = 0
  for (const pt of points) {
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng) || Math.abs(pt.lat) > 90 || Math.abs(pt.lng) > 180)
      throw new Tier2FormatError(`geometry coordinate out of range: (${pt.lat}, ${pt.lng})`)
    const latE6 = fromDegrees(pt.lat)
    const lngE6 = fromDegrees(pt.lng)
    writeZigzag(out, latE6 - prevLat)
    writeZigzag(out, lngE6 - prevLng)
    prevLat = latE6
    prevLng = lngE6
  }
  return new Uint8Array(out)
}

/** Decode a version 1 street centreline polyline blob. */
export function decodePolyline(blob: Uint8Array): LatLng[] {
  if (blob.length < 2)
    throw new Tier2FormatError('geometry blob truncated')
  const state = { pos: 0 }
  const version = blob[state.pos++]!
  if (version !== GEOMETRY_BLOB_VERSION)
    throw new Tier2FormatError(`unsupported geometry blob version ${version}`)
  const count = readVarint(blob, state)
  if (count < 2 || count * 2 > blob.length - state.pos)
    throw new Tier2FormatError(`geometry vertex count ${count} invalid`)
  const points: LatLng[] = Array.from({ length: count })
  let latE6 = 0
  let lngE6 = 0
  for (let i = 0; i < count; i++) {
    latE6 += readZigzag(blob, state)
    lngE6 += readZigzag(blob, state)
    if (Math.abs(latE6) > 90 * COORD_SCALE || Math.abs(lngE6) > 180 * COORD_SCALE)
      throw new Tier2FormatError(`decoded geometry coordinate out of range: (${latE6}, ${lngE6})`)
    points[i] = { lat: toDegrees(latE6), lng: toDegrees(lngE6) }
  }
  if (state.pos !== blob.length)
    throw new Tier2FormatError('trailing bytes after geometry blob')
  return points
}

// --- polyline geometry helpers -----------------------------------------------

function lerp(a: LatLng, b: LatLng, t: number): LatLng {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }
}

/** Cumulative arc lengths along `line`, in metres. */
export function cumulativeLengths(line: readonly LatLng[]): number[] {
  const cum = [0]
  for (let i = 1; i < line.length; i++)
    cum.push(cum[i - 1]! + haversineMeters(line[i - 1]!, line[i]!))
  return cum
}

/** Project `point` onto the nearest segment of `line`, returning distance along the polyline in metres. */
export function projectOntoPolyline(point: LatLng, line: readonly LatLng[]): { distanceAlongMeters: number, totalLengthMeters: number, offsetMeters: number } {
  const cum = cumulativeLengths(line)
  const totalLengthMeters = cum[cum.length - 1] ?? 0
  const cosLat = Math.max(1e-6, Math.cos(point.lat * Math.PI / 180))
  let bestDistSq = Number.POSITIVE_INFINITY
  let bestAlong = 0
  let bestOffset = Number.POSITIVE_INFINITY

  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!
    const b = line[i + 1]!
    const ax = a.lng * cosLat
    const ay = a.lat
    const bx = b.lng * cosLat
    const by = b.lat
    const px = point.lng * cosLat
    const py = point.lat
    const dx = bx - ax
    const dy = by - ay
    const lenSq = dx * dx + dy * dy
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0
    const proj = lerp(a, b, t)
    const dSq = (proj.lat - point.lat) ** 2 + ((proj.lng - point.lng) * cosLat) ** 2
    if (dSq < bestDistSq) {
      bestDistSq = dSq
      const segLen = cum[i + 1]! - cum[i]!
      bestAlong = cum[i]! + segLen * t
      bestOffset = haversineMeters(point, proj)
    }
  }
  return { distanceAlongMeters: bestAlong, totalLengthMeters, offsetMeters: bestOffset }
}

/** Offset `point` perpendicular to segment `a -> b` by `meters` (`+` right, `-` left). */
function offsetPerpendicular(point: LatLng, a: LatLng, b: LatLng, meters: number): LatLng {
  if (!meters) return point
  const cosLat = Math.max(1e-6, Math.cos(point.lat * Math.PI / 180))
  const dx = (b.lng - a.lng) * cosLat
  const dy = b.lat - a.lat
  const len = Math.hypot(dx, dy)
  if (len === 0) return point
  // Right-hand normal of (dx, dy) is (dy, -dx).
  const nx = dy / len
  const ny = -dx / len
  const degPerMeter = (180 / Math.PI) / EARTH_RADIUS_METERS
  return {
    lat: point.lat + ny * meters * degPerMeter,
    lng: point.lng + (nx * meters * degPerMeter) / cosLat,
  }
}

/** Sample a point at `distanceMeters` along `line`, with an optional signed perpendicular offset. */
export function pointAtDistance(line: readonly LatLng[], distanceMeters: number, sideOffsetMeters = 0): LatLng {
  const cum = cumulativeLengths(line)
  const total = cum[cum.length - 1] ?? 0
  const target = Math.max(0, Math.min(total, distanceMeters))
  for (let i = 0; i < line.length - 1; i++) {
    const start = cum[i]!
    const end = cum[i + 1]!
    if (target <= end || i === line.length - 2) {
      const segLen = end - start
      const t = segLen > 0 ? Math.max(0, Math.min(1, (target - start) / segLen)) : 0
      const onLine = lerp(line[i]!, line[i + 1]!, t)
      return sideOffsetMeters ? offsetPerpendicular(onLine, line[i]!, line[i + 1]!, sideOffsetMeters) : onLine
    }
  }
  return line[0]!
}

/** Clamp `point` to stay inside `[west, south, east, north]`. */
export function clampToBbox(point: LatLng, bbox: readonly [number, number, number, number]): LatLng {
  const [west, south, east, north] = bbox
  const lat = Math.max(south, Math.min(north, point.lat))
  const lng = west <= east
    ? Math.max(west, Math.min(east, point.lng))
    : point.lng
  return { lat, lng }
}

const entryPoint = (e: HouseNumberEntry): LatLng => ({ lat: toDegrees(e.latE6), lng: toDegrees(e.lngE6) })
const sourcesOf = (...entries: HouseNumberEntry[]): string[] => [...new Set(entries.map(e => e.source).filter((s): s is string => !!s))]

function placeBetween(
  a: LatLng,
  b: LatLng,
  t: number,
  geometry: readonly LatLng[] | null | undefined,
  sideOffsetMeters: number,
): { location: LatLng, usedGeometry: boolean } {
  if (geometry && geometry.length >= 2) {
    const pa = projectOntoPolyline(a, geometry)
    const pb = projectOntoPolyline(b, geometry)
    const along = pa.distanceAlongMeters + (pb.distanceAlongMeters - pa.distanceAlongMeters) * t
    // Flip side sign when house numbers run backwards along the stored centreline direction.
    const directedOffset = pb.distanceAlongMeters < pa.distanceAlongMeters ? -sideOffsetMeters : sideOffsetMeters
    return {
      location: pointAtDistance(geometry, along, directedOffset),
      usedGeometry: true,
    }
  }
  const base = lerp(a, b, t)
  return {
    location: sideOffsetMeters ? offsetPerpendicular(base, a, b, sideOffsetMeters) : base,
    usedGeometry: false,
  }
}

/**
 * Interpolate a missing house number: same-parity neighbours first, then
 * covering range records, following street centreline geometry when available.
 */
export function interpolateHouseNumber(input: InterpolationInput): InterpolationResult | null {
  const { number, below, above, range, geometry, streetBbox, maxGapMeters } = input
  if (!Number.isInteger(number) || number <= 0)
    return null
  const sideSign = input.side === 'right' ? 1 : input.side === 'left' ? -1 : 0
  const sideOffset = sideSign * (input.sideOffsetMeters ?? 8)

  // 1. Same-parity neighbours on both sides, within `maxGapMeters` and same locality.
  const crossLocality = Boolean(
    input.belowLocality && input.aboveLocality
    && input.belowLocality.trim().toLowerCase() !== input.aboveLocality.trim().toLowerCase(),
  )
  if (
    !crossLocality
    && below && above
    && below.number > 0
    && below.number % 2 === number % 2
    && above.number % 2 === number % 2
    && below.number < number
    && number < above.number
  ) {
    const a = entryPoint(below)
    const b = entryPoint(above)
    const gap = geometry && geometry.length >= 2
      ? Math.abs(projectOntoPolyline(b, geometry).distanceAlongMeters - projectOntoPolyline(a, geometry).distanceAlongMeters)
      : haversineMeters(a, b)
    if (gap <= maxGapMeters) {
      const t = (number - below.number) / (above.number - below.number)
      const placed = placeBetween(a, b, t, geometry, 0)
      const location = streetBbox ? clampToBbox(placed.location, streetBbox) : placed.location
      return {
        location,
        confidence: 'interpolated',
        accuracy: 'interpolated',
        method: 'neighbours',
        usedGeometry: placed.usedGeometry,
        sources: sourcesOf(below, above),
      }
    }
  }

  // 2. Covering TIGER / address range within `maxGapMeters`.
  if (range?.range && range.range.end > range.number && number >= range.number && number <= range.range.end) {
    const parityOk = range.range.parity === 'all' || (range.range.parity === 'odd') === (number % 2 === 1)
    if (parityOk) {
      const a = entryPoint(range)
      const b = { lat: toDegrees(range.range.endLatE6), lng: toDegrees(range.range.endLngE6) }
      const gap = geometry && geometry.length >= 2
        ? Math.abs(projectOntoPolyline(b, geometry).distanceAlongMeters - projectOntoPolyline(a, geometry).distanceAlongMeters)
        : haversineMeters(a, b)
      if (gap <= maxGapMeters) {
        const t = (number - range.number) / (range.range.end - range.number)
        const placed = placeBetween(a, b, t, geometry, sideOffset)
        const location = streetBbox ? clampToBbox(placed.location, streetBbox) : placed.location
        return {
          location,
          confidence: 'interpolated',
          accuracy: 'range',
          method: 'range',
          usedGeometry: placed.usedGeometry,
          sources: sourcesOf(range),
        }
      }
    }
  }

  return null
}
