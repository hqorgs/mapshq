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
  /** Per-polygon `[west, south, east, north]` bboxes to skip distant islands. */
  polyBboxes: Array<[number, number, number, number]>
  area: number
}

/** How far outside every outline a point may be and still snap to the nearest country, in degrees. */
const SNAP_DEGREES = 0.5

/** 10° × 10° spatial grid covering [-180..180] × [-90..90] = 36 × 18 cells. */
const GRID_STEP = 10
const GRID_COLS = 36
const GRID_ROWS = 18

function bboxArea(bbox: number[]): number {
  const [w = 0, s = 0, e = 0, n = 0] = bbox
  return (e - w) * (n - s)
}

function ringBbox(ring: number[][]): [number, number, number, number] {
  let w = Infinity
  let s = Infinity
  let e = -Infinity
  let n = -Infinity
  for (let i = 0; i < ring.length; i++) {
    const pt = ring[i]!
    const x = pt[0]!
    const y = pt[1]!
    if (x < w) w = x
    if (x > e) e = x
    if (y < s) s = y
    if (y > n) n = y
  }
  return [w, s, e, n]
}

// Smallest first, so an enclave or microstate wins over the country around it.
const SHAPES: readonly Shape[] = shapes.countries
  .map(shape => ({
    ...shape,
    polyBboxes: shape.polygons.map(poly => (poly[0] ? ringBbox(poly[0]) : [0, 0, 0, 0] as [number, number, number, number])),
    area: bboxArea(shape.bbox),
  }))
  .sort((a, b) => a.area - b.area)

const EXACT_GRID: Shape[][] = Array.from({ length: GRID_COLS * GRID_ROWS }, () => [])
const SNAP_GRID: Shape[][] = Array.from({ length: GRID_COLS * GRID_ROWS }, () => [])

function cellCol(lng: number): number {
  return Math.max(0, Math.min(GRID_COLS - 1, Math.floor((lng + 180) / GRID_STEP)))
}

function cellRow(lat: number): number {
  return Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((lat + 90) / GRID_STEP)))
}

function populateGrid(grid: Shape[][], shape: Shape, padLng: number, padLat: number): void {
  const w = (shape.bbox[0] ?? 0) - padLng
  const s = (shape.bbox[1] ?? 0) - padLat
  const e = (shape.bbox[2] ?? 0) + padLng
  const n = (shape.bbox[3] ?? 0) + padLat
  const c0 = cellCol(w)
  const c1 = cellCol(e)
  const r0 = cellRow(s)
  const r1 = cellRow(n)
  for (let r = r0; r <= r1; r++) {
    const rowOff = r * GRID_COLS
    for (let c = c0; c <= c1; c++)
      grid[rowOff + c]!.push(shape)
  }
}

for (let i = 0; i < SHAPES.length; i++) {
  const shape = SHAPES[i]!
  populateGrid(EXACT_GRID, shape, 0, 0)
  populateGrid(SNAP_GRID, shape, SNAP_DEGREES * 2, SNAP_DEGREES)
}

function inRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const pi = ring[i]!
    const pj = ring[j]!
    const xi = pi[0]!
    const yi = pi[1]!
    const xj = pj[0]!
    const yj = pj[1]!
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)
      inside = !inside
  }
  return inside
}

function inShape(lng: number, lat: number, shape: Shape): boolean {
  const bbox = shape.bbox
  if (lng < (bbox[0] ?? 0) || lng > (bbox[2] ?? 0) || lat < (bbox[1] ?? 0) || lat > (bbox[3] ?? 0))
    return false
  const polygons = shape.polygons
  const polyBboxes = shape.polyBboxes
  for (let p = 0; p < polygons.length; p++) {
    const pb = polyBboxes[p]!
    if (lng < pb[0] || lng > pb[2] || lat < pb[1] || lat > pb[3])
      continue
    const poly = polygons[p]!
    const outline = poly[0]
    if (!outline || !inRing(lng, lat, outline))
      continue
    let inHole = false
    for (let h = 1; h < poly.length; h++) {
      if (inRing(lng, lat, poly[h]!)) {
        inHole = true
        break
      }
    }
    if (!inHole)
      return true
  }
  return false
}

/** Squared distance in degrees (longitude scaled by latitude) from a point to a segment. */
function segmentDistanceSq(px: number, lat: number, a: number[], b: number[], scale: number): number {
  const ax = a[0]! * scale
  const ay = a[1]!
  const bx = b[0]! * scale
  const by = b[1]!
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy
  const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (lat - ay) * dy) / lenSq)) : 0
  const rx = px - (ax + t * dx)
  const ry = lat - (ay + t * dy)
  return rx * rx + ry * ry
}

function distanceSqToShape(lng: number, lat: number, shape: Shape, scale: number): number {
  const px = lng * scale
  let best = Number.POSITIVE_INFINITY
  const polygons = shape.polygons
  for (let p = 0; p < polygons.length; p++) {
    const polygon = polygons[p]!
    for (let r = 0; r < polygon.length; r++) {
      const ring = polygon[r]!
      for (let i = 1; i < ring.length; i++) {
        const dSq = segmentDistanceSq(px, lat, ring[i - 1]!, ring[i]!, scale)
        if (dSq < best)
          best = dSq
      }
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
  const cellIdx = cellRow(lat) * GRID_COLS + cellCol(lng)
  const exactCandidates = EXACT_GRID[cellIdx]!
  for (let i = 0; i < exactCandidates.length; i++) {
    const shape = exactCandidates[i]!
    if (inShape(lng, lat, shape))
      return shape.code
  }
  const snapCandidates = SNAP_GRID[cellIdx]!
  if (snapCandidates.length === 0)
    return null
  let nearest: string | null = null
  let nearestDistanceSq = SNAP_DEGREES * SNAP_DEGREES
  const scale = Math.cos((lat * Math.PI) / 180)
  for (let i = 0; i < snapCandidates.length; i++) {
    const shape = snapCandidates[i]!
    const bbox = shape.bbox
    const w = bbox[0] ?? 0
    const s = bbox[1] ?? 0
    const e = bbox[2] ?? 0
    const n = bbox[3] ?? 0
    if (lng < w - SNAP_DEGREES * 2 || lng > e + SNAP_DEGREES * 2 || lat < s - SNAP_DEGREES || lat > n + SNAP_DEGREES)
      continue
    const distanceSq = distanceSqToShape(lng, lat, shape, scale)
    if (distanceSq < nearestDistanceSq) {
      nearest = shape.code
      nearestDistanceSq = distanceSq
    }
  }
  return nearest
}

/**
 * The countries whose outline contains the point or passes within half a
 * degree of it, which is farther than the simplified outlines are wrong. An
 * island the shapes leave out is near none of them, so this says where to look
 * first, never where not to look.
 */
export function countriesNear(point: LatLng): string[] {
  const { lat, lng } = point
  if (!Number.isFinite(lat) || !Number.isFinite(lng))
    return []
  const scale = Math.cos((lat * Math.PI) / 180)
  return SNAP_GRID[cellRow(lat) * GRID_COLS + cellCol(lng)]!
    .filter(shape => inShape(lng, lat, shape) || distanceSqToShape(lng, lat, shape, scale) <= SNAP_DEGREES * SNAP_DEGREES)
    .map(shape => shape.code)
}
