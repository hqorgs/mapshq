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

export function computeRedirects(
  before: Iterable<StreetDocument>,
  after: Iterable<StreetDocument>,
  previous: ReadonlyMap<string, RedirectRow>,
  options: RedirectOptions,
): { redirects: RedirectMap, counts: RedirectCounts } {
  const afterIds = new Set<string>()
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

  const redirects: RedirectMap = new Map()
  const counts: RedirectCounts = { kept: 0, moved: 0, gone: 0, carried: 0, expired: 0, rows: 0 }
  const today = Date.parse(`${options.today}T00:00:00Z`)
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
  for (const [id, row] of resolved) {
    if (row.successor === null && today - Date.parse(`${row.since}T00:00:00Z`) > options.tombstoneDays * DAY_MS) {
      resolved.delete(id)
      counts.expired++
    }
  }
  counts.rows = resolved.size
  return { redirects: resolved, counts }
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
  const uriSafe = !file.includes('?') && !file.includes('#')
  const db = new Database(uriSafe ? `file:${file}?mode=ro&immutable=1` : file, { readonly: true, safeIntegers: true })
  db.run('PRAGMA query_only = 1')
  db.run('PRAGMA cache_size = -256')
  db.run('PRAGMA mmap_size = 67108864')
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
