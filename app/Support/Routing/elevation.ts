/**
 * Elevation DEM tile sampler and route profile builder (#178, ADR 0007).
 *
 * Reads Terrarium or Mapbox RGB raster-DEM tiles with bilinear interpolation
 * via `ts-maps` (`decodeElevationGrid`, `sampleElevationBilinear`) and returns
 * `null` for points outside DEM coverage rather than zero.
 */

import type { LatLngPoint } from './engine'
import { config } from '@stacksjs/config'
import { decodeElevationGrid, sampleElevationBilinear } from 'ts-maps'
import { haversineMeters } from './engine'

export interface DecodedDemTile {
  size: number
  /** RGBA pixel buffer (`size * size * 4`). */
  rgba: Uint8Array
  encoding: 'terrarium' | 'mapbox'
}

export interface DemTileProvider {
  getTile: (z: number, x: number, y: number) => Promise<DecodedDemTile | null>
}

export interface ElevationProfilePoint {
  lat: number
  lng: number
  distance: number
  elevation: number | null
}

export interface ElevationProfileResult {
  points: ElevationProfilePoint[]
  totalDistance: number
  ascent: number
  descent: number
  minElevation: number | null
  maxElevation: number | null
}

/** Encode a height in metres into Terrarium `[R, G, B]` bytes (inverse of `(R*256 + G + B/256) - 32768`). */
export function encodeTerrariumRgb(meters: number): [number, number, number] {
  const shifted = Math.max(0, Math.min(65535.996, meters + 32768))
  const r = Math.floor(shifted / 256)
  const g = Math.floor(shifted - r * 256)
  const b = Math.round((shifted - r * 256 - g) * 256) & 0xFF
  return [r, g, b]
}

/** Convert WGS84 `(lat, lng)` to fractional Web Mercator tile coordinates at zoom `z`. */
export function latLngToFractionalTile(lat: number, lng: number, z: number): { x: number, y: number } {
  const n = 2 ** z
  const fx = ((lng + 180) / 360) * n
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat))
  const rad = (clampedLat * Math.PI) / 180
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
  return { x: fx, y: fy }
}

/** Sample a single elevation value in metres from a decoded DEM tile using bilinear interpolation. */
export function sampleDemTile(tile: DecodedDemTile, u: number, v: number): number {
  const grid = decodeElevationGrid(tile.rgba, tile.encoding)
  return sampleElevationBilinear(grid, tile.size, u * (tile.size - 1), v * (tile.size - 1))
}

let activeDemProvider: DemTileProvider | null = null

export function setDemTileProvider(provider: DemTileProvider | null): void {
  activeDemProvider = provider
}

export function demTileProvider(): DemTileProvider {
  if (activeDemProvider) return activeDemProvider
  return {
    async getTile() {
      return null
    },
  }
}

/** Look up surface heights (metres above sea level, or `null` outside coverage) for a list of points (#178). */
export async function getElevations(
  points: readonly LatLngPoint[],
  options?: { zoom?: number, provider?: DemTileProvider },
): Promise<Array<number | null>> {
  const z = options?.zoom ?? Number(config.mapshq.terrain.maxzoom ?? 11)
  const provider = options?.provider ?? demTileProvider()
  const tileCache = new Map<string, DecodedDemTile | null>()
  const out: Array<number | null> = []

  for (const pt of points) {
    const { x: fx, y: fy } = latLngToFractionalTile(pt.lat, pt.lng, z)
    const tx = Math.floor(fx)
    const ty = Math.floor(fy)
    const key = `${z}/${tx}/${ty}`
    let tile = tileCache.get(key)
    if (tile === undefined) {
      tile = await provider.getTile(z, tx, ty)
      tileCache.set(key, tile)
    }
    if (!tile) {
      out.push(null)
      continue
    }
    const u = Math.max(0, Math.min(1, fx - tx))
    const v = Math.max(0, Math.min(1, fy - ty))
    const meters = sampleDemTile(tile, u, v)
    out.push(Number.isFinite(meters) ? Math.round(meters * 10) / 10 : null)
  }

  return out
}

/** Resample a polyline into `samples` evenly spaced points by cumulative haversine distance. */
export function resampleLine(line: readonly LatLngPoint[], samples: number): Array<{ lat: number, lng: number, distance: number }> {
  if (line.length === 0) return []
  if (line.length === 1 || samples <= 1)
    return [{ lat: line[0]!.lat, lng: line[0]!.lng, distance: 0 }]

  const cumDist: number[] = [0]
  for (let i = 1; i < line.length; i++)
    cumDist.push(cumDist[i - 1]! + haversineMeters(line[i - 1]!, line[i]!))

  const total = cumDist[cumDist.length - 1]!
  const out: Array<{ lat: number, lng: number, distance: number }> = []
  let seg = 0

  for (let k = 0; k < samples; k++) {
    const target = samples === 1 ? 0 : (total * k) / (samples - 1)
    while (seg < cumDist.length - 2 && cumDist[seg + 1]! < target)
      seg++
    const segLen = cumDist[seg + 1]! - cumDist[seg]!
    const t = segLen > 0 ? Math.max(0, Math.min(1, (target - cumDist[seg]!) / segLen)) : 0
    const a = line[seg]!
    const b = line[seg + 1]!
    out.push({
      lat: a.lat + (b.lat - a.lat) * t,
      lng: a.lng + (b.lng - a.lng) * t,
      distance: Math.round(target * 10) / 10,
    })
  }
  return out
}

/** Build an evenly spaced elevation profile with cumulative ascent and descent (#178). */
export async function buildElevationProfile(
  line: readonly LatLngPoint[],
  samples: number,
  options?: { zoom?: number, provider?: DemTileProvider },
): Promise<ElevationProfileResult> {
  const resampled = resampleLine(line, samples)
  const heights = await getElevations(resampled, options)
  const points: ElevationProfilePoint[] = resampled.map((pt, i) => ({
    lat: pt.lat,
    lng: pt.lng,
    distance: pt.distance,
    elevation: heights[i] ?? null,
  }))

  let ascent = 0
  let descent = 0
  let minElevation: number | null = null
  let maxElevation: number | null = null
  let prev: number | null = null

  for (const pt of points) {
    if (pt.elevation === null) continue
    if (minElevation === null || pt.elevation < minElevation) minElevation = pt.elevation
    if (maxElevation === null || pt.elevation > maxElevation) maxElevation = pt.elevation
    if (prev !== null) {
      const diff = pt.elevation - prev
      if (diff > 0) ascent += diff
      else if (diff < 0) descent += -diff
    }
    prev = pt.elevation
  }

  return {
    points,
    totalDistance: resampled.length > 0 ? resampled[resampled.length - 1]!.distance : 0,
    ascent: Math.round(ascent * 10) / 10,
    descent: Math.round(descent * 10) / 10,
    minElevation,
    maxElevation,
  }
}
