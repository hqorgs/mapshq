/**
 * The IP database (#157): the merged location and network layers written
 * into one read-only SQLite file, `ip-<release>.sqlite`, that
 * `app/Search/Lookup/IpLookup.ts` answers from.
 *
 *   meta(key, value)            schema, release, built_at, sources, stats
 *   datasets(id, slug)          the datasets rows were read from
 *   locations(id, dataset, country, region, city, postcode, lat, lng)
 *   networks(id, dataset, asn, name)
 *   location4(start INTEGER PRIMARY KEY, location)    IPv4
 *   location6(start BLOB PRIMARY KEY, location)       IPv6, 16 bytes big-endian
 *   network4 / network6 the same for networks
 *
 * A range table holds only where each range starts; a range runs to the next
 * row's start. Where neither source knows an address the row's id is NULL, so
 * a lookup reads one row: the last that starts at or before the address.
 * Identical locations and networks are stored once.
 *
 * The file is written as `<file>.part` and renamed only when complete.
 */

import type { IpFamily } from '../../Support/ipAddress'
import type { IpDatasetSlug } from './datasets'
import type { Chosen, MergedRange } from './merge'
import type { IpRange, LocationRecord, NetworkRecord } from './readers'
import { Database } from 'bun:sqlite'
import { mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { ipv6Bytes } from '../../Support/ipAddress'
import { chooseLocation, chooseNetwork, mergeRanges } from './merge'

export const IP_DATABASE_SCHEMA = 1

/** Where one dataset's file came from, recorded in the database's `meta`. */
export interface IpSourceInfo {
  dataset: IpDatasetSlug
  /** The release the file is (`2026-12-01`, or DB-IP's `2026-12`). */
  version: string
  url: string
  bytes: number
  /** How the file was checked: `md5:<hex>` against the published sum, and `crc32` of the CSV inside. */
  checks: string[]
}

/** How much of one family's space each source answers, after the merge. */
export interface LayerStats {
  /** Rows in the range table (gaps included). */
  rows: number
  /**
   * What each side answers: addresses for IPv4; ranges for IPv6, whose
   * sizes span so many orders of magnitude that a count of addresses or
   * networks says nothing about traffic.
   */
  lead: number
  fill: number
  /** Of `fill`, the part that names a city: the lead had none there. */
  fillAddedCity?: number
}

export interface IpBuildReport {
  file: string
  release: string
  bytes: number
  locations: number
  networks: number
  stats: Record<'location4' | 'location6' | 'network4' | 'network6', LayerStats>
  seconds: number
}

/** What the builder reads: per family, the lead and fill ranges of each layer. */
export interface IpBuildInput {
  location: Record<IpFamily, () => { lead: AsyncIterable<IpRange<LocationRecord>>, fill: AsyncIterable<IpRange<LocationRecord>> }>
  network: Record<IpFamily, () => { lead: AsyncIterable<IpRange<NetworkRecord>>, fill: AsyncIterable<IpRange<NetworkRecord>> }>
}

/** A range table's key: the address as an integer (IPv4) or 16 big-endian bytes (IPv6). */
type RangeKey = number | Uint8Array

const IPV4_LAST = (1n << 32n) - 1n
const IPV6_LAST = (1n << 128n) - 1n

/** The weight of a range in the stats: its addresses for IPv4, one for IPv6 (see `LayerStats`). */
function weight(family: IpFamily, start: bigint, end: bigint): number {
  return family === 4 ? Number(end - start + 1n) : 1
}

const sameLocation = (a: Chosen<LocationRecord>, b: Chosen<LocationRecord>): boolean =>
  a.side === b.side && a.record.country === b.record.country && a.record.region === b.record.region && a.record.city === b.record.city
  && a.record.postcode === b.record.postcode && a.record.lat === b.record.lat && a.record.lng === b.record.lng

const sameNetwork = (a: Chosen<NetworkRecord>, b: Chosen<NetworkRecord>): boolean =>
  a.side === b.side && a.record.asn === b.record.asn && a.record.name === b.record.name

export async function buildIpDatabase(options: {
  file: string
  release: string
  input: IpBuildInput
  sources: IpSourceInfo[]
  /** Lead and fill dataset of each layer. */
  layers: { location: readonly [IpDatasetSlug, IpDatasetSlug], network: readonly [IpDatasetSlug, IpDatasetSlug] }
}): Promise<IpBuildReport> {
  const started = performance.now()
  mkdirSync(dirname(options.file), { recursive: true })
  const partial = `${options.file}.part`
  rmSync(partial, { force: true })
  const db = new Database(partial, { create: true })
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA page_size = 4096;')
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE datasets (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE);
      CREATE TABLE locations (id INTEGER PRIMARY KEY, dataset INTEGER NOT NULL, country TEXT NOT NULL, region TEXT, city TEXT, postcode TEXT, lat REAL, lng REAL);
      CREATE TABLE networks (id INTEGER PRIMARY KEY, dataset INTEGER NOT NULL, asn INTEGER NOT NULL, name TEXT NOT NULL);
      CREATE TABLE location4 (start INTEGER PRIMARY KEY, location INTEGER);
      CREATE TABLE location6 (start BLOB PRIMARY KEY, location INTEGER) WITHOUT ROWID;
      CREATE TABLE network4 (start INTEGER PRIMARY KEY, network INTEGER);
      CREATE TABLE network6 (start BLOB PRIMARY KEY, network INTEGER) WITHOUT ROWID;
    `)
    const datasetIds = new Map<IpDatasetSlug, number>()
    const addDataset = db.prepare('INSERT INTO datasets (id, slug) VALUES (?, ?)')
    for (const slug of [...options.layers.location, ...options.layers.network]) {
      if (!datasetIds.has(slug)) {
        datasetIds.set(slug, datasetIds.size + 1)
        addDataset.run(datasetIds.size, slug)
      }
    }

    const locationIds = new Map<string, number>()
    const addLocation = db.prepare('INSERT INTO locations (id, dataset, country, region, city, postcode, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    const locationId = (chosen: Chosen<LocationRecord>): number => {
      const dataset = datasetIds.get(options.layers.location[chosen.side === 'lead' ? 0 : 1])!
      const r = chosen.record
      const key = `${dataset}\u0001${r.country}\u0001${r.region ?? ''}\u0001${r.city ?? ''}\u0001${r.postcode ?? ''}\u0001${r.lat ?? ''}\u0001${r.lng ?? ''}`
      let id = locationIds.get(key)
      if (id === undefined) {
        id = locationIds.size + 1
        locationIds.set(key, id)
        addLocation.run(id, dataset, r.country, r.region, r.city, r.postcode, r.lat, r.lng)
      }
      return id
    }
    const networkIds = new Map<string, number>()
    const addNetwork = db.prepare('INSERT INTO networks (id, dataset, asn, name) VALUES (?, ?, ?, ?)')
    const networkId = (chosen: Chosen<NetworkRecord>): number => {
      const dataset = datasetIds.get(options.layers.network[chosen.side === 'lead' ? 0 : 1])!
      const key = `${dataset}\u0001${chosen.record.asn}\u0001${chosen.record.name}`
      let id = networkIds.get(key)
      if (id === undefined) {
        id = networkIds.size + 1
        networkIds.set(key, id)
        addNetwork.run(id, dataset, chosen.record.asn, chosen.record.name)
      }
      return id
    }

    async function writeLayer<T>(table: string, family: IpFamily, merged: AsyncIterable<MergedRange<T>>, idOf: (c: Chosen<T>) => number, addedCity?: (c: Chosen<T>) => boolean): Promise<LayerStats> {
      const insert = db.prepare(`INSERT INTO ${table} (start, ${table.startsWith('location') ? 'location' : 'network'}) VALUES (?, ?)`)
      const key = (v: bigint): RangeKey => family === 4 ? Number(v) : ipv6Bytes(v)
      const last = family === 4 ? IPV4_LAST : IPV6_LAST
      const stats: LayerStats = { rows: 0, lead: 0, fill: 0 }
      let nextFree = 0n
      let lastWasGap = false
      let batch = 0
      db.exec('BEGIN')
      const row = (start: bigint, id: number | null): void => {
        insert.run(key(start), id)
        stats.rows++
        if (++batch === 50_000) {
          db.exec('COMMIT; BEGIN')
          batch = 0
        }
      }
      for await (const piece of merged) {
        if (piece.start > nextFree && !lastWasGap) {
          row(nextFree, null)
          lastWasGap = true
        }
        if (piece.chosen) {
          row(piece.start, idOf(piece.chosen))
          const w = weight(family, piece.start, piece.end)
          stats[piece.chosen.side] += w
          if (addedCity?.(piece.chosen))
            stats.fillAddedCity = (stats.fillAddedCity ?? 0) + w
          lastWasGap = false
        }
        else if (!lastWasGap) {
          row(piece.start, null)
          lastWasGap = true
        }
        nextFree = piece.end + 1n
      }
      if (nextFree <= last && !lastWasGap)
        row(nextFree, null)
      db.exec('COMMIT')
      return stats
    }

    const stats = {} as IpBuildReport['stats']
    for (const family of [4, 6] as const) {
      const loc = options.input.location[family]()
      // Fill pieces that carry a city: with `chooseLocation` the lead had no city there.
      stats[`location${family}`] = await writeLayer(`location${family}`, family, mergeRanges(loc.lead, loc.fill, chooseLocation, sameLocation), locationId, c => c.side === 'fill' && !!c.record.city)
      const net = options.input.network[family]()
      stats[`network${family}`] = await writeLayer(`network${family}`, family, mergeRanges(net.lead, net.fill, chooseNetwork, sameNetwork), networkId)
    }

    const builtAt = new Date().toISOString()
    const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    meta.run('schema', String(IP_DATABASE_SCHEMA))
    meta.run('release', options.release)
    meta.run('built_at', builtAt)
    meta.run('sources', JSON.stringify(options.sources))
    meta.run('layers', JSON.stringify(options.layers))
    meta.run('stats', JSON.stringify(stats))
    db.exec('PRAGMA optimize')
    db.close()
    renameSync(partial, options.file)
    return {
      file: options.file,
      release: options.release,
      bytes: statSync(options.file).size,
      locations: locationIds.size,
      networks: networkIds.size,
      stats,
      seconds: (performance.now() - started) / 1000,
    }
  }
  catch (error) {
    try {
      db.close()
    }
    catch {}
    rmSync(partial, { force: true })
    throw error
  }
}
