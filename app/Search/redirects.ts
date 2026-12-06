/**
 * Id redirects between releases (#58): what an id from an older release
 * means in this one, for ids this release no longer serves.
 *
 * Built by comparing a release with the one before it. A street, place or
 * postcode document whose id is gone either merged into another document
 * (same kind, country, folded name and first locality, within
 * `MERGE_RADIUS_METERS`; the nearest wins) or was removed. Merges redirect
 * to the successor's id; removals are tombstones. Rows from the previous
 * release's table are carried forward and their chains resolved, so an id
 * from any earlier release resolves in one lookup, and an id that comes back
 * is dropped from the table. A tombstone is kept for the grace period
 * (`config.mapshq.ids.tombstoneDays`), so a removed id answers 410 for that
 * long and 404 after; a merge redirect is kept for good.
 *
 * Address ids need no rows of their own: an address id is a street id plus a
 * house number, so it follows its street and keeps its number (#54 resolves
 * the number on the successor street).
 *
 * The table ships in the release directory as `redirects.sqlite`:
 * `redirect (id INTEGER PRIMARY KEY, successor INTEGER, since TEXT)`,
 * `successor` NULL for a tombstone and `since` the date the id left the data. Ids are uint64 and stored as signed 64-bit integers the
 * way the Tier 2 store keys streets.
 */

import type { StreetDocument } from './StreetIndex'
import { Database } from 'bun:sqlite'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from './normalize'
import { haversineMeters } from './StreetIndex'

export const REDIRECTS_FILE = 'redirects.sqlite'

/** How far a merged document's successor may be: the distance at which clustering splits a street (#34). */
export const MERGE_RADIUS_METERS = 1500

/** What an old id became: its successor, or `null` when it was removed, and the date it left the data (YYYY-MM-DD). */
export interface RedirectRow {
  successor: string | null
  since: string
}

/** Old id to what it became. */
export type RedirectMap = Map<string, RedirectRow>

export interface RedirectOptions {
  /** The new release's date, YYYY-MM-DD; ids leaving the data now get it as `since`. */
  today: string
  /** Tombstones older than this are dropped. */
  tombstoneDays: number
}

export interface RedirectCounts {
  /** Ids of the older release this one still serves. */
  kept: number
  /** Ids of the older release that merged into another document. */
  moved: number
  /** Ids of the older release with no successor. */
  gone: number
  /** Rows carried from the older release's own table. */
  carried: number
  /** Tombstones dropped for being older than the grace period. */
  expired: number
  /** Rows in the new table. */
  rows: number
}

/** The identity two documents share when one merged into the other. */
export function successorKey(doc: Pick<StreetDocument, 'kind' | 'country' | 'name' | 'locality'>): string {
  return [doc.kind, doc.country.toUpperCase(), foldText(doc.name), foldText(doc.locality[0] ?? '')].join('\u0000')
}

const DAY_MS = 86_400_000
const MAX_UINT64 = 18446744073709551615n

function parseUint64(id: string): bigint | null {
  if (!id || id.length > 20)
    return null
  for (let i = 0; i < id.length; i++) {
    const c = id.charCodeAt(i)
    if (c < 48 || c > 57)
      return null
  }
  if (id.length > 1 && id.charCodeAt(0) === 48)
    return null
  const n = BigInt(id)
  return n <= MAX_UINT64 ? n : null
}

/**
 * Compact set of document ids backed by a sorted `BigUint64Array` (8 B/id vs
 * ~120 B/id in a `Set<string>`), with a fallback `Set<string>` for non-uint64
 * test ids. Call `freeze()` after inserting all elements before querying.
 */
export class CompactIdSet {
  private buf = new BigUint64Array(1024)
  private count = 0
  private uniqueCount = 0
  private frozen = false
  private other: Set<string> | null = null

  add(id: string): void {
    const n = parseUint64(id)
    if (n === null) {
      (this.other ??= new Set()).add(id)
      return
    }
    if (this.count === this.buf.length) {
      const next = new BigUint64Array(this.buf.length * 2)
      next.set(this.buf)
      this.buf = next
    }
    this.buf[this.count++] = n
    this.frozen = false
  }

  freeze(): this {
    if (this.frozen)
      return this
    if (this.count > 1) {
      const slice = this.buf.subarray(0, this.count)
      slice.sort()
      // Deduplicate in place so `size` is exact.
      let write = 1
      let prev = slice[0]!
      for (let i = 1; i < this.count; i++) {
        const v = slice[i]!
        if (v !== prev) {
          slice[write++] = v
          prev = v
        }
      }
      this.uniqueCount = write
    }
    else {
      this.uniqueCount = this.count
    }
    this.frozen = true
    return this
  }

  get size(): number {
    if (!this.frozen)
      this.freeze()
    return this.uniqueCount + (this.other?.size ?? 0)
  }

  has(id: string): boolean {
    if (!this.frozen)
      this.freeze()
    const n = parseUint64(id)
    if (n === null)
      return this.other?.has(id) ?? false
    let lo = 0
    let hi = this.uniqueCount - 1
    const buf = this.buf
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      const v = buf[mid]!
      if (v === n)
        return true
      if (v < n)
        lo = mid + 1
      else
        hi = mid - 1
    }
    return false
  }

  * [Symbol.iterator](): Generator<string> {
    if (!this.frozen)
      this.freeze()
    for (let i = 0; i < this.uniqueCount; i++)
      yield this.buf[i]!.toString()
    if (this.other) {
      for (const id of this.other)
        yield id
    }
  }
}

function finalizeRedirects(
  redirects: RedirectMap,
  afterIds: { has: (id: string) => boolean },
  counts: RedirectCounts,
  options: RedirectOptions,
): { redirects: RedirectMap, counts: RedirectCounts } {
  const today = Date.parse(`${options.today}T00:00:00Z`)
  // Resolve chains to an id this release serves, or to a tombstone. A chain
  // that ends in a tombstone keeps the date the last feature left.
  const resolved: RedirectMap = new Map()
  for (const [id, first] of redirects) {
    let row = first
    const seen = new Set([id])
    while (row.successor !== null && !afterIds.has(row.successor)) {
      const next = redirects.get(row.successor)
      if (!next || seen.has(row.successor)) {
        row = { successor: null, since: row.since }
        break
      }
      seen.add(row.successor)
      row = next
    }
    resolved.set(id, { successor: row.successor, since: row.successor === null ? row.since : first.since })
  }
  // Forget tombstones past the grace period.
  const maxAgeMs = options.tombstoneDays * DAY_MS
  for (const [id, row] of resolved) {
    if (row.successor === null && today - Date.parse(`${row.since}T00:00:00Z`) > maxAgeMs) {
      resolved.delete(id)
      counts.expired++
    }
  }
  counts.rows = resolved.size
  return { redirects: resolved, counts }
}

/**
 * Two-pass redirect builder for large releases: keeps only a compact sorted
 * `BigUint64Array` of `after` ids (~8 B/doc) and indexes candidate successors
 * ONLY for the `successorKey`s of dropped `before` documents (~1–2% of the
 * corpus instead of 100%), cutting 20M-street peak RAM from ~15 GB to ~200 MB.
 */
export function computeRedirectsTwoPass(
  readBefore: () => Iterable<StreetDocument>,
  readAfter: () => Iterable<StreetDocument>,
  previous: ReadonlyMap<string, RedirectRow>,
  options: RedirectOptions,
): { redirects: RedirectMap, counts: RedirectCounts } {
  const afterIds = new CompactIdSet()
  for (const doc of readAfter())
    afterIds.add(doc.id)
  afterIds.freeze()

  const redirects: RedirectMap = new Map()
  const counts: RedirectCounts = { kept: 0, moved: 0, gone: 0, carried: 0, expired: 0, rows: 0 }
  for (const [id, row] of previous) {
    if (afterIds.has(id))
      continue
    redirects.set(id, row)
    counts.carried++
  }

  const dropped: Array<{ id: string, key: string, lat: number, lng: number }> = []
  const neededKeys = new Set<string>()
  for (const doc of readBefore()) {
    if (afterIds.has(doc.id)) {
      counts.kept++
      continue
    }
    const key = successorKey(doc)
    neededKeys.add(key)
    dropped.push({ id: doc.id, key, lat: doc.location.lat, lng: doc.location.lng })
  }

  if (dropped.length > 0) {
    const byKey = new Map<string, Array<{ id: string, location: { lat: number, lng: number } }>>()
    for (const doc of readAfter()) {
      const key = successorKey(doc)
      if (!neededKeys.has(key))
        continue
      const list = byKey.get(key)
      if (list)
        list.push({ id: doc.id, location: doc.location })
      else
        byKey.set(key, [{ id: doc.id, location: doc.location }])
    }

    for (const doc of dropped) {
      let best: string | null = null
      let bestMeters = MERGE_RADIUS_METERS
      const candidates = byKey.get(doc.key)
      if (candidates) {
        const origin = { lat: doc.lat, lng: doc.lng }
        for (const candidate of candidates) {
          const meters = haversineMeters(origin, candidate.location)
          if (meters <= bestMeters) {
            best = candidate.id
            bestMeters = meters
          }
        }
      }
      redirects.set(doc.id, { successor: best, since: options.today })
      if (best)
        counts.moved++
      else
        counts.gone++
    }
  }

  return finalizeRedirects(redirects, afterIds, counts, options)
}

export function computeRedirects(
  before: Iterable<StreetDocument>,
  after: Iterable<StreetDocument>,
  previous: ReadonlyMap<string, RedirectRow>,
  options: RedirectOptions,
): { redirects: RedirectMap, counts: RedirectCounts } {
  if (Array.isArray(after))
    return computeRedirectsTwoPass(() => before, () => after, previous, options)

  const afterIds = new CompactIdSet()
  const byKey = new Map<string, Array<Pick<StreetDocument, 'id' | 'location'>>>()
  for (const doc of after) {
    afterIds.add(doc.id)
    const key = successorKey(doc)
    const list = byKey.get(key)
    if (list)
      list.push({ id: doc.id, location: doc.location })
    else
      byKey.set(key, [{ id: doc.id, location: doc.location }])
  }
  afterIds.freeze()

  const redirects: RedirectMap = new Map()
  const counts: RedirectCounts = { kept: 0, moved: 0, gone: 0, carried: 0, expired: 0, rows: 0 }
  for (const [id, row] of previous) {
    if (afterIds.has(id))
      continue
    redirects.set(id, row)
    counts.carried++
  }
  for (const doc of before) {
    if (afterIds.has(doc.id)) {
      counts.kept++
      continue
    }
    let best: string | null = null
    let bestMeters = MERGE_RADIUS_METERS
    for (const candidate of byKey.get(successorKey(doc)) ?? []) {
      const meters = haversineMeters(doc.location, candidate.location)
      if (meters <= bestMeters) {
        best = candidate.id
        bestMeters = meters
      }
    }
    redirects.set(doc.id, { successor: best, since: options.today })
    if (best)
      counts.moved++
    else
      counts.gone++
  }

  return finalizeRedirects(redirects, afterIds, counts, options)
}

/** Write the table into `dir`, replacing any there. */
export function writeRedirects(dir: string, redirects: ReadonlyMap<string, RedirectRow>, meta: { release: string, previous: string }): string {
  const file = join(dir, REDIRECTS_FILE)
  const partial = `${file}.partial`
  rmSync(partial, { force: true })
  const db = new Database(partial, { create: true, safeIntegers: true })
  try {
    db.run('PRAGMA journal_mode = OFF')
    db.run('CREATE TABLE redirect (id INTEGER PRIMARY KEY, successor INTEGER, since TEXT NOT NULL)')
    db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID')
    const insert = db.prepare('INSERT INTO redirect (id, successor, since) VALUES (?, ?, ?)')
    const addMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    db.transaction(() => {
      for (const [id, { successor, since }] of redirects) insert.run(BigInt.asIntN(64, BigInt(id)), successor === null ? null : BigInt.asIntN(64, BigInt(successor)), since)
      addMeta.run('release', meta.release)
      addMeta.run('previous', meta.previous)
      addMeta.run('rows', String(redirects.size))
    })()
    insert.finalize()
    addMeta.finalize()
  }
  finally {
    db.close()
  }
  renameSync(partial, file)
  return file
}

/** Every row of a release's table (build time: carrying rows forward, measuring stability). */
export function readRedirects(dir: string): RedirectMap {
  const file = join(dir, REDIRECTS_FILE)
  const redirects: RedirectMap = new Map()
  if (!existsSync(file))
    return redirects
  const db = new Database(file, { readonly: true, safeIntegers: true })
  try {
    for (const row of db.query('SELECT id, successor, since FROM redirect').iterate() as Iterable<{ id: bigint, successor: bigint | null, since: string }>)
      redirects.set(BigInt.asUintN(64, row.id).toString(), { successor: row.successor === null ? null : BigInt.asUintN(64, row.successor).toString(), since: row.since })
  }
  finally {
    db.close()
  }
  return redirects
}

/** A read handle for serving: one prepared point query. */
export interface RedirectFile {
  /** `undefined` when the id has no row; `null` for a tombstone. */
  get: (id: string) => string | null | undefined
  close: () => void
}

export function openRedirects(file: string): RedirectFile {
  // A plain read-only open: Bun's SQLite on Linux does not parse `file:` URIs.
  const db = new Database(file, { readonly: true, safeIntegers: true })
  db.run('PRAGMA query_only = 1')
  db.run('PRAGMA cache_size = -128')
  db.run('PRAGMA mmap_size = 0')
  const query = db.prepare('SELECT successor FROM redirect WHERE id = ?')
  return {
    get(id) {
      let key: bigint
      try {
        key = BigInt.asIntN(64, BigInt(id))
      }
      catch {
        return undefined
      }
      const row = query.get(key) as { successor: bigint | null } | null
      if (!row)
        return undefined
      return row.successor === null ? null : BigInt.asUintN(64, row.successor).toString()
    },
    close() {
      query.finalize()
      db.close()
    },
  }
}
