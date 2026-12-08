/**
 * IP geolocation range lookup (#157, docs/adr/0010-ip-geolocation.md).
 *
 * Reads a compact read-only SQLite range file (`ip.sqlite`) built from DB-IP
 * IP to City Lite (CC BY 4.0) or another compatible range dataset:
 * - `v4_ranges`: sorted non-overlapping unsigned 32-bit ranges, queried via
 *   a single primary-key seek (`WHERE start_ip <= ? ORDER BY start_ip DESC LIMIT 1`).
 * - `v6_ranges`: sorted non-overlapping 16-byte big-endian BLOB ranges,
 *   queried via unsigned lexicographical BLOB primary-key seek.
 *
 * Private and reserved IPv4/IPv6 ranges are rejected before any lookup.
 * Stated accuracy (`accuracyRadiusKm`) comes strictly from the source row and
 * is `null` when the source publishes no per-record radius (ADR 0010).
 */

import type { Statement } from 'bun:sqlite'
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { readPointer } from '../release'
import { activeRelease } from '../runtime'

export const IP_DB_SCHEMA = 1
export const IP_DB_FILE = 'ip.sqlite'

export const DEFAULT_IP_DATASET = {
  source: 'db-ip-lite',
  attribution: 'IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0',
  licence: 'CC-BY-4.0',
} as const

export interface ParsedIp {
  version: 4 | 6
  /** 4 bytes for IPv4, 16 bytes for IPv6 (big-endian / network byte order). */
  bytes: Uint8Array
  /** Canonical normalized text representation. */
  normalized: string
  /** Unsigned 32-bit integer for IPv4 (`null` for native IPv6). */
  v4Int: number | null
}

export interface IpRangeRecord {
  start: string
  end: string
  country: string
  region?: string | null
  city?: string | null
  lat?: number | null
  lng?: number | null
  /** Only populated when the dataset itself states a per-record radius; never invented. */
  accuracyRadiusKm?: number | null
}

export interface IpHit {
  ip: string
  country: string
  region: string | null
  city: string | null
  location: { lat: number, lng: number } | null
  accuracy_radius_km: number | null
  source: string
  attribution: string
}

export interface IpBuildMeta {
  version: string
  source?: string
  attribution?: string
  licence?: string
}

// --- IPv4 / IPv6 parsing & private/reserved detection ------------------------

function parseIpv4Bytes(raw: string): Uint8Array | null {
  const parts = raw.split('.')
  if (parts.length !== 4) return null
  const out = new Uint8Array(4)
  for (let i = 0; i < 4; i++) {
    const p = parts[i]!
    if (!/^\d{1,3}$/.test(p)) return null
    if (p.length > 1 && p.startsWith('0')) return null
    const n = Number(p)
    if (n < 0 || n > 255) return null
    out[i] = n
  }
  return out
}

function bytesToV4Int(bytes: Uint8Array): number {
  return (((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0)
}

function parseIpv6Bytes(raw: string): Uint8Array | null {
  // Strip zone id if mistakenly supplied — zone ids are not valid public addresses.
  if (raw.includes('%') || raw.length === 0 || raw.length > 45) return null
  let work = raw.toLowerCase()

  // Handle trailing embedded IPv4 (e.g. `::ffff:192.0.2.128`).
  const lastColon = work.lastIndexOf(':')
  if (lastColon !== -1 && work.includes('.')) {
    const v4Part = work.slice(lastColon + 1)
    const v4 = parseIpv4Bytes(v4Part)
    if (!v4) return null
    const hi = ((v4[0]! << 8) | v4[1]!).toString(16)
    const lo = ((v4[2]! << 8) | v4[3]!).toString(16)
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`
  }

  const halves = work.split('::')
  if (halves.length > 2) return null

  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  if (halves.length === 1 && left.length !== 8) return null
  if (halves.length === 2 && left.length + right.length >= 8) return null

  const missing = 8 - (left.length + right.length)
  const groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right]
  if (groups.length !== 8) return null

  const out = new Uint8Array(16)
  for (let i = 0; i < 8; i++) {
    const g = groups[i]!
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null
    const val = Number.parseInt(g, 16)
    out[i * 2] = (val >> 8) & 0xFF
    out[i * 2 + 1] = val & 0xFF
  }
  return out
}

function formatIpv6(bytes: Uint8Array): string {
  const groups: string[] = []
  for (let i = 0; i < 16; i += 2)
    groups.push(((bytes[i]! << 8) | bytes[i + 1]!).toString(16))
  return groups.join(':')
}

/** Parse a raw IPv4 or IPv6 address string; returns `null` when malformed. */
export function parseIp(raw: string): ParsedIp | null {
  const trimmed = raw.trim().replace(/^\[|\]$/g, '')
  if (!trimmed) return null
  if (!trimmed.includes(':')) {
    const bytes = parseIpv4Bytes(trimmed)
    if (!bytes) return null
    return {
      version: 4,
      bytes,
      normalized: `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`,
      v4Int: bytesToV4Int(bytes),
    }
  }
  const bytes = parseIpv6Bytes(trimmed)
  if (!bytes) return null
  // Unwrap IPv4-mapped IPv6 (`::ffff:a.b.c.d`) as IPv4 for both reservation checks and range lookups.
  let isV4Mapped = true
  for (let i = 0; i < 10; i++) {
    if (bytes[i] !== 0) {
      isV4Mapped = false
      break
    }
  }
  if (isV4Mapped && bytes[10] === 0xFF && bytes[11] === 0xFF) {
    const v4 = bytes.slice(12, 16)
    return {
      version: 4,
      bytes: v4,
      normalized: `${v4[0]}.${v4[1]}.${v4[2]}.${v4[3]}`,
      v4Int: bytesToV4Int(v4),
    }
  }
  return { version: 6, bytes, normalized: formatIpv6(bytes), v4Int: null }
}

function isPrivateOrReservedV4(n: number): boolean {
  const b0 = (n >>> 24) & 0xFF
  const b1 = (n >>> 16) & 0xFF
  const b2 = (n >>> 8) & 0xFF
  // 0.0.0.0/8 ("this network")
  if (b0 === 0) return true
  // 10.0.0.0/8 (RFC 1918)
  if (b0 === 10) return true
  // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true
  // 127.0.0.0/8 (loopback)
  if (b0 === 127) return true
  // 169.254.0.0/16 (link-local)
  if (b0 === 169 && b1 === 254) return true
  // 172.16.0.0/12 (RFC 1918)
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true
  // 192.0.0.0/24 (IETF protocol assignments) & 192.0.2.0/24 (TEST-NET-1)
  if (b0 === 192 && b1 === 0 && (b2 === 0 || b2 === 2)) return true
  // 192.168.0.0/16 (RFC 1918)
  if (b0 === 192 && b1 === 168) return true
  // 198.18.0.0/15 (benchmarking) & 198.51.100.0/24 (TEST-NET-2)
  if (b0 === 198 && (b1 === 18 || b1 === 19 || (b1 === 51 && b2 === 100))) return true
  // 203.0.113.0/24 (TEST-NET-3)
  if (b0 === 203 && b1 === 0 && b2 === 113) return true
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved / broadcast)
  if (b0 >= 224) return true
  return false
}

function isPrivateOrReservedV6(bytes: Uint8Array): boolean {
  // :: (unspecified) and ::1 (loopback)
  let prefixZero = true
  for (let i = 0; i < 15; i++) {
    if (bytes[i] !== 0) {
      prefixZero = false
      break
    }
  }
  if (prefixZero && (bytes[15] === 0 || bytes[15] === 1)) return true
  // fc00::/7 (Unique Local Addresses)
  if ((bytes[0]! & 0xFE) === 0xFC) return true
  // fe80::/10 (link-local)
  if (bytes[0] === 0xFE && (bytes[1]! & 0xC0) === 0x80) return true
  // ff00::/8 (multicast)
  if (bytes[0] === 0xFF) return true
  // 2001:db8::/32 (documentation)
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0D && bytes[3] === 0xB8) return true
  // 100::/64 (discard-only)
  if (bytes[0] === 0x01 && bytes[1] === 0x00 && bytes[2] === 0 && bytes[3] === 0 && bytes[4] === 0 && bytes[5] === 0 && bytes[6] === 0 && bytes[7] === 0) return true
  return false
}

/** True when `ip` falls in a private, loopback, link-local, multicast, documentation or reserved range. */
export function isPrivateOrReservedIp(ip: ParsedIp): boolean {
  return ip.version === 4 ? isPrivateOrReservedV4(ip.v4Int!) : isPrivateOrReservedV6(ip.bytes)
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!
  }
  return a.length - b.length
}

/** Extract the caller's IP address from standard proxy/edge headers. */
export function resolveCallerIp(headers: { get: (name: string) => string | null }): string | null {
  const cf = headers.get('cf-connecting-ip')?.trim()
  if (cf) return cf
  const xff = headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (xff) return xff
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real
  return null
}

// --- DB-IP Lite CSV parser ---------------------------------------------------

function splitCsvLine(line: string): string[] {
  const cols: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        }
        else {
          inQuotes = false
        }
      }
      else {
        cur += ch
      }
    }
    else if (ch === '"') {
      inQuotes = true
    }
    else if (ch === ',') {
      cols.push(cur)
      cur = ''
    }
    else {
      cur += ch
    }
  }
  cols.push(cur)
  return cols
}

/**
 * Parse a DB-IP IP to City Lite CSV line:
 * `ip_start,ip_end,continent,country,stateprov,city,latitude,longitude[,accuracy_radius_km]`
 */
export function parseDbIpCsvLine(line: string): IpRangeRecord | null {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) return null
  const cols = splitCsvLine(trimmed)
  if (cols.length < 8) return null
  const start = cols[0]!.trim()
  const end = cols[1]!.trim()
  const country = cols[3]!.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(country) || country === 'ZZ') return null
  const region = cols[4]!.trim() || null
  const city = cols[5]!.trim() || null
  const lat = Number(cols[6])
  const lng = Number(cols[7])
  const hasCoord = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
  const rawAcc = cols[8]?.trim()
  const acc = rawAcc ? Number(rawAcc) : Number.NaN
  return {
    start,
    end,
    country,
    region,
    city,
    lat: hasCoord ? Math.round(lat * 1e6) / 1e6 : null,
    lng: hasCoord ? Math.round(lng * 1e6) / 1e6 : null,
    accuracyRadiusKm: Number.isFinite(acc) && acc > 0 ? Math.round(acc) : null,
  }
}

// --- SQLite builder (atomic temp-file + quick_check + rename) ----------------

export interface BuildIpDatabaseResult {
  file: string
  v4Ranges: number
  v6Ranges: number
  version: string
}

/**
 * Build a compact read-only IP range database (`ip.sqlite`) atomically.
 * Throws without touching `outFile` if input is empty or `PRAGMA quick_check` fails.
 */
export function buildIpDatabase(
  outFile: string,
  records: Iterable<IpRangeRecord>,
  meta: IpBuildMeta,
): BuildIpDatabaseResult {
  mkdirSync(dirname(outFile), { recursive: true })
  const tmpFile = `${outFile}.tmp.${process.pid}.${Date.now()}`
  const db = new Database(tmpFile, { create: true, readwrite: true, strict: true })
  let v4Count = 0
  let v6Count = 0
  try {
    db.run('PRAGMA page_size = 4096')
    db.run('PRAGMA journal_mode = OFF')
    db.run('PRAGMA synchronous = OFF')
    db.run(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE v4_ranges (
        start_ip INTEGER PRIMARY KEY,
        end_ip INTEGER NOT NULL,
        country TEXT NOT NULL,
        region TEXT,
        city TEXT,
        lat REAL,
        lng REAL,
        accuracy_radius_km INTEGER
      ) WITHOUT ROWID;
      CREATE TABLE v6_ranges (
        start_ip BLOB PRIMARY KEY,
        end_ip BLOB NOT NULL,
        country TEXT NOT NULL,
        region TEXT,
        city TEXT,
        lat REAL,
        lng REAL,
        accuracy_radius_km INTEGER
      ) WITHOUT ROWID;
    `)
    const insV4 = db.prepare('INSERT OR REPLACE INTO v4_ranges (start_ip, end_ip, country, region, city, lat, lng, accuracy_radius_km) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    const insV6 = db.prepare('INSERT OR REPLACE INTO v6_ranges (start_ip, end_ip, country, region, city, lat, lng, accuracy_radius_km) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    db.run('BEGIN')
    let pending = 0
    for (const r of records) {
      const s = parseIp(r.start)
      const e = parseIp(r.end)
      if (!s || !e || s.version !== e.version) continue
      const country = r.country.trim().toUpperCase()
      if (!/^[A-Z]{2}$/.test(country)) continue
      if (s.version === 4) {
        if (s.v4Int! > e.v4Int!) continue
        insV4.run(s.v4Int!, e.v4Int!, country, r.region ?? null, r.city ?? null, r.lat ?? null, r.lng ?? null, r.accuracyRadiusKm ?? null)
        v4Count++
      }
      else {
        if (compareBytes(s.bytes, e.bytes) > 0) continue
        insV6.run(s.bytes, e.bytes, country, r.region ?? null, r.city ?? null, r.lat ?? null, r.lng ?? null, r.accuracyRadiusKm ?? null)
        v6Count++
      }
      if (++pending === 50_000) {
        db.run('COMMIT')
        db.run('BEGIN')
        pending = 0
      }
    }
    db.run('COMMIT')
    insV4.finalize()
    insV6.finalize()

    if (v4Count + v6Count === 0)
      throw new Error('IP database build produced 0 valid ranges')

    const insMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    insMeta.run('schema', String(IP_DB_SCHEMA))
    insMeta.run('version', meta.version)
    insMeta.run('source', meta.source ?? DEFAULT_IP_DATASET.source)
    insMeta.run('attribution', meta.attribution ?? DEFAULT_IP_DATASET.attribution)
    insMeta.run('licence', meta.licence ?? DEFAULT_IP_DATASET.licence)
    insMeta.run('v4_ranges', String(v4Count))
    insMeta.run('v6_ranges', String(v6Count))
    insMeta.finalize()

    const check = (db.query('PRAGMA quick_check').all() as Array<{ quick_check: string }>).map(r => r.quick_check).join('; ')
    if (check !== 'ok')
      throw new Error(`IP database PRAGMA quick_check failed: ${check}`)
    db.run('PRAGMA journal_mode = DELETE')
  }
  catch (error) {
    db.close(true)
    rmSync(tmpFile, { force: true })
    throw error
  }
  db.close(true)
  renameSync(tmpFile, outFile)
  return { file: outFile, v4Ranges: v4Count, v6Ranges: v6Count, version: meta.version }
}

// --- Read-only SQLite range reader -------------------------------------------

interface V4Row {
  end_ip: number
  country: string
  region: string | null
  city: string | null
  lat: number | null
  lng: number | null
  accuracy_radius_km: number | null
}

interface V6Row {
  end_ip: Uint8Array
  country: string
  region: string | null
  city: string | null
  lat: number | null
  lng: number | null
  accuracy_radius_km: number | null
}

export class IpLookup {
  readonly file: string
  readonly version: string
  readonly source: string
  readonly attribution: string
  private readonly db: Database
  private readonly findV4: Statement<V4Row, [number]>
  private readonly findV6: Statement<V6Row, [Uint8Array]>

  private constructor(file: string, db: Database) {
    this.file = file
    this.db = db
    const meta = new Map((db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>).map(r => [r.key, r.value]))
    if (Number(meta.get('schema')) !== IP_DB_SCHEMA)
      throw new Error(`${file} is IP index schema ${meta.get('schema') ?? 'unknown'}, not ${IP_DB_SCHEMA}`)
    this.version = meta.get('version') ?? 'unknown'
    this.source = meta.get('source') ?? DEFAULT_IP_DATASET.source
    this.attribution = meta.get('attribution') ?? DEFAULT_IP_DATASET.attribution
    this.findV4 = db.query('SELECT end_ip, country, region, city, lat, lng, accuracy_radius_km FROM v4_ranges WHERE start_ip <= ? ORDER BY start_ip DESC LIMIT 1')
    this.findV6 = db.query('SELECT end_ip, country, region, city, lat, lng, accuracy_radius_km FROM v6_ranges WHERE start_ip <= ? ORDER BY start_ip DESC LIMIT 1')
  }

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

  /** Look up a pre-parsed public IPv4 or IPv6 address. Returns `null` if private/reserved or not in dataset. */
  lookupParsed(parsed: ParsedIp): IpHit | null {
    if (isPrivateOrReservedIp(parsed))
      return null
    if (parsed.version === 4) {
      const row = this.findV4.get(parsed.v4Int!)
      if (!row || row.end_ip < parsed.v4Int!)
        return null
      return this.toHit(parsed.normalized, row)
    }
    const row = this.findV6.get(parsed.bytes)
    if (!row || compareBytes(new Uint8Array(row.end_ip), parsed.bytes) < 0)
      return null
    return this.toHit(parsed.normalized, row)
  }

  /** Look up a raw IPv4 or IPv6 string. Returns `null` if invalid, private/reserved, or absent. */
  lookup(raw: string): IpHit | null {
    const parsed = parseIp(raw)
    if (!parsed) return null
    return this.lookupParsed(parsed)
  }

  private toHit(ip: string, row: Omit<V4Row, 'end_ip'>): IpHit {
    const location = row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null
    return {
      ip,
      country: row.country,
      region: row.region,
      city: row.city,
      location,
      accuracy_radius_km: row.accuracy_radius_km,
      source: this.source,
      attribution: this.attribution,
    }
  }

  close(): void {
    this.db.close()
  }
}

// --- Singleton lifecycle (reloads on release swap or refresh job) ------------

let current: { release: unknown, file: string, lookup: IpLookup | null } | undefined
let injected: IpLookup | null | undefined

function configuredIpFile(): string {
  const explicit = (config.mapshq as { ip?: { path?: string } }).ip?.path
  if (explicit && existsSync(explicit))
    return explicit
  return join(readPointer()?.dir ?? config.mapshq.store.path, IP_DB_FILE)
}

function openOrNull(file: string): IpLookup | null {
  if (!existsSync(file)) return null
  try {
    return IpLookup.open(file)
  }
  catch (error) {
    log.error(`[ip] could not open ${file}; /v1/ip answers unavailable until a good IP database is present`, error)
    return null
  }
}

/** The active IP geolocation lookup reader, or `null` when no database file is present. */
export function ipLookup(): IpLookup | null {
  if (injected !== undefined)
    return injected
  const release = activeRelease()
  const file = configuredIpFile()
  if (current?.release === release && current.file === file)
    return current.lookup
  current?.lookup?.close()
  current = { release, file, lookup: openOrNull(file) }
  return current.lookup
}

/** Re-open the IP database file after `RefreshIpDatabaseJob` swaps in a new version. */
export function reloadIpLookup(): IpLookup | null {
  if (injected !== undefined)
    return injected
  const file = configuredIpFile()
  const fresh = openOrNull(file)
  if (!fresh && current?.lookup)
    return current.lookup // Keep previous handle if new file could not be opened.
  current?.lookup?.close()
  current = { release: activeRelease(), file, lookup: fresh }
  return fresh
}

/** Serve `lookup` from now on (tests); `undefined` reverts to the configured file. */
export function setIpLookup(lookup: IpLookup | null | undefined): void {
  injected = lookup
}
