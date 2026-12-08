/**
 * Where an IP address is (#157), from the IP database
 * (`app/Data/Ip/build.ts`), opened read-only.
 *
 * A lookup reads two rows by primary key, one from the location table and
 * one from the network table of the address's family: the last range that
 * starts at or before the address. The file lives on disk and is read
 * through the page cache, so the process holds almost nothing in memory.
 *
 * `ipLookup()` serves the database the pointer (`ip.dir/current.json`) names,
 * and looks at the pointer again at most every `POINTER_CHECK_MS`, so a
 * refresh (`RefreshIpDatabaseJob`) is picked up without a restart. The file a
 * pointer named before stays open until the new one opens cleanly.
 */

import type { Statement } from 'bun:sqlite'
import type { IpDatasetSlug } from '../../Data/Ip/datasets'
import type { IpSourceInfo, LayerStats } from '../../Data/Ip/build'
import type { IpAddress } from '../../Support/ipAddress'
import type { LatLng } from '../StreetIndex'
import { Database } from 'bun:sqlite'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { IP_DATABASE_SCHEMA } from '../../Data/Ip/build'
import { ipv6Bytes, locatable, parseIp, specialPurpose } from '../../Support/ipAddress'

export interface IpLocation {
  /** ISO 3166-1 alpha-2. */
  country: string
  region: string | null
  city: string | null
  postcode: string | null
  /** The source's approximate point: a city's centre, or the capital's when the city is unknown. */
  lat: number | null
  lng: number | null
  dataset: IpDatasetSlug
}

export interface IpNetwork {
  asn: number
  name: string
  dataset: IpDatasetSlug
}

export interface IpHit {
  location: IpLocation | null
  network: IpNetwork | null
}

export interface IpDatabaseInfo {
  file: string
  release: string
  builtAt: string
  sources: IpSourceInfo[]
  stats: Record<string, LayerStats>
}

interface RangeRow { id: number | null }

export class IpLookup {
  readonly info: IpDatabaseInfo
  private readonly db: Database
  private readonly datasets: Map<number, IpDatasetSlug>
  private readonly location4: Statement<RangeRow, [number]>
  private readonly location6: Statement<RangeRow, [Uint8Array]>
  private readonly network4: Statement<RangeRow, [number]>
  private readonly network6: Statement<RangeRow, [Uint8Array]>
  private readonly locationById: Statement<{ dataset: number, country: string, region: string | null, city: string | null, postcode: string | null, lat: number | null, lng: number | null }, [number]>
  private readonly networkById: Statement<{ dataset: number, asn: number, name: string }, [number]>

  private constructor(file: string, db: Database) {
    this.db = db
    const meta = new Map((db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>).map(row => [row.key, row.value]))
    if (Number(meta.get('schema')) !== IP_DATABASE_SCHEMA)
      throw new Error(`${file} is IP database schema ${meta.get('schema') ?? 'unknown'}, not ${IP_DATABASE_SCHEMA}`)
    this.info = {
      file,
      release: meta.get('release') ?? 'unknown',
      builtAt: meta.get('built_at') ?? '',
      sources: JSON.parse(meta.get('sources') ?? '[]') as IpSourceInfo[],
      stats: JSON.parse(meta.get('stats') ?? '{}') as Record<string, LayerStats>,
    }
    this.datasets = new Map((db.query('SELECT id, slug FROM datasets').all() as Array<{ id: number, slug: IpDatasetSlug }>).map(r => [r.id, r.slug]))
    this.location4 = db.query('SELECT location AS id FROM location4 WHERE start <= ? ORDER BY start DESC LIMIT 1')
    this.location6 = db.query('SELECT location AS id FROM location6 WHERE start <= ? ORDER BY start DESC LIMIT 1')
    this.network4 = db.query('SELECT network AS id FROM network4 WHERE start <= ? ORDER BY start DESC LIMIT 1')
    this.network6 = db.query('SELECT network AS id FROM network6 WHERE start <= ? ORDER BY start DESC LIMIT 1')
    this.locationById = db.query('SELECT dataset, country, region, city, postcode, lat, lng FROM locations WHERE id = ?')
    this.networkById = db.query('SELECT dataset, asn, name FROM networks WHERE id = ?')
  }

  /** Open `file` read-only; throws when it is not an IP database of this schema. */
  static open(file: string): IpLookup {
    const db = new Database(file, { readonly: true })
    try {
      return new IpLookup(file, db)
    }
    catch (error) {
      db.close()
      throw error
    }
  }

  /** The location and network of a public address. Special-purpose addresses are the caller's to refuse first. */
  lookup(ip: IpAddress): IpHit {
    let locationId: number | null | undefined
    let networkId: number | null | undefined
    if (ip.family === 4) {
      const key = Number(ip.value)
      locationId = this.location4.get(key)?.id
      networkId = this.network4.get(key)?.id
    }
    else {
      const key = ipv6Bytes(ip.value)
      locationId = this.location6.get(key)?.id
      networkId = this.network6.get(key)?.id
    }
    let location: IpLocation | null = null
    if (locationId != null) {
      const row = this.locationById.get(locationId)
      if (row)
        location = { country: row.country, region: row.region, city: row.city, postcode: row.postcode, lat: row.lat, lng: row.lng, dataset: this.datasets.get(row.dataset)! }
    }
    let network: IpNetwork | null = null
    if (networkId != null) {
      const row = this.networkById.get(networkId)
      if (row)
        network = { asn: row.asn, name: row.name, dataset: this.datasets.get(row.dataset)! }
    }
    return { location, network }
  }

  close(): void {
    this.db.close()
  }
}

/** What `ip.dir/current.json` holds: the database in service. */
export interface IpPointer {
  file: string
  release: string
  activatedAt: string
}

export const IP_POINTER_FILE = 'current.json'
const POINTER_CHECK_MS = 30_000

/** The directory IP databases live in, absolute. */
export function ipDir(): string {
  const dir = String(config.mapshq.ip.dir)
  return isAbsolute(dir) ? dir : join(process.cwd(), dir)
}

export function readIpPointer(dir = ipDir()): IpPointer | null {
  const file = join(dir, IP_POINTER_FILE)
  if (!existsSync(file))
    return null
  try {
    const pointer = JSON.parse(readFileSync(file, 'utf8')) as IpPointer
    return typeof pointer.file === 'string' && typeof pointer.release === 'string' ? pointer : null
  }
  catch {
    return null
  }
}

let current: { file: string, mtimeMs: number, lookup: IpLookup } | undefined
/** A file that failed to open, so it is not retried (and logged) until it changes. */
let failed: { file: string, mtimeMs: number } | undefined
let checkedAt: number | undefined
let injected: IpLookup | null | undefined

/**
 * The IP database in service, or null when none is installed (the endpoint
 * then answers `unavailable`). The pointer is re-read at most every 30 s,
 * whether or not a database is open.
 */
export function ipLookup(now = Date.now()): IpLookup | null {
  if (injected !== undefined)
    return injected
  if (checkedAt !== undefined && now - checkedAt < POINTER_CHECK_MS)
    return current?.lookup ?? null
  checkedAt = now
  const dir = ipDir()
  const pointer = readIpPointer(dir)
  if (!pointer) {
    if (current)
      log.warn('[ip] the IP database pointer is gone; keeping the database already open')
    return current?.lookup ?? null
  }
  const file = isAbsolute(pointer.file) ? pointer.file : join(dir, pointer.file)
  let mtimeMs = 0
  try {
    mtimeMs = statSync(file).mtimeMs
  }
  catch {
    log.error(`[ip] the pointer names ${file}, which does not exist; keeping the database already open`)
    return current?.lookup ?? null
  }
  if (current?.file === file && current.mtimeMs === mtimeMs)
    return current.lookup
  if (failed?.file === file && failed.mtimeMs === mtimeMs)
    return current?.lookup ?? null
  try {
    const opened = IpLookup.open(file)
    const previous = current?.lookup
    current = { file, mtimeMs, lookup: opened }
    failed = undefined
    previous?.close()
    log.info(`[ip] serving IP database ${opened.info.release} (${file})`)
  }
  catch (error) {
    failed = { file, mtimeMs }
    log.error(`[ip] could not open ${file}; keeping the database already open`, error)
  }
  return current?.lookup ?? null
}

/**
 * The city-level point of an address as text, or null: for `proximity=ip`
 * (#157), a ranking bias only. Null when no database is installed, the
 * address is not public, or the data knows only its country (whose point is
 * the capital's, too coarse to bias towards).
 */
export function cityPointOf(text: string | null | undefined): LatLng | null {
  const ip = text ? parseIp(text) : null
  if (!ip)
    return null
  const target = locatable(ip)
  if (specialPurpose(target))
    return null
  const location = ipLookup()?.lookup(target).location
  return location?.city && location.lat !== null && location.lng !== null ? { lat: location.lat, lng: location.lng } : null
}

/**
 * The country of an address as text, or null: the bias `/v1/suggest` falls
 * back to when neither `proximity` nor a trusted `CF-IPCountry` says where the
 * caller is (`config.mapshq.ip.biasSuggest`). Null when no database is
 * installed or the address is not public.
 */
export function countryOf(text: string | null | undefined): string | null {
  const ip = text ? parseIp(text) : null
  if (!ip)
    return null
  const target = locatable(ip)
  if (specialPurpose(target))
    return null
  return ipLookup()?.lookup(target).location?.country ?? null
}

/** Serve `lookup` from now on (tests); `undefined` goes back to the pointer. */
export function setIpLookup(lookup: IpLookup | null | undefined): void {
  injected = lookup
}

/** Close the open database and read the pointer again on next use (tests, commands). */
export function forgetIpLookup(): void {
  current?.lookup.close()
  current = undefined
  failed = undefined
  checkedAt = undefined
}
