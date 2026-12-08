/**
 * Which timezone a point is in (#154), from the release's `timezones.sqlite`
 * (app/Data/Timezones.ts), opened read-only.
 *
 * Opening reads every polygon's bounding box into memory (about 1,400 of
 * them); a lookup tests the boxes that hold the point, then reads one band of
 * edges for each and counts how often a ray from the point eastwards crosses
 * them. An odd count is inside, holes included. Where boxes overlap, the
 * first polygon (by zone identifier) that holds the point answers, so a point
 * exactly on a border always gets the same zone.
 */

import type { Statement } from 'bun:sqlite'
import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { isNauticalZone, microdegrees, TIMEZONE_INDEX_SCHEMA, TIMEZONES_FILE } from '../../Data/Timezones'
import { invalidParameter } from '../../Support/ApiError'
import { readPointer } from '../release'
import { activeRelease } from '../runtime'

export interface TimezoneHit {
  /** The IANA identifier, `America/New_York`, or a nautical zone such as `Etc/GMT+5`. */
  timezone: string
  /** True for the open-water zones, which follow longitude, not a country's law. */
  nautical: boolean
}

export class TimezoneLookup {
  readonly file: string
  /** The boundary dataset's release, `2026f`. */
  readonly version: string
  private readonly db: Database
  private readonly zones: Map<number, string>
  private readonly boxes: Int32Array
  private readonly polygonZone: Int32Array
  private readonly polygonId: Int32Array
  private readonly band: number
  private readonly edges: Statement<{ chains: Uint8Array }, [number, number]>

  private constructor(file: string, db: Database) {
    this.file = file
    this.db = db
    const meta = new Map((db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>).map(row => [row.key, row.value]))
    if (Number(meta.get('schema')) !== TIMEZONE_INDEX_SCHEMA)
      throw new Error(`${file} is timezone index schema ${meta.get('schema') ?? 'unknown'}, not ${TIMEZONE_INDEX_SCHEMA}`)
    this.version = meta.get('version') ?? 'unknown'
    this.band = Number(meta.get('band'))
    this.zones = new Map((db.query('SELECT id, tzid FROM zones').all() as Array<{ id: number, tzid: string }>).map(row => [row.id, row.tzid]))
    const polygons = db.query('SELECT id, zone, min_x, min_y, max_x, max_y FROM polygons ORDER BY id').all() as Array<{ id: number, zone: number, min_x: number, min_y: number, max_x: number, max_y: number }>
    this.boxes = new Int32Array(polygons.length * 4)
    this.polygonZone = new Int32Array(polygons.length)
    this.polygonId = new Int32Array(polygons.length)
    polygons.forEach((p, i) => {
      this.boxes.set([p.min_x, p.min_y, p.max_x, p.max_y], i * 4)
      this.polygonZone[i] = p.zone
      this.polygonId[i] = p.id
    })
    this.edges = db.query('SELECT chains FROM edges WHERE polygon = ? AND band = ?')
  }

  /** Open `file` read-only; throws when it is not a timezone index. */
  static open(file: string): TimezoneLookup {
    const db = new Database(file, { readonly: true })
    try {
      return new TimezoneLookup(file, db)
    }
    catch (error) {
      db.close()
      throw error
    }
  }

  /** The timezone at a point, or null where the index has none (it covers the whole Earth, oceans included). */
  lookup(lat: number, lng: number): TimezoneHit | null {
    const x = microdegrees(lng)
    const y = microdegrees(lat)
    const band = Math.floor(y / this.band)
    const boxes = this.boxes
    for (let i = 0; i < this.polygonId.length; i++) {
      const at = i * 4
      if (x < boxes[at]! || y < boxes[at + 1]! || x > boxes[at + 2]! || y > boxes[at + 3]!)
        continue
      const row = this.edges.get(this.polygonId[i]!, band)
      if (row && crossesOddly(row.chains, x, y)) {
        const timezone = this.zones.get(this.polygonZone[i]!)!
        return { timezone, nautical: isNauticalZone(timezone) }
      }
    }
    return null
  }

  close(): void {
    this.db.close()
  }
}

/** Even-odd test of `(x, y)` against one band's chains (`encodeChains`). */
export function crossesOddly(blob: Uint8Array, x: number, y: number): boolean {
  const data = blob.byteOffset % 4 === 0
    ? new Int32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4)
    : new Int32Array(blob.slice().buffer)
  let inside = false
  let at = 1
  for (let chain = 0; chain < data[0]!; chain++) {
    const n = data[at++]!
    let x1 = data[at]!
    let y1 = data[at + 1]!
    for (let k = 1; k < n; k++) {
      const x2 = data[at + k * 2]!
      const y2 = data[at + k * 2 + 1]!
      if ((y1 > y) !== (y2 > y) && x < x1 + (y - y1) * (x2 - x1) / (y2 - y1))
        inside = !inside
      x1 = x2
      y1 = y2
    }
    at += n * 2
  }
  return inside
}

let current: { release: unknown, lookup: TimezoneLookup | null } | undefined
let injected: TimezoneLookup | null | undefined

/**
 * The active release's timezone index, or null when the release has none.
 * Re-resolved when the release changes (the swap, #41).
 */
export function timezoneLookup(): TimezoneLookup | null {
  if (injected !== undefined)
    return injected
  const release = activeRelease()
  if (current?.release === release)
    return current.lookup
  const file = join(readPointer()?.dir ?? config.mapshq.store.path, TIMEZONES_FILE)
  if (current?.lookup?.file === file) {
    current = { release, lookup: current.lookup }
    return current.lookup
  }
  current?.lookup?.close()
  current = { release, lookup: openOrNull(file) }
  return current.lookup
}

function openOrNull(file: string): TimezoneLookup | null {
  if (!existsSync(file))
    return null
  try {
    return TimezoneLookup.open(file)
  }
  catch (error) {
    log.error(`[timezone] could not open ${file}; /v1/timezone answers unavailable until a release with a good index is active`, error)
    return null
  }
}

/** Serve `lookup` from now on (tests); `undefined` goes back to the active release's file. */
export function setTimezoneLookup(lookup: TimezoneLookup | null | undefined): void {
  injected = lookup
}

/**
 * `include=timezone` on search, reverse and retrieve: whether it was asked
 * for. Any other `include` value is refused.
 */
export function includesTimezone(raw: unknown): boolean {
  const names = String(raw ?? '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean)
  for (const name of names) {
    if (name !== 'timezone')
      throw invalidParameter('include', 'include must be `timezone`')
  }
  return names.length > 0
}

/**
 * The results with `properties.timezone`, the IANA zone at each centre
 * (`include=timezone`, #154). Copies: a result may be shared with the result
 * cache. `null` where the release has no timezone index.
 */
export function withTimezones<T extends { center?: unknown, properties?: Record<string, unknown> }>(results: readonly T[]): T[] {
  const lookup = timezoneLookup()
  return results.map((result) => {
    const center = result.center as { lat?: unknown, lng?: unknown } | undefined
    const hit = lookup && typeof center?.lat === 'number' && typeof center.lng === 'number' ? lookup.lookup(center.lat, center.lng) : null
    return { ...result, properties: { ...result.properties, timezone: hit?.timezone ?? null } }
  })
}
