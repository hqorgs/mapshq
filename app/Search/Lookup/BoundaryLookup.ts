/**
 * Which administrative areas a point is in (#155), from the release's
 * `boundaries.sqlite` (app/Data/Boundaries.ts), opened read-only.
 *
 * Opening reads one array: every polygon's division, level and bounding box
 * (about 600,000 polygons, 15 MB), and files each polygon under the 0.25°
 * bands its box spans. A lookup walks the point's band, tests the boxes that
 * hold the point, and reads one band of edges for each, counting how often a
 * ray from the point eastwards crosses them (app/Data/PolygonBands.ts).
 * Where two areas of one level hold the point (overlapping neighbourhoods,
 * or both sides of a simplified border), the lower Overture id answers, so
 * the same point always gets the same area.
 */

import type { Statement } from 'bun:sqlite'
import type { BoundaryLevel } from '../../Data/Boundaries'
import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { BOUNDARIES_FILE, BOUNDARY_INDEX_SCHEMA, BOUNDARY_LEVELS, BOX_STRIDE, isoCodeFor } from '../../Data/Boundaries'
import { bandOf, crossesOddly, microdegrees } from '../../Data/PolygonBands'
import { invalidParameter } from '../../Support/ApiError'
import { readPointer } from '../release'
import { activeRelease } from '../runtime'

export interface Boundary {
  level: BoundaryLevel
  /** Overture's division id (GERS), stable across releases. */
  id: string
  /** In the requested language where the dataset has it, else the primary name. */
  name: string | null
  /** ISO 3166-1 for a country, ISO 3166-2 for a region, else null. */
  iso_code: string | null
}

interface DivisionRow {
  gers: string
  level: number
  country: string
  region: string | null
  name: string | null
  names: string | null
}

/** Bands run from -90° to 90°; offset so the lowest is index 0. */
const BAND_OFFSET = -bandOf(microdegrees(-90))
const BAND_COUNT = bandOf(microdegrees(90)) + BAND_OFFSET + 1

export class BoundaryLookup {
  readonly file: string
  /** The Overture release the areas came from. */
  readonly version: string
  private readonly db: Database
  private readonly boxes: Int32Array
  /** Polygon indexes per band: band `b` holds `bandPolygons[bandStart[b] .. bandStart[b + 1]]`. */
  private readonly bandStart: Int32Array
  private readonly bandPolygons: Int32Array
  private readonly edges: Statement<{ chains: Uint8Array }, [number, number]>
  private readonly division: Statement<DivisionRow, [number]>
  private readonly levelsByCountry: Map<string, BoundaryLevel[]>

  private constructor(file: string, db: Database) {
    this.file = file
    this.db = db
    const meta = new Map((db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>).map(row => [row.key, row.value]))
    if (Number(meta.get('schema')) !== BOUNDARY_INDEX_SCHEMA)
      throw new Error(`${file} is boundary index schema ${meta.get('schema') ?? 'unknown'}, not ${BOUNDARY_INDEX_SCHEMA}`)
    this.version = meta.get('version') ?? 'unknown'
    const blob = (db.query('SELECT data FROM arrays WHERE name = \'boxes\'').get() as { data: Uint8Array } | null)?.data
    if (!blob)
      throw new Error(`${file} has no polygon boxes`)
    this.boxes = new Int32Array(blob.slice().buffer)

    const polygons = this.boxes.length / BOX_STRIDE
    const counts = new Int32Array(BAND_COUNT + 1)
    for (let i = 0; i < polygons; i++) {
      const at = i * BOX_STRIDE
      for (let band = bandOf(this.boxes[at + 3]!); band <= bandOf(this.boxes[at + 5]!); band++)
        counts[band + BAND_OFFSET + 1]!++
    }
    for (let b = 1; b <= BAND_COUNT; b++)
      counts[b]! += counts[b - 1]!
    this.bandStart = counts.slice()
    this.bandPolygons = new Int32Array(counts[BAND_COUNT]!)
    for (let i = 0; i < polygons; i++) {
      const at = i * BOX_STRIDE
      for (let band = bandOf(this.boxes[at + 3]!); band <= bandOf(this.boxes[at + 5]!); band++)
        this.bandPolygons[counts[band + BAND_OFFSET]!++] = i
    }

    this.levelsByCountry = new Map()
    const coverage = db.query('SELECT country, level FROM coverage').all() as Array<{ country: string, level: BoundaryLevel }>
    for (const row of coverage) {
      const levels = this.levelsByCountry.get(row.country) ?? []
      levels.push(row.level)
      this.levelsByCountry.set(row.country, levels)
    }
    for (const levels of this.levelsByCountry.values())
      levels.sort((a, b) => BOUNDARY_LEVELS.indexOf(a) - BOUNDARY_LEVELS.indexOf(b))

    this.edges = db.query('SELECT chains FROM edges WHERE polygon = ? AND band = ?')
    this.division = db.query('SELECT gers, level, country, region, name, names FROM divisions WHERE id = ?')
  }

  /** Open `file` read-only; throws when it is not a boundary index. */
  static open(file: string): BoundaryLookup {
    const db = new Database(file, { readonly: true })
    try {
      return new BoundaryLookup(file, db)
    }
    catch (error) {
      db.close()
      throw error
    }
  }

  /**
   * The areas holding a point, country first, one per level; only `levels`
   * when given. `language` picks the name (`fr`, `pt-BR`, falling back from a
   * region subtag to the language) where the dataset has one.
   */
  lookup(lat: number, lng: number, options: { levels?: ReadonlySet<BoundaryLevel>, language?: string } = {}): Boundary[] {
    const x = microdegrees(lng)
    const y = microdegrees(lat)
    const band = bandOf(y)
    if (band + BAND_OFFSET < 0 || band + BAND_OFFSET >= BAND_COUNT)
      return []
    const wanted = options.levels ? new Set([...options.levels].map(level => BOUNDARY_LEVELS.indexOf(level))) : null
    // Per level rank: the division that answers, as its row, once a polygon holds the point.
    const found = new Map<number, DivisionRow>()
    const boxes = this.boxes
    for (let k = this.bandStart[band + BAND_OFFSET]!; k < this.bandStart[band + BAND_OFFSET + 1]!; k++) {
      const i = this.bandPolygons[k]!
      const at = i * BOX_STRIDE
      const level = boxes[at + 1]!
      if (wanted && !wanted.has(level))
        continue
      if (x < boxes[at + 2]! || y < boxes[at + 3]! || x > boxes[at + 4]! || y > boxes[at + 5]!)
        continue
      const row = this.edges.get(i + 1, band)
      if (!row || !crossesOddly(row.chains, x, y))
        continue
      const division = this.division.get(boxes[at]!)
      if (!division)
        continue
      const held = found.get(level)
      if (!held || division.gers < held.gers)
        found.set(level, division)
    }
    return [...found.entries()]
      .sort(([a], [b]) => a - b)
      .map(([level, row]) => ({
        level: BOUNDARY_LEVELS[level]!,
        id: row.gers,
        name: localName(row, options.language),
        iso_code: isoCodeFor(BOUNDARY_LEVELS[level]!, row.country, row.region),
      }))
  }

  /** The levels this build has for a country, largest first; empty for a country it does not cover. */
  levelsFor(country: string): BoundaryLevel[] {
    return [...(this.levelsByCountry.get(country.toUpperCase()) ?? [])]
  }

  close(): void {
    this.db.close()
  }
}

function localName(row: DivisionRow, language: string | undefined): string | null {
  if (language && row.names) {
    try {
      const names = JSON.parse(row.names) as Record<string, string>
      const exact = Object.keys(names).find(tag => tag.toLowerCase() === language.toLowerCase())
      const base = language.split('-')[0]!.toLowerCase()
      const fallback = exact ?? Object.keys(names).find(tag => tag.toLowerCase() === base)
      if (fallback && names[fallback])
        return names[fallback]
    }
    catch {}
  }
  return row.name
}

let current: { release: unknown, lookup: BoundaryLookup | null } | undefined
let injected: BoundaryLookup | null | undefined

/**
 * The active release's boundary index, or null when the release has none.
 * Re-resolved when the release changes (the swap, #41).
 */
export function boundaryLookup(): BoundaryLookup | null {
  if (injected !== undefined)
    return injected
  const release = activeRelease()
  if (current?.release === release)
    return current.lookup
  const file = join(readPointer()?.dir ?? config.mapshq.store.path, BOUNDARIES_FILE)
  if (current?.lookup?.file === file) {
    current = { release, lookup: current.lookup }
    return current.lookup
  }
  current?.lookup?.close()
  current = { release, lookup: openOrNull(file) }
  return current.lookup
}

function openOrNull(file: string): BoundaryLookup | null {
  if (!existsSync(file))
    return null
  try {
    return BoundaryLookup.open(file)
  }
  catch (error) {
    log.error(`[boundaries] could not open ${file}; /v1/boundaries answers unavailable until a release with a good index is active`, error)
    return null
  }
}

/** Serve `lookup` from now on (tests); `undefined` goes back to the active release's file. */
export function setBoundaryLookup(lookup: BoundaryLookup | null | undefined): void {
  injected = lookup
}

/** `levels=country,region`: the levels asked for, or undefined for all. */
export function parseLevels(raw: unknown): Set<BoundaryLevel> | undefined {
  if (raw === undefined || raw === null || String(raw).trim() === '')
    return undefined
  const levels = new Set<BoundaryLevel>()
  for (const name of String(raw).split(',').map(part => part.trim().toLowerCase()).filter(Boolean)) {
    if (!(BOUNDARY_LEVELS as readonly string[]).includes(name))
      throw invalidParameter('levels', `levels must be a comma-separated list of ${BOUNDARY_LEVELS.join(', ')}`)
    levels.add(name as BoundaryLevel)
  }
  return levels
}

/**
 * The results with `properties.boundaries`, the areas holding each centre,
 * country first (`include=boundaries`, #155). Copies: a result may be shared
 * with the result cache. `null` where the release has no boundary index.
 */
export function withBoundaries<T extends { center?: unknown, properties?: Record<string, unknown> }>(results: readonly T[]): T[] {
  const lookup = boundaryLookup()
  return results.map((result) => {
    const center = result.center as { lat?: unknown, lng?: unknown } | undefined
    const boundaries = lookup && typeof center?.lat === 'number' && typeof center.lng === 'number' ? lookup.lookup(center.lat, center.lng) : null
    return { ...result, properties: { ...result.properties, boundaries } }
  })
}
