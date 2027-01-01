/**
 * House-number interpolation along street centrelines and address ranges (#146,
 * docs/data/tier2-format.md).
 *
 * Placement order when a typed house number has no exact address point:
 * 1. Same-parity neighbours (`below`, `above`) within `maxGapMeters` (default
 *    300 m), projected onto the street's centreline polyline when available so
 *    curved streets stay on the road instead of cutting across a chord.
 * 2. Covering address range (`range`) within `maxGapMeters` (ranges keep the
 *    base limit, #416), along the centreline (with optional left/right side
 *    offset) or linearly between the range's endpoints.
 * 3. Same-parity neighbours farther apart up to `maxNeighbourGapMeters`, where
 *    a country's measured profile allows it (#416) and both have the same postcode.
 * 4. `null` (caller falls back to the street centroid).
 *
 * A range that runs over the second part of a number (`94-432` to `94-498` in
 * Hawaii and Queens, #493) comes first: what lies between 93 and 95 says
 * nothing about `94-455`.
 *
 * Guardrails:
 * - Never mixes parities.
 * - Never interpolates across gaps wider than `maxGapMeters`, or `maxNeighbourGapMeters` between two houses.
 * - Never interpolates across a postcode/locality boundary when both endpoints
 *   carry different postcodes and no geometry connects them inside the gap.
 * - Never emits `rooftop` confidence.
 * - Never places a point outside the street's bounding box, when one is known, and the houses or range it lies between.
 */

import type { LatLng } from '../StreetIndex'
import type { HouseNumberEntry } from './codec'
import { haversineMeters } from '../StreetIndex'
import { COORD_SCALE, fromDegrees, rangeStart, Tier2FormatError, toDegrees } from './codec'

/** Polyline blob format version stored in Tier 2's `geometry` table. */
export const GEOMETRY_BLOB_VERSION = 1

const EARTH_RADIUS_METERS = 6_371_008.8

export type InterpolationSide = 'left' | 'right'

export interface InterpolationInput {
  number: number
  below?: HouseNumberEntry
  above?: HouseNumberEntry
  range?: HouseNumberEntry
  /** The number as `range` counts, when it runs over the second part of one in two (`HouseNumberMatch.rangeNumber`). */
  rangeNumber?: number
  /** Simplified street centreline vertices in order, from Tier 2 `geometry` table. */
  geometry?: readonly LatLng[] | null
  /** Street bounding box `[west, south, east, north]`; interpolated points never leave it. */
  streetBbox?: readonly [number, number, number, number] | null
  /** Maximum gap between close bracketing points or range endpoints, in metres. */
  maxGapMeters: number
  /** Wider maximum gap for same-parity neighbours where a country's profile allows it (#416); tried only after a covering range. */
  maxNeighbourGapMeters?: number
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
  const len = line.length
  const cum: number[] = Array.from({ length: len })
  if (len === 0)
    return cum
  cum[0] = 0
  for (let i = 1; i < len; i++)
    cum[i] = cum[i - 1]! + haversineMeters(line[i - 1]!, line[i]!)
  return cum
}

/** Fast projection along a polyline using a precomputed `cum` arc-length table. */
function projectAlongWithCum(point: LatLng, line: readonly LatLng[], cum: readonly number[]): { distanceAlongMeters: number, projLat: number, projLng: number } {
  const cosLat = Math.max(1e-6, Math.cos(point.lat * Math.PI / 180))
  const px = point.lng * cosLat
  const py = point.lat
  let bestDistSq = Number.POSITIVE_INFINITY
  let bestSeg = 0
  let bestT = 0
  let bestProjLat = line[0]?.lat ?? point.lat
  let bestProjLng = line[0]?.lng ?? point.lng

  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!
    const b = line[i + 1]!
    const ax = a.lng * cosLat
    const ay = a.lat
    const dx = b.lng * cosLat - ax
    const dy = b.lat - ay
    const lenSq = dx * dx + dy * dy
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0
    const projLat = ay + dy * t
    const projX = ax + dx * t
    const dLat = projLat - py
    const dX = projX - px
    const dSq = dLat * dLat + dX * dX
    if (dSq < bestDistSq) {
      bestDistSq = dSq
      bestSeg = i
      bestT = t
      bestProjLat = projLat
      bestProjLng = a.lng + (b.lng - a.lng) * t
    }
  }
  const segLen = cum[bestSeg + 1]! - cum[bestSeg]!
  return {
    distanceAlongMeters: cum[bestSeg]! + segLen * bestT,
    projLat: bestProjLat,
    projLng: bestProjLng,
  }
}

/** Project `point` onto the nearest segment of `line`, returning distance along the polyline in metres. */
export function projectOntoPolyline(point: LatLng, line: readonly LatLng[]): { distanceAlongMeters: number, totalLengthMeters: number, offsetMeters: number } {
  const cum = cumulativeLengths(line)
  const totalLengthMeters = cum[cum.length - 1] ?? 0
  if (line.length < 2)
    return { distanceAlongMeters: 0, totalLengthMeters, offsetMeters: Number.POSITIVE_INFINITY }
  const p = projectAlongWithCum(point, line, cum)
  return {
    distanceAlongMeters: p.distanceAlongMeters,
    totalLengthMeters,
    offsetMeters: haversineMeters(point, { lat: p.projLat, lng: p.projLng }),
  }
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

function pointAtDistanceWithCum(line: readonly LatLng[], cum: readonly number[], distanceMeters: number, sideOffsetMeters = 0): LatLng {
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

/** Sample a point at `distanceMeters` along `line`, with an optional signed perpendicular offset. */
export function pointAtDistance(line: readonly LatLng[], distanceMeters: number, sideOffsetMeters = 0): LatLng {
  return pointAtDistanceWithCum(line, cumulativeLengths(line), distanceMeters, sideOffsetMeters)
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

function placeLinear(a: LatLng, b: LatLng, t: number, sideOffsetMeters: number): { location: LatLng, usedGeometry: boolean } {
  const base = lerp(a, b, t)
  return {
    location: sideOffsetMeters ? offsetPerpendicular(base, a, b, sideOffsetMeters) : base,
    usedGeometry: false,
  }
}

/** How far a range's end may lie from the street centreline and still be placed along it, in metres. */
const MAX_RANGE_OFFSET_METERS = 30

type Bbox = readonly [number, number, number, number]

/** `bbox` grown to hold `points` (left alone across the antimeridian, where `clampToBbox` does not bound longitude). */
function including(bbox: Bbox, ...points: LatLng[]): Bbox {
  const [west, south, east, north] = bbox
  const lngs = west <= east ? points.map(p => p.lng) : []
  const lats = points.map(p => p.lat)
  return [Math.min(west, ...lngs), Math.min(south, ...lats), Math.max(east, ...lngs), Math.max(north, ...lats)]
}

/**
 * Interpolate a missing house number: same-parity neighbours within
 * `maxGapMeters` first, then covering range records within `maxGapMeters`,
 * and only then same-parity neighbours up to `maxNeighbourGapMeters` (#416),
 * following street centreline geometry when available.
 */
export function interpolateHouseNumber(input: InterpolationInput): InterpolationResult | null {
  const { number, below, above, range, rangeNumber, geometry, streetBbox, maxGapMeters } = input
  if (!Number.isInteger(number) || number <= 0)
    return null
  const wideNeighbourGap = Math.max(maxGapMeters, input.maxNeighbourGapMeters ?? maxGapMeters)
  const sideSign = input.side === 'right' ? 1 : input.side === 'left' ? -1 : 0
  const sideOffset = sideSign * (input.sideOffsetMeters ?? 8)
  const hasGeom = Boolean(geometry && geometry.length >= 2)
  let sharedCum: number[] | undefined

  // A covering TIGER / address range within `maxGapMeters` (ranges keep the base limit, #416).
  const alongRange = (): InterpolationResult | null => {
    const counted = rangeNumber ?? number
    const from = range ? rangeStart(range) : 0
    if (range?.range && range.range.end > from && counted >= from && counted <= range.range.end) {
      // The range's own ends bound the answer too: it is there for numbers beyond the street's known points.
      const parityOk = range.range.parity === 'all' || (range.range.parity === 'odd') === (counted % 2 === 1)
      if (parityOk) {
        const a = entryPoint(range)
        const b = { lat: toDegrees(range.range.endLatE6), lng: toDegrees(range.range.endLngE6) }
        let gap = haversineMeters(a, b)
        let paAlong = 0
        let pbAlong = 0
        let alongGeom = false
        if (hasGeom) {
          sharedCum ??= cumulativeLengths(geometry!)
          const pa = projectAlongWithCum(a, geometry!, sharedCum)
          const pb = projectAlongWithCum(b, geometry!, sharedCum)
          // A centreline that stops short of the block would fold it onto its last point: follow the block's own line then.
          alongGeom = haversineMeters(a, { lat: pa.projLat, lng: pa.projLng }) <= MAX_RANGE_OFFSET_METERS
            && haversineMeters(b, { lat: pb.projLat, lng: pb.projLng }) <= MAX_RANGE_OFFSET_METERS
          if (alongGeom) {
            paAlong = pa.distanceAlongMeters
            pbAlong = pb.distanceAlongMeters
            gap = Math.abs(pbAlong - paAlong)
          }
        }
        if (gap <= maxGapMeters) {
          const t = (counted - from) / (range.range.end - from)
          const placed = alongGeom
            ? {
                location: pointAtDistanceWithCum(
                  geometry!,
                  sharedCum!,
                  paAlong + (pbAlong - paAlong) * t,
                  pbAlong < paAlong ? -sideOffset : sideOffset,
                ),
                usedGeometry: true,
              }
            : placeLinear(a, b, t, sideOffset)
          const location = streetBbox ? clampToBbox(placed.location, including(streetBbox, a, b)) : placed.location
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
  const inTwoParts = rangeNumber === undefined ? null : alongRange()
  if (inTwoParts)
    return inTwoParts

  // 1. Same-parity neighbours on both sides, within `maxGapMeters` and same locality.
  //    If farther than `maxGapMeters` but within `wideNeighbourGap`, keep as step 3
  //    so a covering range within `maxGapMeters` wins first (#416).
  let wideNeighbours: { a: LatLng, b: LatLng, paAlong: number, pbAlong: number } | undefined
  const crossLocality = Boolean(
    input.belowLocality && input.aboveLocality
    && input.belowLocality.trim().toLowerCase() !== input.aboveLocality.trim().toLowerCase(),
  )
  const placeBetween = (a: LatLng, b: LatLng, paAlong: number, pbAlong: number): InterpolationResult => {
    const t = (number - below!.number) / (above!.number - below!.number)
    const placed = hasGeom
      ? { location: pointAtDistanceWithCum(geometry!, sharedCum!, paAlong + (pbAlong - paAlong) * t, 0), usedGeometry: true }
      : placeLinear(a, b, t, 0)
    // The two houses bound the answer too: a street known by one point has businesses' houses beyond it (#322).
    const location = streetBbox ? clampToBbox(placed.location, including(streetBbox, a, b)) : placed.location
    return {
      location,
      confidence: 'interpolated',
      accuracy: 'interpolated',
      method: 'neighbours',
      usedGeometry: placed.usedGeometry,
      sources: sourcesOf(below!, above!),
    }
  }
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
    let gap: number
    let paAlong = 0
    let pbAlong = 0
    if (hasGeom) {
      sharedCum ??= cumulativeLengths(geometry!)
      paAlong = projectAlongWithCum(a, geometry!, sharedCum).distanceAlongMeters
      pbAlong = projectAlongWithCum(b, geometry!, sharedCum).distanceAlongMeters
      gap = Math.abs(pbAlong - paAlong)
    }
    else {
      gap = haversineMeters(a, b)
    }
    if (gap <= maxGapMeters)
      return placeBetween(a, b, paAlong, pbAlong)
    // The wider limit was measured between houses of one postcode: across two it holds far less often.
    if (gap <= wideNeighbourGap && below.postcode === above.postcode)
      wideNeighbours = { a, b, paAlong, pbAlong }
  }

  // 2. Covering range.
  const ranged = rangeNumber === undefined ? alongRange() : null
  if (ranged)
    return ranged

  // 3. Same-parity neighbours farther than `maxGapMeters`, up to `wideNeighbourGap` (#416).
  if (wideNeighbours)
    return placeBetween(wideNeighbours.a, wideNeighbours.b, wideNeighbours.paAlong, wideNeighbours.pbAlong)

  return null
}
