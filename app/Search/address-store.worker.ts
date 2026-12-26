/**
 * Address-store worker (#49): holds read-only handles on the Tier 2 files of
 * every live release, prepares its statements once, and answers batched
 * lookups with decoded entries. `bun:sqlite` is synchronous, so this is the
 * only place a page-cache miss may block.
 *
 * Files are opened by `openStoreFile` (`tier2/reader.ts`).
 */

import type { PostcodeAddress, PostcodeAddressPage, PostcodeHit, ReverseCellAddress, ReverseCellHits, ReverseStreet, StreetKeyHits, StreetResult, WorkerReply, WorkerRequest } from './AddressStore'
import type { HouseNumberEntry } from './tier2/codec'
import type { StoreFile } from './tier2/reader'
import type { RedirectFile } from './redirects'
import { openRedirects } from './redirects'
import { unitPostcodeKey } from '../Data/PostcodePatterns'
import { findNearestInCells } from './tier2/CellReader'
import { decodeStreet, scanHouseNumberWithCount } from './tier2/codec'
import { decodePolyline } from './tier2/Interpolate'
import { openStoreFile } from './tier2/reader'

declare const self: Worker

interface Shard extends StoreFile {
  name: string
}

interface ReleaseShards {
  all: Shard[]
  byName: Map<string, Shard[]>
}

const releases = new Map<number, ReleaseShards>()
const redirectFiles = new Map<number, RedirectFile>()

function openShard(name: string, file: string, mmapBytes: number): Shard {
  return { name, ...openStoreFile(file, mmapBytes) }
}

function closeRelease(release: number): void {
  for (const shard of releases.get(release)?.all ?? []) shard.close()
  releases.delete(release)
  redirectFiles.get(release)?.close()
  redirectFiles.delete(release)
}

function shardsFor(release: number): ReleaseShards {
  const shards = releases.get(release)
  if (!shards) throw new Error(`release ${release} is not open in this worker`)
  return shards
}

function lookup(release: number, streets: Array<{ id: string, country?: string, houseNumber?: string }>): StreetResult[] {
  const { all, byName } = shardsFor(release)
  return streets.map(({ id, country, houseNumber }) => {
    const key = BigInt(id)
    const candidates = (country ? byName.get(country.toLowerCase()) : undefined) ?? all
    for (const shard of candidates) {
      const row = shard.street.get(key) as { hn: Uint8Array } | null
      if (!row) continue
      if (houseNumber === undefined) {
        const street = decodeStreet(row.hn, shard.sources)
        return { id, found: true, shard: shard.name, addresses: street.entries.length, entries: street.entries }
      }
      const { count, match } = scanHouseNumberWithCount(row.hn, houseNumber, shard.sources)
      let geometry
      if (!match.exact.some(e => !e.range) && shard.geometry) {
        const geoRow = shard.geometry.get(key) as { line: Uint8Array } | null
        if (geoRow) geometry = decodePolyline(geoRow.line)
      }
      return { id, found: true, shard: shard.name, addresses: count, match, ...(geometry ? { geometry } : {}) }
    }
    return { id, found: false }
  })
}

function postcode(release: number, code: string, country: string): PostcodeHit | null {
  const normalized = code.replace(/\s+/g, '').toUpperCase()
  const candidates = shardsFor(release).byName.get(country.toLowerCase())
  if (!candidates) return null
  for (const shard of candidates) {
    if (!shard.postcode) continue
    const row = shard.postcode.get(normalized) as Record<string, unknown> | null
    if (row) return { code: normalized, country: country.toUpperCase(), shard: shard.name, row: Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])) }
  }
  return null
}

/**
 * The addresses on one unit postcode (#156): the streets `postcode_street`
 * names, decoded, keeping the entries whose postcode reads as the same code.
 * A unit hung off a number is an address of its own; a number that exists
 * only to carry units is not.
 */
function postcodeAddresses(release: number, code: string, country: string, limit: number, offset: number): PostcodeAddressPage {
  const normalized = code.replace(/\s+/g, '').toUpperCase()
  const candidates = (shardsFor(release).byName.get(country.toLowerCase()) ?? []).filter(s => s.postcodeStreets)
  if (!candidates.length) return { supported: false, total: 0, addresses: [] }
  const all: PostcodeAddress[] = []
  // A street's postcodes repeat on most of its entries: read each written form once.
  const keys = new Map<string, string | null>()
  const keyOf = (raw: string): string | null => {
    let key = keys.get(raw)
    if (key === undefined) keys.set(raw, key = unitPostcodeKey(country, raw))
    return key
  }
  for (const shard of candidates) {
    for (const { street_id } of shard.postcodeStreets!.all(normalized) as Array<{ street_id: bigint | number }>) {
      const row = shard.street.get(street_id) as { hn: Uint8Array } | null
      if (!row) continue
      const streetId = String(street_id)
      for (const entry of decodeStreet(row.hn, shard.sources).entries) {
        if (entry.range || !entry.postcode || keyOf(entry.postcode) !== normalized) continue
        const base = { streetId, houseNumber: entry.houseNumber, placement: entry.placement, source: entry.source ?? shard.sources[entry.sourceId] ?? '' }
        if (entry.isAddress) all.push({ ...base, unit: null, latE6: entry.latE6, lngE6: entry.lngE6 })
        for (const u of entry.units ?? []) all.push({ ...base, unit: u.unit, latE6: u.latE6, lngE6: u.lngE6 })
      }
    }
  }
  return { supported: true, total: all.length, addresses: all.slice(offset, offset + limit) }
}

/** The streets of the country's shards keyed by (postcode, canonical name) (#141). */
function streetKey(release: number, country: string, postcode: string, name: string): StreetKeyHits {
  const candidates = (shardsFor(release).byName.get(country.toLowerCase()) ?? []).filter(s => s.streetKey)
  if (!candidates.length) return { supported: false, ids: [] }
  const ids = new Set<string>()
  for (const shard of candidates) {
    for (const { street_id } of shard.streetKey!.all(postcode, name) as Array<{ street_id: bigint | number }>) ids.add(String(street_id))
  }
  return { supported: true, ids: [...ids] }
}

/**
 * What `read` finds in the files of the countries `near` the point, and only
 * where that is nothing, in the others. A release has a file for each of some
 * forty countries, and one not read lately comes from the disk (#240).
 */
function nearestFirst<T>(shards: readonly Shard[], near: readonly string[] | undefined, read: (shard: Shard) => T[]): T[] {
  const names = new Set(near?.map(country => country.toLowerCase()))
  const first = shards.filter(shard => names.has(shard.name.toLowerCase()))
  const found = first.flatMap(read)
  return found.length ? found : shards.filter(shard => !first.includes(shard)).flatMap(read)
}

/**
 * Nearest address points within `radiusMeters` of `(lat, lng)` from the
 * zoom-16 quadkey `cell` table (#140), resolved against `street.hn` in the
 * same worker turn.
 */
function reverseCells(release: number, lat: number, lng: number, radiusMeters: number, limit: number, country?: string, near?: readonly string[]): ReverseCellHits {
  const { all, byName } = shardsFor(release)
  const pool = (country ? byName.get(country.toLowerCase()) : undefined) ?? all
  const candidates = pool.filter(s => s.cell)
  if (!candidates.length) return { supported: false, hits: [] }

  const raw = nearestFirst(candidates, near, (shard) => {
    const found = findNearestInCells(
      (qk) => {
        const row = shard.cell!.get(qk) as { entries: Uint8Array } | null
        return row?.entries ?? null
      },
      { lat, lng },
      radiusMeters,
      limit,
    )
    return found.map(hit => ({ shard, ...hit }))
  })
  raw.sort((a, b) =>
    a.distanceMeters - b.distanceMeters
    || a.streetId.localeCompare(b.streetId)
    || a.hnIndex - b.hnIndex)

  const streetCache = new Map<string, HouseNumberEntry[]>()
  const hits: ReverseCellAddress[] = []
  for (const item of raw.slice(0, limit)) {
    const cacheKey = `${item.shard.name}:${item.streetId}`
    let entries = streetCache.get(cacheKey)
    if (!entries) {
      const row = item.shard.street.get(BigInt(item.streetId)) as { hn: Uint8Array } | null
      // The builder writes both tables from one street, so this file is damaged: say so instead of finding nothing (#240).
      if (!row) throw new Error(`addr-${item.shard.name}.sqlite: a cell names street ${item.streetId}, which the store does not hold`)
      entries = decodeStreet(row.hn, item.shard.sources).entries
      streetCache.set(cacheKey, entries)
    }
    const entry = entries[item.hnIndex]
    if (!entry) continue
    hits.push({
      streetId: item.streetId,
      houseNumber: entry.houseNumber,
      unit: entry.isAddress ? null : (entry.units?.[0]?.unit ?? null),
      latE6: entry.latE6,
      lngE6: entry.lngE6,
      postcode: entry.postcode ?? null,
      placement: entry.placement,
      source: entry.source ?? item.shard.sources[entry.sourceId] ?? 'mapshq',
      distanceMeters: item.distanceMeters,
      shard: item.shard.name,
    })
  }
  return { supported: true, hits }
}

/** The streets nearest `(lat, lng)`: by their addresses' cells, and by their own points where they have no address (#275). */
function reverseStreets(release: number, lat: number, lng: number, radiusMeters: number, limit: number, near?: readonly string[]): ReverseStreet[] {
  const nearest = new Map<string, number>()
  const found = nearestFirst(shardsFor(release).all, near, shard => [shard.cell, shard.streetCell].flatMap((cells) => {
    if (!cells) return []
    const read = (quadkey: number): Uint8Array | null => (cells.get(quadkey) as { entries: Uint8Array } | null)?.entries ?? null
    return findNearestInCells(read, { lat, lng }, radiusMeters, limit, undefined, true)
  }))
  for (const hit of found)
    nearest.set(hit.streetId, Math.min(hit.distanceMeters, nearest.get(hit.streetId) ?? Number.POSITIVE_INFINITY))
  return [...nearest]
    .map(([streetId, distanceMeters]) => ({ streetId, distanceMeters }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters || a.streetId.localeCompare(b.streetId))
    .slice(0, limit)
}

function reply(message: WorkerReply): void {
  self.postMessage(message)
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data
  try {
    switch (msg.type) {
      case 'open': {
        if (!releases.has(msg.release)) {
          const opened: Shard[] = []
          try {
            for (const s of msg.shards) opened.push(openShard(s.name, s.file, msg.mmapBytes))
            if (msg.redirects) redirectFiles.set(msg.release, openRedirects(msg.redirects))
          }
          catch (error) {
            for (const s of opened) s.close()
            throw error
          }
          const byName = new Map<string, Shard[]>()
          for (const shard of opened) {
            const key = shard.name.toLowerCase()
            const list = byName.get(key)
            if (list) list.push(shard)
            else byName.set(key, [shard])
          }
          releases.set(msg.release, { all: opened, byName })
        }
        reply({ type: 'opened', req: msg.req })
        break
      }
      case 'close':
        closeRelease(msg.release)
        reply({ type: 'closed', req: msg.req })
        break
      case 'lookup':
        if (msg.deadlineEpochMs !== undefined && Date.now() > msg.deadlineEpochMs) {
          reply({ type: 'error', req: msg.req, message: 'deadline exceeded in worker queue' })
          break
        }
        reply({ type: 'streets', req: msg.req, streets: lookup(msg.release, msg.streets) })
        break
      case 'postcode':
        if (msg.deadlineEpochMs !== undefined && Date.now() > msg.deadlineEpochMs) {
          reply({ type: 'error', req: msg.req, message: 'deadline exceeded in worker queue' })
          break
        }
        reply({ type: 'postcode', req: msg.req, hit: postcode(msg.release, msg.code, msg.country) })
        break
      case 'postcodeAddresses':
        if (msg.deadlineEpochMs !== undefined && Date.now() > msg.deadlineEpochMs) {
          reply({ type: 'error', req: msg.req, message: 'deadline exceeded in worker queue' })
          break
        }
        reply({ type: 'postcodeAddresses', req: msg.req, ...postcodeAddresses(msg.release, msg.code, msg.country, msg.limit, msg.offset) })
        break
      case 'streetKey':
        if (msg.deadlineEpochMs !== undefined && Date.now() > msg.deadlineEpochMs) {
          reply({ type: 'error', req: msg.req, message: 'deadline exceeded in worker queue' })
          break
        }
        reply({ type: 'streetKey', req: msg.req, ...streetKey(msg.release, msg.country, msg.postcode, msg.name) })
        break
      case 'reverseCells':
        if (msg.deadlineEpochMs !== undefined && Date.now() > msg.deadlineEpochMs) {
          reply({ type: 'error', req: msg.req, message: 'deadline exceeded in worker queue' })
          break
        }
        reply({ type: 'reverseCells', req: msg.req, ...reverseCells(msg.release, msg.lat, msg.lng, msg.radiusMeters, msg.limit, msg.country, msg.near) })
        break
      case 'reverseStreets':
        if (msg.deadlineEpochMs !== undefined && Date.now() > msg.deadlineEpochMs) {
          reply({ type: 'error', req: msg.req, message: 'deadline exceeded in worker queue' })
          break
        }
        reply({ type: 'reverseStreets', req: msg.req, hits: reverseStreets(msg.release, msg.lat, msg.lng, msg.radiusMeters, msg.limit, msg.near) })
        break
      case 'redirect': {
        if (msg.deadlineEpochMs !== undefined && Date.now() > msg.deadlineEpochMs) {
          reply({ type: 'error', req: msg.req, message: 'deadline exceeded in worker queue' })
          break
        }
        shardsFor(msg.release)
        const successor = redirectFiles.get(msg.release)?.get(msg.id)
        reply({ type: 'redirect', req: msg.req, found: successor !== undefined, successor: successor ?? null })
        break
      }
      case 'pause': {
        // Diagnostics: hold this worker busy, as a stalled disk would.
        const until = performance.now() + msg.ms
        while (performance.now() < until) { /* busy */ }
        reply({ type: 'paused', req: msg.req })
        break
      }
    }
  }
  catch (error) {
    reply({ type: 'error', req: msg.req, message: error instanceof Error ? error.message : String(error) })
  }
}
