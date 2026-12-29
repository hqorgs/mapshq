/**
 * Country outlines for the coverage map (#128).
 *
 * The coverage page colours each country by the level of its data, so it needs
 * one polygon per country. They come from Natural Earth's 1:50m admin-0
 * countries, which are in the public domain (docs/legal/data-licences.md, S40):
 * the outlines carry no share-alike duty, unlike Overture divisions (ODbL,
 * S28), and they are only drawn, never joined to the search index.
 *
 * The build writes `countries.geojson` into the release directory, next to the
 * index it describes, keeping only the countries the release reports on and
 * rounding coordinates to 0.01° (about a kilometre), far below what a world map
 * shows. A release without the file still serves; the page then shows the
 * table without the map.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { downloadFile } from './Downloads'

export const NATURAL_EARTH_VERSION = 'v5.1.2'
export const NATURAL_EARTH_COUNTRIES_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NATURAL_EARTH_VERSION}/geojson/ne_50m_admin_0_countries.geojson`
/** The credit Natural Earth asks for (it is not required by the licence). */
export const NATURAL_EARTH_CREDIT = 'Made with Natural Earth'
export const COUNTRY_SHAPES_FILE = 'countries.geojson'
/** Decimal places kept: 0.01° is about 1.1 km at the equator. */
const DIGITS = 2

export type Position = [number, number]
export type ShapeGeometry =
  | { type: 'Polygon', coordinates: Position[][] }
  | { type: 'MultiPolygon', coordinates: Position[][][] }

export interface ShapeFeature {
  type: 'Feature'
  properties: { code: string }
  geometry: ShapeGeometry
}

export interface CountryShapes {
  type: 'FeatureCollection'
  /** Where the outlines come from, with the version. */
  source: string
  features: ShapeFeature[]
}

interface SourceFeature {
  properties?: Record<string, unknown> | null
  geometry?: { type?: string, coordinates?: unknown } | null
}

/**
 * A Natural Earth feature's ISO alpha-2 code. `ISO_A2_EH` first: plain `ISO_A2`
 * is `-99` for France and Norway, whose overseas parts make the strict code
 * ambiguous in the source.
 */
export function shapeCode(properties: Record<string, unknown> | null | undefined): string | null {
  for (const key of ['ISO_A2_EH', 'ISO_A2', 'WB_A2']) {
    const value = properties?.[key]
    if (typeof value === 'string' && /^[A-Z]{2}$/.test(value))
      return value
  }
  return null
}

const factor = 10 ** DIGITS
const round = (n: number) => Math.round(n * factor) / factor

/** A ring rounded, without repeated points; null when too few points are left to enclose an area. */
function roundRing(ring: unknown): Position[] | null {
  if (!Array.isArray(ring))
    return null
  const out: Position[] = []
  for (const point of ring) {
    if (!Array.isArray(point) || typeof point[0] !== 'number' || typeof point[1] !== 'number')
      return null
    const next: Position = [round(point[0]), round(point[1])]
    const last = out[out.length - 1]
    if (!last || last[0] !== next[0] || last[1] !== next[1])
      out.push(next)
  }
  if (out.length > 1) {
    const [first, last] = [out[0]!, out[out.length - 1]!]
    if (first[0] !== last[0] || first[1] !== last[1])
      out.push([first[0], first[1]])
  }
  return out.length >= 4 ? out : null
}

/** A polygon rounded; null when its outer ring collapsed (an island smaller than the rounding). */
function roundPolygon(polygon: unknown): Position[][] | null {
  if (!Array.isArray(polygon))
    return null
  const [outer, ...holes] = polygon.map(roundRing)
  if (!outer)
    return null
  return [outer, ...holes.filter((h): h is Position[] => h !== null)]
}

function roundGeometry(geometry: SourceFeature['geometry']): ShapeGeometry | null {
  if (geometry?.type === 'Polygon') {
    const polygon = roundPolygon(geometry.coordinates)
    return polygon ? { type: 'Polygon', coordinates: polygon } : null
  }
  if (geometry?.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    const polygons = geometry.coordinates.map(roundPolygon).filter((p): p is Position[][] => p !== null)
    if (polygons.length === 0)
      return null
    return polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0]! } : { type: 'MultiPolygon', coordinates: polygons }
  }
  return null
}

/** The outlines of `codes` from a Natural Earth admin-0 FeatureCollection, sorted by code. */
export function countryShapes(source: unknown, codes: Iterable<string>, label = `Natural Earth ${NATURAL_EARTH_VERSION} admin-0 countries 1:50m`): CountryShapes {
  const wanted = new Set([...codes].map(c => c.toUpperCase()))
  const features = (source as { features?: unknown })?.features
  if (!Array.isArray(features))
    throw new TypeError('Not a GeoJSON FeatureCollection')
  const byCode = new Map<string, ShapeFeature>()
  for (const feature of features as SourceFeature[]) {
    const code = shapeCode(feature?.properties)
    if (!code || !wanted.has(code) || byCode.has(code))
      continue
    const geometry = roundGeometry(feature.geometry)
    if (geometry)
      byCode.set(code, { type: 'Feature', properties: { code }, geometry })
  }
  return {
    type: 'FeatureCollection',
    source: label,
    features: [...byCode.values()].sort((a, b) => a.properties.code.localeCompare(b.properties.code)),
  }
}

export interface BuildCountryShapesOptions {
  /** Upper-case ISO codes the release reports on. */
  codes: Iterable<string>
  /** The release directory; `countries.geojson` is written there. */
  outDir: string
  /** Where the Natural Earth download is kept between builds. */
  cacheDir: string
  fetch?: typeof fetch
}

export interface CountryShapesReport {
  file: string
  countries: number
  /** Codes asked for that Natural Earth has no outline for. */
  missing: string[]
}

/** The Natural Earth countries file, from the cache when this version was fetched before. */
async function naturalEarth(cacheDir: string, fetchImpl: typeof fetch): Promise<unknown> {
  const file = join(cacheDir, `natural-earth-${NATURAL_EARTH_VERSION}-admin0-50m.geojson`)
  if (existsSync(file))
    return JSON.parse(readFileSync(file, 'utf8'))
  mkdirSync(dirname(file), { recursive: true })
  const partial = `${file}.${process.pid}.part`
  await downloadFile(NATURAL_EARTH_COUNTRIES_URL, partial, 'Natural Earth countries: download', { fetch: fetchImpl })
  const value = JSON.parse(readFileSync(partial, 'utf8')) as unknown
  renameSync(partial, file)
  return value
}

/** Writes the release's `countries.geojson`. */
export async function buildCountryShapes(options: BuildCountryShapesOptions): Promise<CountryShapesReport> {
  const codes = [...new Set([...options.codes].map(c => c.toUpperCase()))]
  const shapes = countryShapes(await naturalEarth(options.cacheDir, options.fetch ?? fetch), codes)
  mkdirSync(options.outDir, { recursive: true })
  const file = join(options.outDir, COUNTRY_SHAPES_FILE)
  writeFileSync(file, `${JSON.stringify(shapes)}\n`)
  const found = new Set(shapes.features.map(f => f.properties.code))
  return { file, countries: found.size, missing: codes.filter(c => !found.has(c)).sort() }
}

/** The outlines in a release directory, or null when the release has none. */
export function readCountryShapes(dir: string): CountryShapes | null {
  const file = join(dir, COUNTRY_SHAPES_FILE)
  if (!existsSync(file))
    return null
  const value = JSON.parse(readFileSync(file, 'utf8')) as CountryShapes
  if (value?.type !== 'FeatureCollection' || !Array.isArray(value.features))
    throw new Error(`${file} is not a country outlines file`)
  return value
}
