/**
 * Regional PMTiles extract estimation, cutting, signing and pre-built region
 * definitions (#171).
 *
 * Reads tiles read-only from the existing planet PMTiles archive via
 * `ts-maps/server` (`PMTiles`, `sourceFromLocation`) and writes a standalone
 * PMTiles archive via `writePMTiles` with byte-identical tile payloads,
 * attribution and build date embedded in the archive metadata.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { config } from '@stacksjs/config'
import { Compression, PMTiles, sourceFromLocation, TileType, writePMTiles } from 'ts-maps/server'

export type Bbox = [west: number, south: number, east: number, north: number]

/** Approximate bounding boxes for pre-built launch-country extracts (`region` codes). */
export const REGION_EXTRACT_BBOXES: Readonly<Record<string, Bbox>> = {
  US: [-125.0, 24.4, -66.9, 49.4],
  CA: [-141.0, 41.7, -52.6, 70.0],
  MX: [-118.4, 14.5, -86.7, 32.7],
  GB: [-8.6, 49.9, 1.8, 60.9],
  FR: [-5.2, 41.3, 9.6, 51.1],
  DE: [5.9, 47.3, 15.0, 55.1],
  ES: [-9.3, 36.0, 4.3, 43.8],
  IT: [6.6, 36.6, 18.5, 47.1],
  NL: [3.3, 50.7, 7.2, 53.6],
  BE: [2.5, 49.5, 6.4, 51.5],
  CH: [5.9, 45.8, 10.5, 47.8],
  AT: [9.5, 46.4, 17.2, 49.0],
  PL: [14.1, 49.0, 24.2, 54.9],
  SE: [10.9, 55.3, 24.2, 69.1],
  NO: [4.5, 57.9, 31.1, 71.2],
  FI: [20.5, 59.8, 31.6, 70.1],
  DK: [8.0, 54.5, 15.2, 57.8],
  IE: [-10.5, 51.4, -5.9, 55.4],
  PT: [-9.5, 36.9, -6.2, 42.2],
  LU: [5.7, 49.4, 6.6, 50.2],
}

const AVG_MVT_BYTES = 18_432

function lonToTileX(lon: number, z: number): number {
  const n = 2 ** z
  return Math.max(0, Math.min(n - 1, Math.floor(((lon + 180) / 360) * n)))
}

function latToTileY(lat: number, z: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat))
  const rad = (clamped * Math.PI) / 180
  const n = 2 ** z
  return Math.max(0, Math.min(n - 1, Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)))
}

/** Enumerate all `(z, x, y)` Web Mercator tile coordinates intersecting `bbox` across `minZoom..maxZoom`. */
export function tilesInBbox(bbox: Bbox, minZoom: number, maxZoom: number): Array<{ z: number, x: number, y: number }> {
  const [west, south, east, north] = bbox
  const out: Array<{ z: number, x: number, y: number }> = []
  for (let z = minZoom; z <= maxZoom; z++) {
    const x0 = lonToTileX(west, z)
    const x1 = lonToTileX(east, z)
    const y0 = latToTileY(north, z)
    const y1 = latToTileY(south, z)
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++)
        out.push({ z, x, y })
    }
  }
  return out
}

/** Count tiles and estimate archive size in bytes BEFORE dispatching any extract job (#171). */
export function estimateExtractSize(bbox: Bbox, minZoom: number, maxZoom: number): { tileCount: number, estimatedBytes: number } {
  const [west, south, east, north] = bbox
  let tileCount = 0
  for (let z = minZoom; z <= maxZoom; z++) {
    const x0 = lonToTileX(west, z)
    const x1 = lonToTileX(east, z)
    const y0 = latToTileY(north, z)
    const y1 = latToTileY(south, z)
    tileCount += (x1 - x0 + 1) * (y1 - y0 + 1)
  }
  return {
    tileCount,
    estimatedBytes: Math.max(4096, tileCount * AVG_MVT_BYTES),
  }
}

export interface CutExtractOptions {
  /** Read-only source PMTiles path or URL (never mutated). */
  sourceLocation: string
  /** Destination path inside MapsHQ-owned extract storage. */
  outFile: string
  bbox: Bbox
  minZoom: number
  maxZoom: number
  planetDate?: string
  name?: string
}

export interface CutExtractResult {
  file: string
  tileCount: number
  bytes: number
  planetDate: string
}

/**
 * Cut a standalone regional PMTiles extract from `sourceLocation` with
 * byte-identical tiles and embedded attribution + build date (#171).
 */
export async function cutPmtilesExtract(options: CutExtractOptions): Promise<CutExtractResult> {
  const source = sourceFromLocation(options.sourceLocation)
  let header: Awaited<ReturnType<PMTiles['getHeader']>>
  const tiles: Array<{ z: number, x: number, y: number, data: Uint8Array }> = []

  try {
    const archive = new PMTiles(source)
    header = await archive.getHeader()
    const coords = tilesInBbox(options.bbox, options.minZoom, options.maxZoom)

    for (const c of coords) {
      const res = await archive.getTile(c.z, c.x, c.y)
      if (res && res.data.byteLength > 0) {
        tiles.push({ z: c.z, x: c.x, y: c.y, data: new Uint8Array(res.data) })
      }
    }
  }
  finally {
    if ('close' in source && typeof source.close === 'function')
      await source.close()
  }

  if (tiles.length === 0)
    throw new Error('No tiles found in source archive for the requested bounding box and zoom range')

  const planetDate = options.planetDate ?? new Date().toISOString().slice(0, 10)
  const centerLng = (options.bbox[0] + options.bbox[2]) / 2
  const centerLat = (options.bbox[1] + options.bbox[3]) / 2
  const archiveBytes = await writePMTiles(tiles, {
    tileType: header.tileType ?? TileType.Mvt,
    tileCompression: header.tileCompression === Compression.None ? Compression.None : Compression.Gzip,
    bounds: options.bbox,
    center: [centerLng, centerLat, Math.min(options.maxZoom, Math.max(options.minZoom, Math.floor((options.minZoom + options.maxZoom) / 2)))],
    metadata: {
      name: options.name ?? 'MapsHQ Regional Extract',
      attribution: '© MapsHQ, © OpenStreetMap contributors (ODbL 1.0)',
      licence: 'ODbL-1.0',
      planet_date: planetDate,
      minzoom: options.minZoom,
      maxzoom: options.maxZoom,
    },
  })

  mkdirSync(dirname(options.outFile), { recursive: true })
  writeFileSync(options.outFile, archiveBytes)
  return {
    file: options.outFile,
    tileCount: tiles.length,
    bytes: archiveBytes.byteLength,
    planetDate,
  }
}

// --- Expiring HMAC download URL signing --------------------------------------

function signingKey(): string {
  return String(config.app.key || 'mapshq-extract-signing-key')
}

export function signExtractDownload(publicId: string, expiresEpochSec: number): string {
  return createHmac('sha256', signingKey())
    .update(`extract:${publicId}:${expiresEpochSec}`)
    .digest('hex')
    .slice(0, 32)
}

export function verifyExtractDownload(publicId: string, expiresEpochSec: number, sig: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!Number.isFinite(expiresEpochSec) || expiresEpochSec < nowSec) return false
  const expected = signExtractDownload(publicId, expiresEpochSec)
  if (sig.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
}

export function extractDownloadUrl(publicId: string, expiresAtIso: string): string {
  const raw = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
  const origin = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  const exp = Math.floor(Date.parse(expiresAtIso) / 1000)
  const sig = signExtractDownload(publicId, exp)
  return `${origin}/v1/extracts/${publicId}/download?exp=${exp}&sig=${sig}`
}

/** Return the pre-built archive path for `region` if one exists on disk. */
export function prebuiltRegionPath(region: string, maxZoom: number): string | null {
  const file = `${config.mapshq.extracts.dir}/prebuilt/${region.toUpperCase()}-z${maxZoom}.pmtiles`
  return existsSync(file) ? file : null
}
