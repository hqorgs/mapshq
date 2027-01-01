/**
 * Writes a Tier 2 address store, `addr-<shard>.sqlite`, and its manifest
 * (#35, docs/data/tier2-format.md).
 *
 * The input is one street at a time in ascending street id order, which is
 * what lets SQLite append every row to the right edge of the table b-tree
 * and leave the pages full: no VACUUM, no index rebuild. A repeated or
 * descending id stops the build, which is also the last line of defence
 * against a street id collision (#33).
 *
 * A data artifact, not an application database: it is written and read with
 * `bun:sqlite` directly. Opening it through a framework connection is
 * stacksjs/stacks#3574 (S30).
 */

import type { PostcodeUnit } from '../../Data/Postcodes'
import type { LatLng } from '../StreetIndex'
import type { AddressInput, Placement, RangeSpan } from './codec'
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { unitPostcodeKey } from '../../Data/PostcodePatterns'
import { TIGER_SOURCE_SLUG } from '../../Data/sources/tiger'
import { NORMALIZATION_VERSION } from '../normalize'
import { profileFor } from '../profiles'
import { decodeStreet, encodeStreet, TIER2_FORMAT_VERSION, toAddresses, toDegrees } from './codec'
import { encodeCellBlob, latLngToQuadkey } from './CellReader'
import type { CellEntry } from './CellReader'
import { encodePolyline } from './Interpolate'
import { verifyKeysOf } from './verifyKey'
import type { VerifyKey } from './verifyKey'

/** `PRAGMA application_id` of every Tier 2 file: 'MHQ2'. */
export const TIER2_APPLICATION_ID = 0x4D485132
export const TIER2_FORMAT = 'mapshq-tier2'

/**
 * 4 KiB pages: one page per point read, matching the OS page size, so a cold
 * lookup costs one leaf read plus a contiguous overflow chain for long
 * streets. Larger pages trim per-page overhead but multiply cold reads.
 */
export const TIER2_PAGE_SIZE = 4096

/** One address as the builder receives it: a codec input with its source slug. */
export interface AddressRecord {
  houseNumber: string
  unit?: string | null
  latE6: number
  lngE6: number
  postcode?: string | null
  /** Source slug, e.g. `fr/75/statewide` or `ban`. */
  source: string
  placement: Placement
  range?: RangeSpan
  /**
   * The street as the source wrote it on this address. With the address's
   * postcode it keys the `street_key` table address verification reads
   * (#141); an address without either is left out of that table.
   */
  street?: string | null
}

export interface StreetAddresses {
  id: bigint
  addresses: AddressRecord[]
}

/** A point on a street, in millionths of a degree. A street may have several. */
export interface StreetPoint {
  id: bigint
  latE6: number
  lngE6: number
}

export interface BuildAddressStoreOptions {
  /** Directory that receives `addr-<shard>.sqlite` and `addr-<shard>.manifest.json`. */
  outDir: string
  /** Shard name, e.g. a country code (`fr`). */
  shard: string
  /** Release id recorded in the manifest. */
  release?: string
  /** Decode every blob after encoding and compare it with the input (the lossless check). Default true. */
  verify?: boolean
  /** Record per-street blob byte lengths in `blobSizes` (default `true`; disable in production jobs to save ~56 MB/shard). */
  collectSizes?: boolean
  /** Emit the zoom-16 quadkey `cell` table for address-level reverse geocoding (#140). Default true. */
  buildCells?: boolean
  /**
   * Points of the streets no address names, for the `street_cell` table: the
   * street next to a coordinate where a country has no open house numbers
   * (#275). No table when absent.
   */
  streetPoints?: AsyncIterable<StreetPoint> | Iterable<StreetPoint>
  /**
   * Full unit postcodes of the shard's country (#30, app/Data/Postcodes.ts), for the
   * `postcode` table `GET /v1/postcodes` reads (#156). No table when absent. A code
   * given twice is merged: centroid weighted by addresses, extent joined.
   * With it, `postcode_street` records which streets have addresses on each
   * of those codes, for a postcode's address list (`include=addresses`).
   */
  postcodes?: AsyncIterable<PostcodeUnit> | Iterable<PostcodeUnit>
  /** The shard's country, whose postcode format reads the addresses' codes. Default: the shard name. */
  country?: string
  /** Called every `progressEvery` streets. */
  onProgress?: (streets: number, addresses: number) => void
  progressEvery?: number
}

/** Written next to the store; the reader (#49) and the publisher (#41) trust it. */
export interface AddressStoreManifest {
  format: typeof TIER2_FORMAT
  formatVersion: number
  normalizationVersion: number
  shard: string
  release: string | null
  file: string
  bytes: number
  sha256: string
  pageSize: number
  streets: number
  addresses: number
  /** Address ranges (#28), which place numbers without being addresses. */
  ranges: number
  /** Rows of the `postcode` table; 0 when the shard has none. */
  postcodes: number
  /** Rows of the `postcode_street` table (unit postcode and street pairs); 0 when the shard has none. */
  postcodeStreets: number
  /** Rows of the `street_key` table (postcode, canonical street name and street id) address verification reads (#141). */
  streetKeys: number
  /** Rows of the zoom-16 quadkey `cell` table reverse geocoding reads (#140). */
  cells: number
  /** Rows of the `street_cell` table: the same cells for streets without addresses (#275); 0 when the shard has none. */
  streetCells: number
  sources: string[]
  quickCheck: string
  quickCheckMs: number
  builtAt: string
}

export interface BuildAddressStoreResult {
  manifest: AddressStoreManifest
  path: string
  manifestPath: string
  /** Size of every blob, in street id order (for size distributions). */
  blobSizes: Uint32Array
  blobBytes: number
  /** Addresses compared after a round trip (0 when `verify` was off). */
  verified: number
}

export class AddressStoreBuildError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AddressStoreBuildError'
  }
}

export function storeFileName(shard: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(shard))
    throw new AddressStoreBuildError(`bad shard name: ${shard}`)
  return `addr-${shard}.sqlite`
}

export function manifestFileName(shard: string): string {
  return `addr-${shard}.manifest.json`
}

const MAX_SQLITE_ID = (1n << 63n) - 1n

function canonical(a: AddressInput): string {
  const r = a.range ? `${a.range.end}/${a.range.parity}/${a.range.endLatE6}/${a.range.endLngE6}` : ''
  return [a.houseNumber, a.unit ?? '', a.latE6, a.lngE6, a.postcode ?? '', a.sourceId, a.placement, r].join('\u0001')
}

/** Throws unless `decoded` holds exactly the addresses of `input`, in any order. */
export function assertSameAddresses(id: bigint, input: readonly AddressInput[], decoded: readonly AddressInput[]): void {
  const a = input.map(canonical).sort()
  const b = decoded.map(canonical).sort()
  if (a.length !== b.length)
    throw new AddressStoreBuildError(`street ${id}: ${a.length} addresses in, ${b.length} decoded`)
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i])
      throw new AddressStoreBuildError(`street ${id}: round trip changed ${JSON.stringify(a[i])} into ${JSON.stringify(b[i])}`)
  }
}

async function sha256(file: string): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(file).stream()) hasher.update(chunk)
  return hasher.digest('hex')
}

/**
 * A store file open for writing. `safeIntegers`, because a street id is a full
 * 63-bit integer: read back as a JavaScript number it is rounded to another
 * street's id, or to none (#240).
 */
function openForWriting(path: string, create = false): Database {
  return new Database(path, { create, readwrite: true, strict: true, safeIntegers: true })
}

type CellTable = 'cell' | 'street_cell'

/** An empty cell table and the staging table its points are collected in. */
function createCells(db: Database, table: CellTable): void {
  db.run(`DROP TABLE IF EXISTS ${table}`)
  db.run(`CREATE TABLE ${table} (quadkey INTEGER PRIMARY KEY, entries BLOB NOT NULL)`)
  db.run('CREATE TEMP TABLE cell_stage (quadkey INTEGER NOT NULL, street_id INTEGER NOT NULL, hn_index INTEGER NOT NULL, lat_e6 INTEGER NOT NULL, lng_e6 INTEGER NOT NULL)')
}

/** Moves the points staged in `cell_stage` into `table`, one packed blob per quadkey, and drops the staging table. Returns the number of cells. */
function writeCells(db: Database, table: CellTable = 'cell'): number {
  const insertCell = db.prepare(`INSERT INTO ${table} (quadkey, entries) VALUES (?, ?)`)
  const staged = db.query('SELECT quadkey, street_id, hn_index, lat_e6, lng_e6 FROM cell_stage ORDER BY quadkey, street_id, hn_index')
  let cells = 0
  let quadkey = -1
  let bucket: CellEntry[] = []
  const flush = (): void => {
    if (!bucket.length) return
    insertCell.run(quadkey, encodeCellBlob(quadkey, bucket))
    bucket = []
    if (++cells % 20_000 === 0) {
      db.run('COMMIT')
      db.run('BEGIN')
    }
  }
  db.run('BEGIN')
  for (const row of staged.iterate() as Iterable<{ quadkey: bigint, street_id: bigint, hn_index: bigint, lat_e6: bigint, lng_e6: bigint }>) {
    if (Number(row.quadkey) !== quadkey) {
      flush()
      quadkey = Number(row.quadkey)
    }
    bucket.push({ streetId: row.street_id, hnIndex: Number(row.hn_index), latE6: Number(row.lat_e6), lngE6: Number(row.lng_e6) })
  }
  flush()
  db.run('COMMIT')
  insertCell.finalize()
  staged.finalize()
  db.run('DROP TABLE cell_stage')
  return cells
}

/** Build one store file. Replaces an existing file of the same shard. */
export async function buildAddressStore(streets: AsyncIterable<StreetAddresses> | Iterable<StreetAddresses>, options: BuildAddressStoreOptions): Promise<BuildAddressStoreResult> {
  const verify = options.verify ?? true
  const collectSizes = options.collectSizes ?? true
  const buildCells = options.buildCells ?? true
  const file = storeFileName(options.shard)
  const path = join(options.outDir, file)
  const manifestPath = join(options.outDir, manifestFileName(options.shard))
  mkdirSync(dirname(path), { recursive: true })
  for (const f of [path, `${path}-journal`, manifestPath]) {
    if (existsSync(f)) rmSync(f)
  }

  const db = openForWriting(path, true)
  const sources: string[] = []
  const sourceIds = new Map<string, number>()
  const sourceId = (slug: string): number => {
    let id = sourceIds.get(slug)
    if (id === undefined) {
      id = sources.length
      sources.push(slug)
      sourceIds.set(slug, id)
    }
    return id
  }

  let streetCount = 0
  let addressCount = 0
  let rangeCount = 0
  let postcodeCount = 0
  let postcodeStreetCount = 0
  let streetKeyCount = 0
  let cellCount = 0
  let streetCellCount = 0
  const country = (options.country ?? options.shard).toUpperCase()
  const registryNumbers = profileFor(country)?.registryNumbers ?? false
  let verified = 0
  let blobBytes = 0
  let sizes: Uint32Array | null = collectSizes ? new Uint32Array(1 << 16) : null
  try {
    db.run(`PRAGMA page_size = ${TIER2_PAGE_SIZE}`)
    db.run('PRAGMA journal_mode = OFF')
    db.run('PRAGMA synchronous = OFF')
    db.run('PRAGMA locking_mode = EXCLUSIVE')
    db.run('PRAGMA cache_size = -65536')
    db.run('CREATE TABLE street (id INTEGER PRIMARY KEY, hn BLOB NOT NULL)')
    db.run('CREATE TABLE source (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE)')
    db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID')
    // Address verification's key index (#141): a full postcode and a canonical
    // street name to the streets with an address written that way.
    db.run('CREATE TABLE street_key (postcode TEXT NOT NULL, name TEXT NOT NULL, street_id INTEGER NOT NULL, PRIMARY KEY (postcode, name, street_id)) WITHOUT ROWID')
    if (buildCells)
      createCells(db, 'cell')
    const insert = db.prepare('INSERT INTO street (id, hn) VALUES (?, ?)')
    const addStreetKey = db.prepare('INSERT OR IGNORE INTO street_key (postcode, name, street_id) VALUES (?, ?, ?)')
    const addCellPoint = buildCells ? db.prepare('INSERT INTO cell_stage (quadkey, street_id, hn_index, lat_e6, lng_e6) VALUES (?, ?, ?, ?, ?)') : undefined
    // A street repeats its spelling and postcode on most addresses: key each pair once.
    const keyCache = new Map<string, readonly VerifyKey[]>()
    const keysOf = (postcode: string, street: string): readonly VerifyKey[] => {
      const raw = `${postcode}\u0000${street}`
      let keys = keyCache.get(raw)
      if (keys === undefined) {
        keys = verifyKeysOf(country, postcode, street)
        if (keyCache.size > 100_000) keyCache.clear()
        keyCache.set(raw, keys)
      }
      return keys
    }
    // Which streets each unit postcode has addresses on. Codes no unit row
    // names (a typo in the source) are dropped once the units are in.
    if (options.postcodes)
      db.run('CREATE TABLE postcode_street (code TEXT NOT NULL, street_id INTEGER NOT NULL, PRIMARY KEY (code, street_id)) WITHOUT ROWID')
    const addPostcodeStreet = options.postcodes ? db.prepare('INSERT OR IGNORE INTO postcode_street (code, street_id) VALUES (?, ?)') : undefined

    let lastId = -1n
    let batch = 0
    const every = options.progressEvery ?? 100_000
    db.run('BEGIN')
    for await (const street of streets) {
      if (street.id <= lastId)
        throw new AddressStoreBuildError(`street ids must be strictly ascending: ${street.id} after ${lastId} (a repeat is an id collision or unsorted input)`)
      if (street.id < 0n || street.id > MAX_SQLITE_ID)
        throw new AddressStoreBuildError(`street id ${street.id} is outside 0..2^63-1`)
      if (!street.addresses.length)
        throw new AddressStoreBuildError(`street ${street.id} has no addresses`)
      lastId = street.id
      const input: AddressInput[] = street.addresses.map(a => ({
        houseNumber: a.houseNumber,
        unit: a.unit ?? null,
        latE6: a.latE6,
        lngE6: a.lngE6,
        postcode: a.postcode ?? null,
        sourceId: sourceId(a.source),
        placement: a.placement,
        ...(a.range ? { range: a.range } : {}),
      }))
      const blob = encodeStreet(input, { registryNumbers })
      const decoded = (verify || buildCells) ? decodeStreet(blob) : undefined
      if (verify) {
        assertSameAddresses(street.id, input, toAddresses(decoded!.entries))
        verified += input.length
      }
      insert.run(street.id, blob)
      if (addCellPoint && decoded) {
        for (let hnIndex = 0; hnIndex < decoded.entries.length; hnIndex++) {
          const e = decoded.entries[hnIndex]!
          if (e.placement === 'range') continue
          const qk = latLngToQuadkey(toDegrees(e.latE6), toDegrees(e.lngE6))
          addCellPoint.run(qk, street.id, hnIndex, e.latE6, e.lngE6)
        }
      }
      const keys = new Set<string>()
      for (const a of street.addresses) {
        if (!a.postcode || !a.street) continue
        for (const key of keysOf(a.postcode, a.street)) keys.add(`${key.postcode}\u0000${key.name}`)
      }
      for (const key of keys) {
        const [postcode, name] = key.split('\u0000') as [string, string]
        addStreetKey.run(postcode, name, street.id)
      }
      if (addPostcodeStreet) {
        const written = new Set<string>()
        for (const a of street.addresses) {
          if (a.postcode) written.add(a.postcode)
        }
        const codes = new Set<string>()
        for (const raw of written) {
          const key = unitPostcodeKey(country, raw)
          if (key) codes.add(key)
        }
        for (const code of codes) addPostcodeStreet.run(code, street.id)
      }
      if (sizes) {
        if (streetCount === sizes.length) {
          const grown = new Uint32Array(sizes.length * 2)
          grown.set(sizes)
          sizes = grown
        }
        sizes[streetCount] = blob.length
      }
      blobBytes += blob.length
      streetCount++
      for (const a of input) {
        if (a.range) rangeCount++
        else addressCount++
      }
      if (++batch === 20_000) {
        db.run('COMMIT')
        db.run('BEGIN')
        batch = 0
      }
      if (options.onProgress && streetCount % every === 0)
        options.onProgress(streetCount, addressCount)
    }
    db.run('COMMIT')
    addStreetKey.finalize()
    addCellPoint?.finalize()
    streetKeyCount = Number((db.query('SELECT count(*) AS n FROM street_key').get() as { n: number | bigint }).n)

    if (buildCells)
      cellCount = writeCells(db)

    if (options.streetPoints) {
      createCells(db, 'street_cell')
      const addPoint = db.prepare('INSERT INTO cell_stage (quadkey, street_id, hn_index, lat_e6, lng_e6) VALUES (?, ?, 0, ?, ?)')
      db.run('BEGIN')
      for await (const point of options.streetPoints)
        addPoint.run(latLngToQuadkey(toDegrees(point.latE6), toDegrees(point.lngE6)), point.id, point.latE6, point.lngE6)
      db.run('COMMIT')
      addPoint.finalize()
      streetCellCount = writeCells(db, 'street_cell')
    }

    if (options.postcodes) {
      db.run(`CREATE TABLE postcode (
  code TEXT PRIMARY KEY,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  addresses INTEGER NOT NULL,
  min_lon REAL NOT NULL,
  min_lat REAL NOT NULL,
  max_lon REAL NOT NULL,
  max_lat REAL NOT NULL,
  locality TEXT,
  region TEXT,
  source TEXT NOT NULL
) WITHOUT ROWID`)
      // In an upsert's SET, bare column names are the stored row and `excluded` the new one.
      const addPostcode = db.prepare(`INSERT INTO postcode (code, lat, lon, addresses, min_lon, min_lat, max_lon, max_lat, locality, region, source)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (code) DO UPDATE SET
  lat = (lat * addresses + excluded.lat * excluded.addresses) / (addresses + excluded.addresses),
  lon = (lon * addresses + excluded.lon * excluded.addresses) / (addresses + excluded.addresses),
  addresses = addresses + excluded.addresses,
  min_lon = min(min_lon, excluded.min_lon),
  min_lat = min(min_lat, excluded.min_lat),
  max_lon = max(max_lon, excluded.max_lon),
  max_lat = max(max_lat, excluded.max_lat),
  locality = CASE WHEN excluded.addresses > addresses THEN excluded.locality ELSE locality END,
  region = CASE WHEN excluded.addresses > addresses THEN excluded.region ELSE region END,
  source = CASE WHEN excluded.addresses > addresses THEN excluded.source ELSE source END`)
      db.run('BEGIN')
      let pending = 0
      for await (const unit of options.postcodes) {
        if (!/^[A-Z0-9]{2,10}$/.test(unit.code))
          throw new AddressStoreBuildError(`postcode ${JSON.stringify(unit.code)} is not compact upper case`)
        addPostcode.run(unit.code, unit.lat, unit.lon, unit.addresses, unit.min_lon, unit.min_lat, unit.max_lon, unit.max_lat, unit.locality, unit.region, unit.source)
        if (++pending === 50_000) {
          db.run('COMMIT')
          db.run('BEGIN')
          pending = 0
        }
      }
      db.run('COMMIT')
      addPostcode.finalize()
      postcodeCount = Number((db.query('SELECT count(*) AS n FROM postcode').get() as { n: number | bigint }).n)
      db.run('DELETE FROM postcode_street WHERE code NOT IN (SELECT code FROM postcode)')
      postcodeStreetCount = Number((db.query('SELECT count(*) AS n FROM postcode_street').get() as { n: number | bigint }).n)
      addPostcodeStreet?.finalize()
    }

    const addSource = db.prepare('INSERT INTO source (id, slug) VALUES (?, ?)')
    const addMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    db.transaction(() => {
      sources.forEach((slug, id) => addSource.run(id, slug))
      const meta: Record<string, string> = {
        format: TIER2_FORMAT,
        format_version: String(TIER2_FORMAT_VERSION),
        normalization_version: String(NORMALIZATION_VERSION),
        shard: options.shard,
        release: options.release ?? '',
        streets: String(streetCount),
        addresses: String(addressCount),
        ranges: String(rangeCount),
        postcodes: String(postcodeCount),
        postcode_streets: String(postcodeStreetCount),
        street_keys: String(streetKeyCount),
        cells: String(cellCount),
        street_cells: String(streetCellCount),
      }
      for (const [k, v] of Object.entries(meta)) addMeta.run(k, v)
    })()
    insert.finalize()
    addSource.finalize()
    addMeta.finalize()
    db.run(`PRAGMA user_version = ${TIER2_FORMAT_VERSION}`)
    db.run(`PRAGMA application_id = ${TIER2_APPLICATION_ID}`)
    // Leave the file in rollback-journal mode so a read-only open needs no -wal or -shm.
    db.run('PRAGMA journal_mode = DELETE')
  }
  catch (error) {
    db.close(false)
    rmSync(path, { force: true })
    throw error
  }
  db.close(true)

  const check = new Database(path, { readonly: true })
  const started = performance.now()
  const quickCheck = (check.query('PRAGMA quick_check').all() as Array<{ quick_check: string }>).map(r => r.quick_check).join('; ')
  const quickCheckMs = performance.now() - started
  check.close()
  if (quickCheck !== 'ok')
    throw new AddressStoreBuildError(`PRAGMA quick_check failed on ${file}: ${quickCheck}`)

  const manifest: AddressStoreManifest = {
    format: TIER2_FORMAT,
    formatVersion: TIER2_FORMAT_VERSION,
    normalizationVersion: NORMALIZATION_VERSION,
    shard: options.shard,
    release: options.release ?? null,
    file,
    bytes: statSync(path).size,
    sha256: await sha256(path),
    pageSize: TIER2_PAGE_SIZE,
    streets: streetCount,
    addresses: addressCount,
    ranges: rangeCount,
    postcodes: postcodeCount,
    postcodeStreets: postcodeStreetCount,
    streetKeys: streetKeyCount,
    cells: cellCount,
    streetCells: streetCellCount,
    sources,
    quickCheck,
    quickCheckMs: Math.round(quickCheckMs),
    builtAt: new Date().toISOString(),
  }
  await Bun.write(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  return { manifest, path, manifestPath, blobSizes: sizes ? sizes.subarray(0, streetCount) : new Uint32Array(0), blobBytes, verified }
}

/**
 * Populate (or rebuild) the zoom-16 quadkey `cell` table on an existing Tier 2
 * store file and refresh its manifest (#140). Used by `BuildCellsJob` when
 * building cells as a separate pipeline stage.
 */
export async function populateCells(filePath: string): Promise<{ cells: number, points: number, bytes: number }> {
  const db = openForWriting(filePath)
  let cellCount = 0
  let pointCount = 0
  try {
    db.run('PRAGMA journal_mode = OFF')
    db.run('PRAGMA synchronous = OFF')
    db.run('PRAGMA locking_mode = EXCLUSIVE')
    db.run('PRAGMA cache_size = -65536')
    createCells(db, 'cell')

    const addCellPoint = db.prepare('INSERT INTO cell_stage (quadkey, street_id, hn_index, lat_e6, lng_e6) VALUES (?, ?, ?, ?, ?)')
    const streetRows = db.query('SELECT id, hn FROM street ORDER BY id')
    let pending = 0
    db.run('BEGIN')
    for (const row of streetRows.iterate() as Iterable<{ id: bigint, hn: Uint8Array }>) {
      const sid = row.id
      const decoded = decodeStreet(row.hn)
      for (let hnIndex = 0; hnIndex < decoded.entries.length; hnIndex++) {
        const e = decoded.entries[hnIndex]!
        if (e.placement === 'range') continue
        const qk = latLngToQuadkey(toDegrees(e.latE6), toDegrees(e.lngE6))
        addCellPoint.run(qk, sid, hnIndex, e.latE6, e.lngE6)
        pointCount++
      }
      if (++pending === 20_000) {
        db.run('COMMIT')
        db.run('BEGIN')
        pending = 0
      }
    }
    db.run('COMMIT')
    addCellPoint.finalize()

    cellCount = writeCells(db)
    db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (\'cells\', ?)', [String(cellCount)])
    db.run('PRAGMA journal_mode = DELETE')
  }
  finally {
    db.close(true)
  }

  const bytes = statSync(filePath).size
  const shard = filePath.replace(/^.*\/addr-/, '').replace(/\.sqlite$/, '')
  const manifestPath = join(dirname(filePath), manifestFileName(shard))
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(await Bun.file(manifestPath).text()) as AddressStoreManifest
    const check = new Database(filePath, { readonly: true })
    const started = performance.now()
    const quickCheck = (check.query('PRAGMA quick_check').all() as Array<{ quick_check: string }>).map(r => r.quick_check).join('; ')
    const quickCheckMs = Math.round(performance.now() - started)
    check.close()
    if (quickCheck !== 'ok')
      throw new AddressStoreBuildError(`PRAGMA quick_check failed after cell build on ${filePath}: ${quickCheck}`)
    manifest.cells = cellCount
    manifest.bytes = bytes
    manifest.sha256 = await sha256(filePath)
    manifest.quickCheck = quickCheck
    manifest.quickCheckMs = quickCheckMs
    await Bun.write(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  }
  return { cells: cellCount, points: pointCount, bytes }
}

/**
 * Populate (or rebuild) the Tier 2 `geometry` table (simplified street
 * centrelines for house-number interpolation, #146) on an existing store file
 * and refresh its manifest.
 */
export async function populateStreetGeometry(
  filePath: string,
  geometries: AsyncIterable<{ streetId: bigint, points: readonly LatLng[] }> | Iterable<{ streetId: bigint, points: readonly LatLng[] }>,
): Promise<{ geometries: number, bytes: number }> {
  const db = openForWriting(filePath)
  let count = 0
  try {
    db.run('PRAGMA journal_mode = OFF')
    db.run('PRAGMA synchronous = OFF')
    db.run('PRAGMA locking_mode = EXCLUSIVE')
    db.run('PRAGMA cache_size = -65536')
    db.run('DROP TABLE IF EXISTS geometry')
    db.run('CREATE TABLE geometry (street_id INTEGER PRIMARY KEY, line BLOB NOT NULL)')
    const insert = db.prepare('INSERT OR REPLACE INTO geometry (street_id, line) VALUES (?, ?)')
    let pending = 0
    db.run('BEGIN')
    for await (const g of geometries) {
      if (g.points.length < 2) continue
      insert.run(g.streetId, encodePolyline(g.points))
      count++
      if (++pending === 20_000) {
        db.run('COMMIT')
        db.run('BEGIN')
        pending = 0
      }
    }
    db.run('COMMIT')
    insert.finalize()
    db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (\'geometries\', ?)', [String(count)])
    db.run('PRAGMA journal_mode = DELETE')
  }
  finally {
    db.close(true)
  }

  const bytes = statSync(filePath).size
  const shard = filePath.replace(/^.*\/addr-/, '').replace(/\.sqlite$/, '')
  const manifestPath = join(dirname(filePath), manifestFileName(shard))
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(await Bun.file(manifestPath).text()) as AddressStoreManifest
    const check = new Database(filePath, { readonly: true })
    const started = performance.now()
    const quickCheck = (check.query('PRAGMA quick_check').all() as Array<{ quick_check: string }>).map(r => r.quick_check).join('; ')
    const quickCheckMs = Math.round(performance.now() - started)
    check.close()
    if (quickCheck !== 'ok')
      throw new AddressStoreBuildError(`PRAGMA quick_check failed after geometry build on ${filePath}: ${quickCheck}`)
    manifest.bytes = bytes
    manifest.sha256 = await sha256(filePath)
    manifest.quickCheck = quickCheck
    manifest.quickCheckMs = quickCheckMs
    await Bun.write(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  }
  return { geometries: count, bytes }
}

/** One row of the staging contract the job reads (one address, already keyed by street id). */
export interface StagedAddressRow {
  street_id: string
  house_number: string
  unit: string | null
  postcode: string | null
  lat_e6: number
  lng_e6: number
  placement: Placement
  source: string
  range_end: number | null
  range_parity: RangeSpan['parity'] | null
  range_end_lat_e6: number | null
  range_end_lng_e6: number | null
  /** The street as written on this address (#141). Absent in staging files written before the key index. */
  street?: string | null
}

/** Group staged rows (sorted by street id) into streets. */
export async function* groupStagedRows(rows: AsyncIterable<StagedAddressRow> | Iterable<StagedAddressRow>): AsyncGenerator<StreetAddresses> {
  let current: StreetAddresses | undefined
  let currentKey = ''
  for await (const row of rows) {
    if (row.street_id !== currentKey) {
      if (current) yield current
      currentKey = row.street_id
      current = { id: BigInt(row.street_id), addresses: [] }
    }
    current!.addresses.push({
      houseNumber: row.house_number,
      unit: row.unit,
      latE6: row.lat_e6,
      lngE6: row.lng_e6,
      postcode: row.postcode,
      source: row.source,
      placement: row.placement,
      ...(row.street ? { street: row.street } : {}),
      ...(row.range_end !== null && row.range_parity !== null
        ? { range: { end: row.range_end, parity: row.range_parity, endLatE6: row.range_end_lat_e6 ?? row.lat_e6, endLngE6: row.range_end_lng_e6 ?? row.lng_e6 } }
        : {}),
    })
  }
  if (current) yield current
}

const quote = (s: string): string => `'${s.replaceAll('\'', '\'\'')}'`

/** The query that streams the points of the streets without addresses (`streetOnlyFile`, app/Data/Clustering.ts). */
export function streetPointsSql(input: string): string {
  return `SELECT CAST(street_id AS VARCHAR) AS street_id, lat_e6, lng_e6 FROM read_parquet(${quote(input)})`
}

/** Rows of `streetPointsSql` as the builder reads them. */
export async function* streetPointsOf(rows: AsyncIterable<{ street_id: string, lat_e6: number, lng_e6: number }>): AsyncGenerator<StreetPoint> {
  for await (const row of rows)
    yield { id: BigInt(row.street_id), latE6: row.lat_e6, lngE6: row.lng_e6 }
}

/**
 * The query that streams a staging Parquet (`street_id BIGINT` plus the
 * `StagedAddressRow` columns) in street id order. `ranges` adds the served
 * address ranges of `app/Data/TigerRanges.ts` to the streets they joined, and
 * `businesses` the houses of `app/Data/BusinessHouses.ts`.
 */
export function stagedRowsSql(input: string, ranges?: string, businesses?: string): string {
  // A long block comes in `pieces` interpolation can span, each from its own first number to its last.
  const along = (axis: 'lat' | 'lng', number: string): string =>
    `CAST(round(start_${axis}_e6 + (${number} - from_hn)::DOUBLE / (to_hn - from_hn) * (end_${axis}_e6 - start_${axis}_e6)) AS INTEGER)`
  const rangeRows = ranges
    ? `
UNION ALL BY NAME
SELECT street_id, prefix || CAST(a AS VARCHAR) AS house_number, zip AS postcode, ${along('lat', 'a')} AS lat_e6, ${along('lng', 'a')} AS lng_e6, 'range' AS placement, ${quote(TIGER_SOURCE_SLUG)} AS source,
  CAST(z AS INTEGER) AS range_end, parity AS range_parity, ${along('lat', 'z')} AS range_end_lat_e6, ${along('lng', 'z')} AS range_end_lng_e6
FROM (
  SELECT *, from_hn + step * (numbers * piece // pieces) AS a,
    CASE WHEN piece = pieces - 1 THEN to_hn ELSE from_hn + step * (numbers * (piece + 1) // pieces - 1) END AS z
  FROM (
    SELECT *, (to_hn - from_hn) // step + 1 AS numbers, unnest(range(pieces)) AS piece
    FROM (SELECT *, CASE WHEN parity = 'all' THEN 1 ELSE 2 END AS step FROM read_parquet(${quote(ranges)}) WHERE served)
  )
)`
    : ''
  const businessRows = businesses ? `\nUNION ALL BY NAME\nSELECT * FROM read_parquet(${quote(businesses)})` : ''
  // Ordered by the BIGINT column, not the VARCHAR alias the rows carry.
  return `SELECT CAST(s.street_id AS VARCHAR) AS street_id, house_number, unit, postcode, lat_e6, lng_e6, placement, source, range_end, range_parity, range_end_lat_e6, range_end_lng_e6, street
FROM (SELECT street_id, house_number, unit, postcode, lat_e6, lng_e6, placement, source, range_end, range_parity, range_end_lat_e6, range_end_lng_e6, street FROM read_parquet(${quote(input)})${rangeRows}${businessRows}) s
ORDER BY s.street_id`
}
