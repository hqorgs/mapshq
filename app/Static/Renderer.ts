/**
 * Server-side Static Images API renderer (#165): the request's parameters, and
 * the image. app/Static/draw.ts does the drawing, with ts-maps' static
 * renderer, and app/Static/worker.ts keeps it off the main thread.
 */

import type { StaticMapView } from 'ts-maps'
import type { TileReaderOptions, TileSource } from '../Tiles/TileReader'
import type { DrawRequest } from './draw'
import { config } from '@stacksjs/config'
import { mercatorX, mercatorY, staticMapView, staticMapZoom } from 'ts-maps'
import { buildBuiltinStyle } from '../Tiles/styles'
import { fetchTileBytes, tileSource } from '../Tiles/TileReader'
import { drawInWorker } from './worker'

export interface StaticMarker {
  lng: number
  lat: number
  color: [number, number, number]
  label?: string
}

export interface StaticPath {
  points: Array<{ lng: number, lat: number }>
  color: [number, number, number]
  fillColor?: [number, number, number]
  strokeWidth: number
}

export interface StaticRenderRequest {
  style: 'light' | 'dark'
  center?: { lng: number, lat: number }
  zoom?: number
  width: number
  height: number
  pixelRatio: 1 | 2
  markers: StaticMarker[]
  paths: StaticPath[]
}

export interface StaticRenderResult {
  png: Uint8Array
  /** How many tiles had something to draw. */
  tiles: number
  view: StaticMapView
  pixelWidth: number
  pixelHeight: number
  zoom: number
  etag: string
}

// --- Parameter parsers -------------------------------------------------------

export function parseSizeSpec(raw: string, maxWidth: number, maxHeight: number): { width: number, height: number, pixelRatio: 1 | 2 } | null {
  const m = /^(\d{2,4})x(\d{2,4})(@2x)?(?:\.png)?$/i.exec(raw.trim())
  if (!m) return null
  const width = Number(m[1])
  const height = Number(m[2])
  const pixelRatio: 1 | 2 = m[3] ? 2 : 1
  if (width < 64 || height < 64 || width > maxWidth || height > maxHeight) return null
  return { width, height, pixelRatio }
}

export function parsePositionSpec(raw: string): { auto: true } | { auto: false, lng: number, lat: number, zoom: number } | null {
  const s = raw.trim().toLowerCase()
  if (s === 'auto') return { auto: true }
  const parts = s.split(',').map(p => p.trim())
  if (parts.length !== 3 || parts.some(p => p === '')) return null
  const lng = Number(parts[0])
  const lat = Number(parts[1])
  const zoom = Number(parts[2])
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(zoom)) return null
  if (Math.abs(lng) > 180 || Math.abs(lat) > 85.0511 || zoom < 0 || zoom > 20) return null
  return { auto: false, lng, lat, zoom }
}

function parseHexRgb(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!hex) return fallback
  const c = hex.replace(/^#/, '')
  if (c.length === 3) {
    return [
      Number.parseInt(c[0]! + c[0]!, 16),
      Number.parseInt(c[1]! + c[1]!, 16),
      Number.parseInt(c[2]! + c[2]!, 16),
    ]
  }
  if (c.length === 6 && /^[0-9a-f]{6}$/i.test(c)) {
    return [
      Number.parseInt(c.slice(0, 2), 16),
      Number.parseInt(c.slice(2, 4), 16),
      Number.parseInt(c.slice(4, 6), 16),
    ]
  }
  return fallback
}

/** Decode a precision-5 encoded polyline string into `{ lng, lat }` coordinates. */
export function decodeEncodedPolyline(encoded: string, precision = 5): Array<{ lng: number, lat: number }> {
  const factor = 10 ** precision
  const pts: Array<{ lng: number, lat: number }> = []
  let index = 0
  let lat = 0
  let lng = 0
  while (index < encoded.length) {
    let shift = 0
    let result = 0
    let b = 0
    do {
      b = encoded.charCodeAt(index++) - 63
      result |= (b & 0x1F) << shift
      shift += 5
    } while (b >= 0x20 && index < encoded.length)
    lat += (result & 1) !== 0 ? ~(result >> 1) : (result >> 1)
    if (index >= encoded.length)
      break

    shift = 0
    result = 0
    do {
      b = encoded.charCodeAt(index++) - 63
      result |= (b & 0x1F) << shift
      shift += 5
    } while (b >= 0x20 && index < encoded.length)
    lng += (result & 1) !== 0 ? ~(result >> 1) : (result >> 1)

    pts.push({ lat: lat / factor, lng: lng / factor })
  }
  return pts
}

/** Parse marker specs like `pin-a+e11d48(-77.0365,38.8977)` or `-77.0365,38.8977`. */
export function parseMarkers(rawValues: readonly string[]): StaticMarker[] {
  const markers: StaticMarker[] = []
  for (const raw of rawValues) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const pin = /^pin(?:-([a-z0-9]{1,2}))?(?:\+([0-9a-f]{3,6}))?\((-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\)$/i.exec(trimmed)
    if (pin) {
      const lng = Number(pin[3])
      const lat = Number(pin[4])
      if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 85.0511) {
        markers.push({
          lng,
          lat,
          color: parseHexRgb(pin[2], [225, 29, 72]),
          ...(pin[1] ? { label: pin[1].toUpperCase() } : {}),
        })
      }
      continue
    }
    const simple = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(trimmed)
    if (simple) {
      const lng = Number(simple[1])
      const lat = Number(simple[2])
      if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 85.0511)
        markers.push({ lng, lat, color: [225, 29, 72] })
    }
  }
  return markers
}

/** Parse path specs like `path-3+2563eb(-77.04,38.89;-77.03,38.90)` or `path-3+2563eb(enc:...)`. */
export function parsePaths(rawValues: readonly string[]): StaticPath[] {
  const paths: StaticPath[] = []
  for (const raw of rawValues) {
    const m = /^path(?:-(\d{1,2}))?(?:\+([0-9a-f]{3,6}))?(?:\+([0-9a-f]{3,6}))?\((.+)\)$/i.exec(raw.trim())
    if (!m) continue
    const strokeWidth = Math.max(1, Math.min(12, m[1] ? Number(m[1]) : 3))
    const color = parseHexRgb(m[2], [37, 99, 235])
    const fillColor = m[3] ? parseHexRgb(m[3], [37, 99, 235]) : undefined
    const body = m[4]!
    let points: Array<{ lng: number, lat: number }> = []
    if (body.startsWith('enc:')) {
      points = decodeEncodedPolyline(body.slice(4))
    }
    else {
      for (const pair of body.split(';')) {
        const trimmedPair = pair.trim()
        if (!trimmedPair) continue
        const parts = trimmedPair.split(',').map(s => s.trim())
        if (parts.length !== 2 || !parts[0] || !parts[1]) continue
        const lng = Number(parts[0])
        const lat = Number(parts[1])
        if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 85.0511)
          points.push({ lng, lat })
      }
    }
    if (points.length >= 2)
      paths.push({ points, color, ...(fillColor ? { fillColor } : {}), strokeWidth })
  }
  return paths
}

// --- Drawing -----------------------------------------------------------------

/** What the caller asked to see: a centre and zoom, or everything it placed on the map. */
export function staticView(req: StaticRenderRequest): StaticMapView {
  if (req.center && req.zoom !== undefined) {
    const scale = 512 * 2 ** req.zoom
    return {
      left: mercatorX(req.center.lng) - req.width / 2 / scale,
      top: mercatorY(req.center.lat) - req.height / 2 / scale,
      scale,
    }
  }
  const points = [...req.markers.map(({ lng, lat }) => ({ lng, lat })), ...req.paths.flatMap(path => path.points)]
  const view = staticMapView(points, req.width, req.height, Math.min(40, req.width / 4, req.height / 4), 16)
  if (!view)
    throw new Error('auto position requires at least one marker or path')
  return view
}

/** Project `(lng, lat)` into the image's CSS pixels. */
export function projectToPixel(lng: number, lat: number, view: StaticMapView): { x: number, y: number } {
  return { x: (mercatorX(lng) - view.left) * view.scale, y: (mercatorY(lat) - view.top) * view.scale }
}

/** The built-in style with its vector sources on the current planet build. */
function styleFor(id: 'light' | 'dark', source: TileSource): DrawRequest['style'] {
  const style = structuredClone(buildBuiltinStyle(id).document) as unknown as DrawRequest['style']
  for (const [name, value] of Object.entries(style.sources)) {
    if (value.type === 'vector')
      style.sources[name] = { type: 'vector', tiles: [source.template], minzoom: source.minzoom, maxzoom: source.maxzoom }
  }
  return style
}

/**
 * Render a static PNG map: the planet tiles in the requested style, the
 * caller's paths and markers, and the credit.
 *
 * A worker draws it (static-map.worker.ts), at most `static.maxConcurrent` at
 * once and for at most `static.timeoutMs` each, so images never hold up the
 * typeahead; the next few wait in line. When a tile cannot be read the request is refused with 503: an
 * image with a hole in it would be cached for a day, and billed.
 */
export async function renderStaticPng(req: StaticRenderRequest, options: TileReaderOptions = {}): Promise<StaticRenderResult> {
  const view = staticView(req)
  const source = await tileSource(options)
  const { png, tiles } = await drawInWorker({
    style: styleFor(req.style, source),
    theme: req.style,
    width: req.width,
    height: req.height,
    pixelRatio: req.pixelRatio,
    view,
    markers: req.markers,
    paths: req.paths,
  }, {
    concurrency: config.mapshq.static.maxConcurrent,
    maxWaiting: config.mapshq.static.maxWaiting,
    waitMs: config.mapshq.static.waitMs,
    timeoutMs: config.mapshq.static.timeoutMs,
    readTile: (url, signal) => fetchTileBytes(url, { ...options, signal }),
  })
  return {
    png,
    tiles,
    view,
    pixelWidth: req.width * req.pixelRatio,
    pixelHeight: req.height * req.pixelRatio,
    zoom: staticMapZoom(view),
    etag: `"${new Bun.CryptoHasher('sha256').update(png).digest('hex').slice(0, 16)}"`,
  }
}
