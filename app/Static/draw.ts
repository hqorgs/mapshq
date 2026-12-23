/**
 * One static map, drawn (#165): the basemap by ts-maps' own static renderer,
 * from the same tiles and style as the interactive map, then the caller's
 * paths and markers and the credit, as one SVG that ts-svg turns into a PNG.
 *
 * It computes for up to seconds on a large image, so `static-map.worker.ts`
 * runs it, never the API's main thread.
 */
import type { StaticMapOptions, StaticMapView } from 'ts-maps'
import type { StaticMarker, StaticPath } from './Renderer'
import { svgToPng } from '@stacksjs/ts-svg'
import { mercatorX, mercatorY, renderStaticMap, staticMapSvg } from 'ts-maps'
import { CAP_CENTER, lettering } from './lettering'

type StaticMapLabel = Parameters<NonNullable<StaticMapOptions['renderLabel']>>[0]

/** The credit the tiles need (licence row S43), in the lines a narrow image breaks it into. */
export const STATIC_CREDIT = ['© MapsHQ', '© OpenMapTiles', '© OpenStreetMap contributors'] as const

export interface DrawRequest {
  style: StaticMapOptions['style']
  theme: 'light' | 'dark'
  width: number
  height: number
  pixelRatio: 1 | 2
  view: StaticMapView
  markers: StaticMarker[]
  paths: StaticPath[]
}

const rgb = (color: readonly number[]): string => `rgb(${color.join(',')})`
const n = (value: number): string => String(Math.round(value * 100) / 100)

function label({ text, x, y, size, anchor, weight, italic, color, haloColor, haloWidth, opacity, letterSpacing }: StaticMapLabel): string {
  const face = italic ? 'italic' : weight >= 600 ? 'semibold' : 'regular'
  const measured = lettering(text, 0, 0, size, face, letterSpacing)
  if (!measured)
    return ''
  const left = anchor === 'start' ? x : anchor === 'end' ? x - measured.width : x - measured.width / 2
  const { d } = lettering(text, left, y + size * CAP_CENTER, size, face, letterSpacing)!
  const halo = haloWidth > 0
    ? `<path d="${d}" fill="none" stroke="${haloColor}" stroke-width="${n(haloWidth * 2)}" stroke-linejoin="round"/>`
    : ''
  return `<g${opacity < 1 ? ` opacity="${n(opacity)}"` : ''}>${halo}<path d="${d}" fill="${color}"/></g>`
}

/** The credit's lines, size and box: one line where it fits, else one per name, smaller on a very narrow image. */
export function creditLayout(width: number, height: number): { lines: string[], size: number, box: [number, number, number, number] } {
  const widest = (lines: string[], size: number): number => Math.max(...lines.map(line => lettering(line, 0, 0, size)!.width))
  let lines = [STATIC_CREDIT.join(' ')]
  let size = 10
  if (widest(lines, size) + 12 > width) {
    lines = [...STATIC_CREDIT]
    size = Math.min(10, (width - 8) / (widest(lines, 1)))
  }
  const boxWidth = Math.min(width, widest(lines, size) + 12)
  const boxHeight = lines.length * size * 1.4 + 4
  return { lines, size, box: [width - boxWidth, height - boxHeight, width, height] }
}

function credit(theme: 'light' | 'dark', width: number, height: number): string {
  const { lines, size, box: [left, top, right, bottom] } = creditLayout(width, height)
  const [paper, ink] = theme === 'dark' ? ['#0f172a', '#e2e8f0'] : ['#ffffff', '#334155']
  const text = lines.map((line, index) =>
    lettering(line, right - 6 - lettering(line, 0, 0, size)!.width, top + 2 + size * (1.4 * index + 0.7 + CAP_CENTER), size)!.d).join('')
  return `<rect x="${n(left)}" y="${n(top)}" width="${n(right - left)}" height="${n(bottom - top)}" fill="${paper}" fill-opacity="0.85"/><path d="${text}" fill="${ink}"/>`
}

/** Draw the map. Tiles are asked for through `fetch`, by the URLs the style names. */
export async function drawStaticMap(request: DrawRequest, fetch: NonNullable<StaticMapOptions['fetch']>): Promise<{ png: Uint8Array, tiles: number }> {
  const { width, height, pixelRatio, view, theme } = request
  const project = ({ lng, lat }: { lng: number, lat: number }): [number, number] => [
    (mercatorX(lng) - view.left) * view.scale,
    (mercatorY(lat) - view.top) * view.scale,
  ]
  const lines = request.paths.map(path => path.points.map(project))
  const pins = request.markers.map(marker => ({ ...marker, at: project(marker) }))

  const map = await renderStaticMap({
    style: request.style,
    width,
    height,
    view,
    fetch,
    renderLabel: label,
    reserve: [
      creditLayout(width, height).box,
      ...pins.map(({ at: [x, y] }): [number, number, number, number] => [x - 11, y - 11, x + 11, y + 11]),
    ],
    ...(lines.length ? { avoid: lines } : {}),
  })

  const overlays = request.paths.map((path, index) => {
    const d = lines[index]!.map(([x, y], at) => `${at ? 'L' : 'M'}${n(x)} ${n(y)}`).join('')
    const area = path.fillColor ? `<path d="${d}Z" fill="${rgb(path.fillColor)}" fill-opacity="0.3"/>` : ''
    return `${area}<path d="${d}" fill="none" stroke="${rgb(path.color)}" stroke-width="${path.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`
  })
  for (const { at: [x, y], color, label: letters } of pins) {
    overlays.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${letters ? 11 : 9}" fill="#ffffff"/><circle cx="${n(x)}" cy="${n(y)}" r="${letters ? 9 : 6.5}" fill="${rgb(color)}"/>`)
    const size = letters && letters.length > 1 ? 9 : 11
    const measured = letters ? lettering(letters, 0, 0, size, 'semibold') : null
    if (measured)
      overlays.push(`<path d="${lettering(letters!, x - measured.width / 2, y + size * CAP_CENTER, size, 'semibold')!.d}" fill="#ffffff"/>`)
  }

  const svg = staticMapSvg({ ...map, markup: `${map.markup}${overlays.join('')}${credit(theme, width, height)}` }, width, height)
  return { png: new Uint8Array(svgToPng(svg, { width: width * pixelRatio, height: height * pixelRatio })), tiles: map.tiles }
}
