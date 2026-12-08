/**
 * The timezone index (#154): which IANA timezone a point is in.
 *
 * The boundaries are timezone-boundary-builder's, the open dataset built from
 * OpenStreetMap, in its `with-oceans` form: every tz database zone on land,
 * and the nautical zones (`Etc/GMT+5` and the like, 15° of longitude each)
 * over open water, so every point on Earth has an answer. It is ODbL, like
 * OpenStreetMap (docs/legal/data-licences.md, S41): the index is a separate
 * database that is never joined to the search index, each answer is a
 * Produced Work carrying the OpenStreetMap credit, and the index can be
 * published under the ODbL with the build that made it.
 *
 * The build writes `timezones.sqlite` into the release directory, next to
 * the Tier 2 store, and the API reads it read-only
 * (app/Search/Lookup/TimezoneLookup.ts):
 *
 *   zones(id, tzid)                      one row per timezone identifier
 *   polygons(id, zone, min_x … max_y)    one row per polygon (outer ring and
 *                                        its holes), with its bounding box
 *   edges(polygon, band, chains)         the polygon's rings, cut into
 *                                        horizontal bands of `band` degrees
 *
 * Coordinates are integer microdegrees (about 0.1 m), not simplified, so a
 * point near a border gets the dataset's own answer. A point is in a polygon
 * when a ray from it crosses the polygon's rings an odd number of times, and
 * every edge such a ray can cross lies in the point's band: a lookup reads the
 * polygons whose box holds the point and one band of each, never a whole
 * coastline.
 */

import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { readZipEntry } from 'ts-maps/gazetteer'

export const TIMEZONE_BOUNDARY_VERSION = '2026f'
export const TIMEZONE_SOURCE_SLUG = 'timezone-boundary-builder'
export const TIMEZONES_FILE = 'timezones.sqlite'
/** The archive's one entry. */
const ENTRY = 'combined-with-oceans.json'
/** Band height, in microdegrees: 0.25°. */
export const BAND_MICRODEGREES = 250_000
/** The index layout; a reader refuses any other. */
export const TIMEZONE_INDEX_SCHEMA = 1

/**
 * The dataset's licence and credit (docs/legal/data-licences.md, S41). It is
 * not a `DataSource`: that registry describes the address sources of each
 * country's search index, and this index is a separate, worldwide database,
 * like the country outlines (S40). `GET /v1/timezone` and `/v1/attribution`
 * carry the credit.
 */
export const TIMEZONE_DATASET = {
  slug: TIMEZONE_SOURCE_SLUG,
  name: 'Timezone Boundary Builder',
  licenceRow: 'S41',
  licenseSpdx: 'ODbL-1.0',
  licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
  attribution: 'Timezone boundaries from Timezone Boundary Builder, © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL',
  url: 'https://github.com/evansiroky/timezone-boundary-builder',
} as const

export function timezoneBoundaryUrl(version = TIMEZONE_BOUNDARY_VERSION): string {
  return `https://github.com/evansiroky/timezone-boundary-builder/releases/download/${version}/timezones-with-oceans.geojson.zip`
}

type Position = [number, number]
type Ring = Position[]

export interface TimezoneFeature {
  type?: 'Feature'
  properties: { tzid: string }
  geometry: { type: 'Polygon', coordinates: Ring[] } | { type: 'MultiPolygon', coordinates: Ring[][] }
}

export interface TimezoneIndexReport {
  file: string
  version: string
  zones: number
  polygons: number
  vertices: number
  bytes: number
}

/** The nautical zones over open water: `Etc/GMT`, `Etc/GMT+5`, `Etc/GMT-12`. */
export function isNauticalZone(tzid: string): boolean {
  return /^Etc\/GMT(?:[+-]\d{1,2})?$/.test(tzid)
}

/** Degrees to integer microdegrees. */
export function microdegrees(degrees: number): number {
  return Math.round(degrees * 1e6)
}

/** The band a latitude in microdegrees falls in. */
export function bandOf(y: number): number {
  return Math.floor(y / BAND_MICRODEGREES)
}

/** The boundary archive, downloaded once into `cacheDir`. */
export async function downloadTimezoneBoundaries(options: { cacheDir: string, version?: string, fetch?: typeof fetch }): Promise<string> {
  const version = options.version ?? TIMEZONE_BOUNDARY_VERSION
  const file = join(options.cacheDir, `timezones-with-oceans-${version}.geojson.zip`)
  if (existsSync(file) && statSync(file).size > 0)
    return file
  mkdirSync(options.cacheDir, { recursive: true })
  const response = await (options.fetch ?? fetch)(timezoneBoundaryUrl(version))
  if (!response.ok)
    throw new Error(`timezone-boundary-builder ${version}: download answered ${response.status}`)
  const partial = `${file}.part`
  await Bun.write(partial, response)
  renameSync(partial, file)
  return file
}

/** The features in a downloaded archive. */
export async function readTimezoneBoundaries(zipFile: string): Promise<TimezoneFeature[]> {
  const zip = new Uint8Array(await Bun.file(zipFile).arrayBuffer())
  const collection = JSON.parse(new TextDecoder().decode(readZipEntry(zip, ENTRY))) as { features?: TimezoneFeature[] }
  if (!Array.isArray(collection.features) || collection.features.length === 0)
    throw new Error(`${zipFile} holds no timezone features`)
  return collection.features
}

/**
 * The polygon's rings as chains per band: a chain is a run of consecutive
 * vertices whose edges all touch the band, so a ring that passes through a
 * band once is one chain there, however many vertices it has.
 */
export function bandChains(rings: readonly Ring[]): Map<number, number[][]> {
  const bands = new Map<number, { chains: number[][], last: number }>()
  let edge = 0
  for (const ring of rings) {
    const points = ring.map(([x, y]) => [microdegrees(x), microdegrees(y)] as const)
    // A ring closes on its first vertex; drop a repeated closing vertex either way.
    if (points.length > 1 && points[0]![0] === points.at(-1)![0] && points[0]![1] === points.at(-1)![1])
      points.pop()
    if (points.length < 3)
      continue
    edge += 2 // no chain continues from one ring into the next
    for (let i = 0; i < points.length; i++, edge++) {
      const [x1, y1] = points[i]!
      const [x2, y2] = points[(i + 1) % points.length]!
      for (let band = bandOf(Math.min(y1, y2)); band <= bandOf(Math.max(y1, y2)); band++) {
        let entry = bands.get(band)
        if (!entry) {
          entry = { chains: [], last: -2 }
          bands.set(band, entry)
        }
        if (entry.last === edge - 1)
          entry.chains.at(-1)!.push(x2, y2)
        else
          entry.chains.push([x1, y1, x2, y2])
        entry.last = edge
      }
    }
  }
  return new Map([...bands].map(([band, { chains }]) => [band, chains]))
}

/** A band's chains as stored: `[chains, n₁, x, y, … , n₂, x, y, …]`, Int32 little-endian. */
export function encodeChains(chains: readonly number[][]): Uint8Array {
  const out = new Int32Array(1 + chains.reduce((sum, chain) => sum + 1 + chain.length, 0))
  let at = 0
  out[at++] = chains.length
  for (const chain of chains) {
    out[at++] = chain.length / 2
    out.set(chain, at)
    at += chain.length
  }
  return new Uint8Array(out.buffer)
}

/** Write the index for `features` to `file`, replacing it only once complete. */
export function writeTimezoneIndex(features: readonly TimezoneFeature[], file: string, version: string): TimezoneIndexReport {
  mkdirSync(dirname(file), { recursive: true })
  const partial = `${file}.part`
  rmSync(partial, { force: true })
  const db = new Database(partial, { create: true })
  let polygons = 0
  let vertices = 0
  const zones = new Map<string, number>()
  try {
    db.run('PRAGMA journal_mode = OFF')
    db.run('PRAGMA synchronous = OFF')
    db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.run('CREATE TABLE zones (id INTEGER PRIMARY KEY, tzid TEXT NOT NULL UNIQUE)')
    db.run('CREATE TABLE polygons (id INTEGER PRIMARY KEY, zone INTEGER NOT NULL, min_x INTEGER NOT NULL, min_y INTEGER NOT NULL, max_x INTEGER NOT NULL, max_y INTEGER NOT NULL)')
    db.run('CREATE TABLE edges (polygon INTEGER NOT NULL, band INTEGER NOT NULL, chains BLOB NOT NULL, PRIMARY KEY (polygon, band)) WITHOUT ROWID')
    const insertZone = db.prepare('INSERT INTO zones (id, tzid) VALUES (?, ?)')
    const insertPolygon = db.prepare('INSERT INTO polygons (id, zone, min_x, min_y, max_x, max_y) VALUES (?, ?, ?, ?, ?, ?)')
    const insertEdges = db.prepare('INSERT INTO edges (polygon, band, chains) VALUES (?, ?, ?)')

    // Sorted, so the file is the same for the same input.
    const sorted = [...features].sort((a, b) => a.properties.tzid.localeCompare(b.properties.tzid))
    db.transaction(() => {
      for (const feature of sorted) {
        const tzid = feature.properties?.tzid
        if (typeof tzid !== 'string' || !tzid)
          throw new Error('a timezone feature has no tzid')
        let zone = zones.get(tzid)
        if (zone === undefined) {
          zone = zones.size + 1
          zones.set(tzid, zone)
          insertZone.run(zone, tzid)
        }
        const parts = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates
        for (const rings of parts) {
          const outer = rings[0]
          if (!outer || outer.length < 4)
            continue
          let minX = Infinity
          let minY = Infinity
          let maxX = -Infinity
          let maxY = -Infinity
          for (const [x, y] of outer) {
            minX = Math.min(minX, x)
            minY = Math.min(minY, y)
            maxX = Math.max(maxX, x)
            maxY = Math.max(maxY, y)
          }
          const id = ++polygons
          insertPolygon.run(id, zone, microdegrees(minX), microdegrees(minY), microdegrees(maxX), microdegrees(maxY))
          for (const [band, chains] of bandChains(rings))
            insertEdges.run(id, band, encodeChains(chains))
          vertices += rings.reduce((sum, ring) => sum + ring.length, 0)
        }
      }
      const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
      meta.run('schema', String(TIMEZONE_INDEX_SCHEMA))
      meta.run('source', TIMEZONE_SOURCE_SLUG)
      meta.run('version', version)
      meta.run('band', String(BAND_MICRODEGREES))
      meta.run('built_at', new Date().toISOString())
    })()
    db.run('VACUUM')
  }
  finally {
    db.close()
  }
  renameSync(partial, file)
  return { file, version, zones: zones.size, polygons, vertices, bytes: statSync(file).size }
}

export interface BuildTimezoneIndexOptions {
  /** The release directory the index is written into. */
  outDir: string
  /** Where the boundary download is kept between builds. */
  cacheDir: string
  version?: string
  fetch?: typeof fetch
}

/** Download the boundaries (once) and write `timezones.sqlite` into `outDir`. */
export async function buildTimezoneIndex(options: BuildTimezoneIndexOptions): Promise<TimezoneIndexReport> {
  const version = options.version ?? TIMEZONE_BOUNDARY_VERSION
  const zip = await downloadTimezoneBoundaries({ cacheDir: options.cacheDir, version, ...(options.fetch ? { fetch: options.fetch } : {}) })
  const features = await readTimezoneBoundaries(zip)
  return writeTimezoneIndex(features, join(options.outDir, TIMEZONES_FILE), version)
}
