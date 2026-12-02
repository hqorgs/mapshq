/**
 * Point-to-country lookup (#48) over the bundled simplified shapes in
 * `resources/data/country-shapes.json`, loaded once when the module is
 * first imported.
 *
 * The shapes are Natural Earth 1:110m, so a point within a few kilometres
 * of a border can resolve to the neighbour. That is acceptable for what
 * this serves: choosing which country's address conventions to read a
 * query with, never a filter.
 */

import type { LatLng } from '../StreetIndex'
import shapes from '../../../resources/data/country-shapes.json'

interface Shape {
  code: string
  /** `[west, south, east, north]`. */
  bbox: number[]
  /** Polygons of rings of `[lng, lat]`; the first ring is the outline, the rest are holes. */
  polygons: number[][][][]
  area: number
}

/** How far outside every outline a point may be and still snap to the nearest country, in degrees. */
const SNAP_DEGREES = 0.5

function bboxArea(bbox: number[]): number {
  const [w = 0, s = 0, e = 0, n = 0] = bbox
  return (e - w) * (n - s)
}

// Smallest first, so an enclave or microstate wins over the country around it.
const SHAPES: readonly Shape[] = shapes.countries
  .map(shape => ({ ...shape, area: bboxArea(shape.bbox) }))
  .sort((a, b) => a.area - b.area)

function inRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number]
    const [xj, yj] = ring[j] as [number, number]
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)
      inside = !inside
  }
  return inside
}

function inShape(lng: number, lat: number, shape: Shape): boolean {
  const [w = 0, s = 0, e = 0, n = 0] = shape.bbox
  if (lng < w || lng > e || lat < s || lat > n)
    return false
  return shape.polygons.some(([outline, ...holes]) => !!outline && inRing(lng, lat, outline) && !holes.some(hole => inRing(lng, lat, hole)))
}

/** Distance in degrees (longitude scaled by latitude) from a point to a segment. */
function segmentDistance(lng: number, lat: number, a: number[], b: number[], scale: number): number {
  const ax = a[0]! * scale
  const ay = a[1]!
  const bx = b[0]! * scale
  const by = b[1]!
  const px = lng * scale
  const dx = bx - ax
  const dy = by - ay
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (lat - ay) * dy) / (dx * dx + dy * dy))) : 0
  return Math.hypot(px - (ax + t * dx), lat - (ay + t * dy))
}

function distanceToShape(lng: number, lat: number, shape: Shape): number {
  const scale = Math.cos((lat * Math.PI) / 180)
  let best = Number.POSITIVE_INFINITY
  for (const polygon of shape.polygons) {
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++)
        best = Math.min(best, segmentDistance(lng, lat, ring[i - 1]!, ring[i]!, scale))
    }
  }
  return best
}

/**
 * The ISO 3166-1 alpha-2 code (upper case) of the country containing the
 * point, the nearest country when the point is just off a simplified
 * coastline, or `null` (open sea, or outside the bundled region).
 */
export function countryAt(point: LatLng): string | null {
  const { lat, lng } = point
  if (!Number.isFinite(lat) || !Number.isFinite(lng))
    return null
  for (const shape of SHAPES) {
    if (inShape(lng, lat, shape))
      return shape.code
  }
  let nearest: string | null = null
  let nearestDistance = SNAP_DEGREES
  for (const shape of SHAPES) {
    const [w = 0, s = 0, e = 0, n = 0] = shape.bbox
    if (lng < w - SNAP_DEGREES * 2 || lng > e + SNAP_DEGREES * 2 || lat < s - SNAP_DEGREES || lat > n + SNAP_DEGREES)
      continue
    const distance = distanceToShape(lng, lat, shape)
    if (distance < nearestDistance) {
      nearest = shape.code
      nearestDistance = distance
    }
  }
  return nearest
}
