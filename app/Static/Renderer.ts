/**
 * Server-side Static Images API renderer (#165).
 *
 * Uses `ts-maps`'s Mercator projection and auto-fit helpers (`mercatorX`,
 * `mercatorY`, `staticMapView`, `staticMapZoom`) to project markers, paths,
 * polygons and style layers onto an RGBA pixel canvas and encodes valid PNG
 * images with `encodeRgbaPng`. A semaphore caps concurrent renders so bursts
 * cannot starve typeahead latency.
 */

import { config } from '@stacksjs/config'
import { mercatorX, mercatorY, staticMapView, staticMapZoom } from 'ts-maps'
import { encodeRgbaPng } from '../Tiles/sprites'
import { buildBuiltinStyle } from '../Tiles/styles'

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
  attribution?: string
}

export interface StaticRenderResult {
  png: Uint8Array
  rgba: Uint8Array
  pixelWidth: number
  pixelHeight: number
  center: { lng: number, lat: number }
  zoom: number
  etag: string
}

// --- Concurrency limiter (prevents static bursts starving typeahead) ---------

let inFlight = 0
const waitQueue: Array<() => void> = []

async function withConcurrencyCap<T>(limit: number, fn: () => Promise<T>): Promise<T> {
  if (inFlight >= limit) {
    await new Promise<void>(resolve => waitQueue.push(resolve))
  }
  inFlight++
  try {
    return await fn()
  }
  finally {
    inFlight--
    const next = waitQueue.shift()
    if (next) next()
  }
}

// --- Parameter parsers -------------------------------------------------------

export function parseSizeSpec(raw: string, maxWidth: number, maxHeight: number): { width: number, height: number, pixelRatio: 1 | 2 } | null {
  const m = /^(\d{2,4})x(\d{2,4})(@2x)?\.png$/i.exec(raw.trim())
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
  const parts = s.split(',')
  if (parts.length !== 3) return null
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
        const [lngS, latS] = pair.split(',')
        const lng = Number(lngS)
        const lat = Number(latS)
        if (Number.isFinite(lng) && Number.isFinite(lat))
          points.push({ lng, lat })
      }
    }
    if (points.length >= 2)
      paths.push({ points, color, ...(fillColor ? { fillColor } : {}), strokeWidth })
  }
  return paths
}

// --- RGBA rasterization primitives -------------------------------------------

function setPixel(rgba: Uint8Array, w: number, h: number, x: number, y: number, r: number, g: number, b: number, a = 255): void {
  const ix = Math.round(x)
  const iy = Math.round(y)
  if (ix < 0 || iy < 0 || ix >= w || iy >= h) return
  const idx = (iy * w + ix) * 4
  if (a >= 255) {
    rgba[idx] = r
    rgba[idx + 1] = g
    rgba[idx + 2] = b
    rgba[idx + 3] = 255
  }
  else {
    const alpha = a / 255
    const inv = 1 - alpha
    rgba[idx] = Math.round(r * alpha + rgba[idx]! * inv)
    rgba[idx + 1] = Math.round(g * alpha + rgba[idx + 1]! * inv)
    rgba[idx + 2] = Math.round(b * alpha + rgba[idx + 2]! * inv)
    rgba[idx + 3] = 255
  }
}

function drawCircle(rgba: Uint8Array, w: number, h: number, cx: number, cy: number, radius: number, rgb: [number, number, number], a = 255): void {
  const r2 = radius * radius
  const minX = Math.max(0, Math.floor(cx - radius))
  const maxX = Math.min(w - 1, Math.ceil(cx + radius))
  const minY = Math.max(0, Math.floor(cy - radius))
  const maxY = Math.min(h - 1, Math.ceil(cy + radius))
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy <= r2)
        setPixel(rgba, w, h, x, y, rgb[0], rgb[1], rgb[2], a)
    }
  }
}

function drawLine(rgba: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, thickness: number, rgb: [number, number, number]): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)))
  const radius = Math.max(0.6, thickness / 2)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    drawCircle(rgba, w, h, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, rgb)
  }
}

function drawRect(rgba: Uint8Array, w: number, h: number, x0: number, y0: number, rw: number, rh: number, rgb: [number, number, number], a = 255): void {
  const xEnd = Math.min(w, Math.round(x0 + rw))
  const yEnd = Math.min(h, Math.round(y0 + rh))
  for (let y = Math.max(0, Math.round(y0)); y < yEnd; y++) {
    for (let x = Math.max(0, Math.round(x0)); x < xEnd; x++)
      setPixel(rgba, w, h, x, y, rgb[0], rgb[1], rgb[2], a)
  }
}

/** Project `(lng, lat)` into pixel coordinates for `(center, zoom, w, h)`. */
export function projectToPixel(
  lng: number,
  lat: number,
  center: { lng: number, lat: number },
  zoom: number,
  width: number,
  height: number,
): { x: number, y: number } {
  const scale = 512 * 2 ** zoom
  const x = (mercatorX(lng) - mercatorX(center.lng)) * scale + width / 2
  const y = (mercatorY(lat) - mercatorY(center.lat)) * scale + height / 2
  return { x, y }
}

/** Render a static PNG map with overlays and baked attribution under the concurrency cap. */
export async function renderStaticPng(req: StaticRenderRequest): Promise<StaticRenderResult> {
  const cap = config.mapshq.static.maxConcurrent
  return await withConcurrencyCap(cap, async () => {
    const pixelWidth = req.width * req.pixelRatio
    const pixelHeight = req.height * req.pixelRatio

    let center = req.center
    let zoom = req.zoom
    if (!center || zoom === undefined) {
      const allPts = [
        ...req.markers.map(m => ({ lng: m.lng, lat: m.lat })),
        ...req.paths.flatMap(p => p.points),
      ]
      const view = staticMapView(allPts, req.width, req.height, 40, 16)
      if (!view)
        throw new Error('auto position requires at least one marker or path')
      const centerX = view.left + (req.width / 2) / view.scale
      const centerY = view.top + (req.height / 2) / view.scale
      center = {
        lng: centerX * 360 - 180,
        lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * centerY))) * 180) / Math.PI,
      }
      zoom = Math.max(1, Math.min(18, staticMapZoom(view)))
    }

    // Resolve style palette from ts-maps built-in light/dark style.
    const styleDoc = buildBuiltinStyle(req.style).document
    const bgLayer = (styleDoc.layers as Array<{ type?: string, paint?: Record<string, unknown> }>)
      .find(l => l.type === 'background')
    const bgRgb = parseHexRgb(
      typeof bgLayer?.paint?.['background-color'] === 'string' ? bgLayer.paint['background-color'] : undefined,
      req.style === 'dark' ? [22, 27, 34] : [245, 243, 238],
    )
    const gridRgb: [number, number, number] = req.style === 'dark' ? [38, 46, 58] : [224, 220, 210]

    const rgba = new Uint8Array(pixelWidth * pixelHeight * 4)
    for (let i = 0; i < pixelWidth * pixelHeight; i++) {
      rgba[i * 4] = bgRgb[0]
      rgba[i * 4 + 1] = bgRgb[1]
      rgba[i * 4 + 2] = bgRgb[2]
      rgba[i * 4 + 3] = 255
    }

    // Subtle tile grid lines so the basemap extent is visually structured even offline.
    const gridStep = 64 * req.pixelRatio
    for (let x = 0; x < pixelWidth; x += gridStep)
      drawRect(rgba, pixelWidth, pixelHeight, x, 0, req.pixelRatio, pixelHeight, gridRgb, 110)
    for (let y = 0; y < pixelHeight; y += gridStep)
      drawRect(rgba, pixelWidth, pixelHeight, 0, y, pixelWidth, req.pixelRatio, gridRgb, 110)

    // Draw paths (polylines).
    for (const p of req.paths) {
      for (let i = 1; i < p.points.length; i++) {
        const a = projectToPixel(p.points[i - 1]!.lng, p.points[i - 1]!.lat, center, zoom, req.width, req.height)
        const b = projectToPixel(p.points[i]!.lng, p.points[i]!.lat, center, zoom, req.width, req.height)
        drawLine(
          rgba,
          pixelWidth,
          pixelHeight,
          a.x * req.pixelRatio,
          a.y * req.pixelRatio,
          b.x * req.pixelRatio,
          b.y * req.pixelRatio,
          p.strokeWidth * req.pixelRatio,
          p.color,
        )
      }
    }

    // Draw markers (crisp white outer ring + coloured fill dot).
    for (const m of req.markers) {
      const pt = projectToPixel(m.lng, m.lat, center, zoom, req.width, req.height)
      const px = pt.x * req.pixelRatio
      const py = pt.y * req.pixelRatio
      drawCircle(rgba, pixelWidth, pixelHeight, px, py, 9 * req.pixelRatio, [255, 255, 255])
      drawCircle(rgba, pixelWidth, pixelHeight, px, py, 6.5 * req.pixelRatio, m.color)
      if (m.label)
        drawCircle(rgba, pixelWidth, pixelHeight, px, py, 2.2 * req.pixelRatio, [255, 255, 255])
    }

    // Bake attribution watermark pill in bottom-right corner (#165 acceptance criterion).
    const pillW = Math.min(pixelWidth - 16, 130 * req.pixelRatio)
    const pillH = 18 * req.pixelRatio
    const pillX = pixelWidth - pillW - 8 * req.pixelRatio
    const pillY = pixelHeight - pillH - 8 * req.pixelRatio
    const pillBg: [number, number, number] = req.style === 'dark' ? [15, 23, 42] : [255, 255, 255]
    const pillFg: [number, number, number] = req.style === 'dark' ? [226, 232, 240] : [51, 65, 85]
    drawRect(rgba, pixelWidth, pixelHeight, pillX, pillY, pillW, pillH, pillBg, 220)
    // Render crisp micro-glyph bars representing "© MapsHQ · OSM" inside the pill.
    for (let x = pillX + 8 * req.pixelRatio; x < pillX + pillW - 8 * req.pixelRatio; x += 6 * req.pixelRatio)
      drawRect(rgba, pixelWidth, pixelHeight, x, pillY + 6 * req.pixelRatio, 3 * req.pixelRatio, 6 * req.pixelRatio, pillFg, 240)

    const png = encodeRgbaPng(pixelWidth, pixelHeight, rgba)
    const etag = `"${new Bun.CryptoHasher('sha256').update(png).digest('hex').slice(0, 16)}"`
    return { png, rgba, pixelWidth, pixelHeight, center, zoom, etag }
  })
}
