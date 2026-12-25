/**
 * Id redirects between releases (#58): what an id from an older release
 * means in this one, for ids this release no longer serves.
 *
 * Built by comparing a release with the one before it. A street, place or
 * postcode document whose id is gone has one of three stories:
 *
 * - it merged into another document: same kind, country, folded name and first
 *   locality, within `MERGE_RADIUS_METERS`; the nearest wins;
 * - it is a street whose town or name was corrected, which changes its id, a
 *   hash of both (#289). The successor is then the street that covers the
 *   place where the old one was and is called what it was, or is still known
 *   by that name, whatever its town. One that only shares another name must
 *   also cover the same ground (`RENAMED_OVERLAP`), as streets that cross do
 *   share those;
 * - it is a street a source used to write in another way (#307): the same words
 *   in another order (`calle robles de los`, `calle de los robles`), or with words
 *   before the name that did not belong to it (`puerto manacor`, `manacor`), on
 *   the same ground;
 * - it was removed.
 *
 * The first two redirect to the successor's id; removals are tombstones. Rows from the previous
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

import type { LatLng, StreetDocument } from './StreetIndex'
import { Database } from 'bun:sqlite'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from './normalize'
import { haversineMeters } from './StreetIndex'

export const REDIRECTS_FILE = 'redirects.sqlite'

/** How far a merged document's successor may be: the distance at which clustering splits a street (#34). */
export const MERGE_RADIUS_METERS = 1500

/** How far outside a street's box the old street's place may lie: positions move a little between releases. */
export const SAME_PLACE_METERS = 60

/** The share of ground (intersection over union of the two boxes) a street that only shares another name must have in common. */
export const RENAMED_OVERLAP = 0.5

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

/** Of the streets one country had in the older release: ids still served, ids that lead to another, ids that lead nowhere. */
export interface StreetIdCounts { kept: number, moved: number, gone: number }

export interface RedirectCounts {
  /** Ids of the older release this one still serves. */
  kept: number
  /** Ids of the older release that lead to another document. */
  moved: number
  /** Of those, the streets found by their place, because their town or name was corrected (#289). */
  corrected: number
  /** Ids of the older release with no successor. */
  gone: number
  /** Rows carried from the older release's own table. */
  carried: number
  /** Tombstones dropped for being older than the grace period. */
  expired: number
  /** Rows in the new table. */
  rows: number
  /** What became of the older release's streets, by country. */
  countries: Record<string, StreetIdCounts>
}

/** The identity two documents share when one merged into the other. */
export function successorKey(doc: Pick<StreetDocument, 'kind' | 'country' | 'name' | 'locality'>): string {
  return [doc.kind, doc.country.toUpperCase(), foldText(doc.name), foldText(doc.locality[0] ?? '')].join('\u0000')
}

type SuccessorDocument = Pick<StreetDocument, 'id' | 'kind' | 'country' | 'name' | 'name_alt' | 'locality' | 'location' | 'bbox'>
type Box = readonly [number, number, number, number]
interface Dropped { id: string, kind: StreetDocument['kind'], country: string, key: string, location: LatLng, box: Box, names: string[] }
interface StandIn { id: string, location: LatLng, box: Box, name: string }

const METERS_PER_DEGREE = 111_320

/** The box a document covers, `meters` larger on every side; around its position alone when it has none. */
function boxOf(doc: Pick<StreetDocument, 'location' | 'bbox'>, meters: number): Box {
  const { lat, lng } = doc.location
  const [west, south, east, north] = doc.bbox ?? [lng, lat, lng, lat]
  const dLat = meters / METERS_PER_DEGREE
  const dLng = dLat / Math.max(0.05, Math.cos(lat * Math.PI / 180))
  return [west - dLng, south - dLat, east + dLng, north + dLat]
}

const contains = (box: Box, p: LatLng): boolean => p.lng >= box[0] && p.lng <= box[2] && p.lat >= box[1] && p.lat <= box[3]

/** Intersection over union. */
function overlap(a: Box, b: Box): number {
  const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0])
  const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
  if (width <= 0 || height <= 0)
    return 0
  const area = (box: Box): number => (box[2] - box[0]) * (box[3] - box[1])
  return width * height / (area(a) + area(b) - width * height)
}

/** Grid cells about 2 km high, so a street is compared with those near it and not with every one of its name. */
const CELL_DEGREES = 0.02
/** A box over more cells than this is not a street anybody could tell by its place. */
const MAX_CELLS = 10_000
const cellOf = (degrees: number): number => Math.floor(degrees / CELL_DEGREES)

/**
 * Finds what became of the documents a release dropped. Tell it all of them
 * first (`drop`), then show it the new release (`offer`): it keeps only the
 * documents one of them may lead to, 1 to 12% of a release instead of all.
 */
class SuccessorSearch {
  private readonly dropped: Dropped[] = []
  private readonly mergeKeys = new Set<string>()
  private readonly nameKeys = new Set<string>()
  private readonly placeKeys = new Set<string>()
  private readonly byMergeKey = new Map<string, Array<{ id: string, location: LatLng }>>()
  private readonly byPlace = new Map<string, StandIn[]>()

  drop(doc: SuccessorDocument): void {
    const key = successorKey(doc)
    this.mergeKeys.add(key)
    // Only streets are told by their place: a town that is gone lies inside others.
    const names = doc.kind === 'street' ? this.names(doc) : []
    for (const name of names) {
      this.nameKeys.add(name)
      this.placeKeys.add(`${name}\u0000${cellOf(doc.location.lng)}:${cellOf(doc.location.lat)}`)
    }
    this.dropped.push({ id: doc.id, kind: doc.kind, country: doc.country, key, location: doc.location, box: boxOf(doc, SAME_PLACE_METERS), names })
  }

  get size(): number {
    return this.dropped.length
  }

  offer(doc: SuccessorDocument): void {
    const key = successorKey(doc)
    if (this.mergeKeys.has(key))
      push(this.byMergeKey, key, { id: doc.id, location: doc.location })
    if (doc.kind !== 'street')
      return
    const names = this.names(doc).filter(name => this.nameKeys.has(name))
    if (!names.length)
      return
    const box = boxOf(doc, SAME_PLACE_METERS)
    const [west, south, east, north] = box.map(cellOf) as [number, number, number, number]
    if ((east - west + 1) * (north - south + 1) > MAX_CELLS)
      return
    const standIn: StandIn = { id: doc.id, location: doc.location, box, name: this.names(doc)[0]! }
    for (const name of names) {
      for (let x = west; x <= east; x++) {
        for (let y = south; y <= north; y++) {
          const place = `${name}\u0000${x}:${y}`
          if (this.placeKeys.has(place))
            push(this.byPlace, place, standIn)
        }
      }
    }
  }

  /** Each dropped document with its successor, and whether that was found by its place. */
  * results(): Generator<{ doc: Dropped, successor: string | null, corrected: boolean }> {
    for (const doc of this.dropped) {
      const merged = nearest(doc.location, this.byMergeKey.get(doc.key) ?? [], MERGE_RADIUS_METERS)
      const successor = merged ?? this.samePlace(doc)
      yield { doc, successor, corrected: merged === null && successor !== null }
    }
  }

  private samePlace(doc: Dropped): string | null {
    const cell = `${cellOf(doc.location.lng)}:${cellOf(doc.location.lat)}`
    const own = doc.names[0]
    const found = new Map<string, { id: string, trust: number, shared: number }>()
    for (const name of doc.names) {
      for (const standIn of this.byPlace.get(`${name}\u0000${cell}`) ?? []) {
        if (found.has(standIn.id) || !contains(standIn.box, doc.location))
          continue
        // Called what this one was, or still known by it, or only sharing a name with it, as streets that cross can.
        const trust = standIn.name === own ? 2 : name === own ? 1 : 0
        const shared = overlap(standIn.box, doc.box)
        if (trust > 0 || shared >= RENAMED_OVERLAP)
          found.set(standIn.id, { id: standIn.id, trust, shared })
      }
    }
    const ranked = [...found.values()].sort((a, b) => b.trust - a.trust || b.shared - a.shared || (a.id < b.id ? -1 : 1))
    return ranked[0]?.id ?? null
  }

  /** Every name of a street within its country, its own first. */
  private names(doc: SuccessorDocument): string[] {
    const country = doc.country.toUpperCase()
    return [...new Set([doc.name, ...doc.name_alt ?? []].map(foldText).filter(Boolean))].map(name => `${country}\u0000${name}`)
  }
}

/** How many words before a street's name may turn out not to belong to it: `aldea alameda`, `puerto d en`. */
const MAX_LEADING_WORDS = 3

/** The words of a folded name in an order of their own, so two orders of them are one key. */
const bagOf = (words: readonly string[]): string => [...words].sort().join(' ')

/**
 * Finds the streets `SuccessorSearch` did not: those a source used to write in
 * another way. Its keys are many, so it is only told of the streets left over.
 */
class RewordedSearch {
  private readonly dropped: Array<{ doc: Dropped, bags: string[] }> = []
  private readonly bags = new Set<string>()
  private readonly byPlace = new Map<string, Array<{ id: string, box: Box }>>()

  drop(doc: Dropped): void {
    const [country, name] = doc.names[0]!.split('\u0000') as [string, string]
    const words = name.split(' ')
    const bags = words.slice(0, MAX_LEADING_WORDS + 1).map((_, leading) => `${country}\u0000${bagOf(words.slice(leading))}`)
    for (const bag of bags) {
      this.bags.add(bag)
      this.byPlace.set(this.placeKey(bag, cellOf(doc.location.lng), cellOf(doc.location.lat)), [])
    }
    this.dropped.push({ doc, bags })
  }

  get size(): number {
    return this.dropped.length
  }

  offer(doc: SuccessorDocument): void {
    if (doc.kind !== 'street')
      return
    const country = doc.country.toUpperCase()
    const bags = [...new Set([doc.name, ...doc.name_alt ?? []].map(name => `${country}\u0000${bagOf(foldText(name).split(' '))}`))].filter(bag => this.bags.has(bag))
    if (!bags.length)
      return
    const box = boxOf(doc, SAME_PLACE_METERS)
    const [west, south, east, north] = box.map(cellOf) as [number, number, number, number]
    if ((east - west + 1) * (north - south + 1) > MAX_CELLS)
      return
    for (const bag of bags) {
      for (let x = west; x <= east; x++) {
        for (let y = south; y <= north; y++)
          this.byPlace.get(this.placeKey(bag, x, y))?.push({ id: doc.id, box })
      }
    }
  }

  * results(): Generator<{ doc: Dropped, successor: string | null }> {
    for (const { doc, bags } of this.dropped)
      yield { doc, successor: this.find(doc, bags) }
  }

  /** The fewest words left out first, then the most ground in common. */
  private find(doc: Dropped, bags: readonly string[]): string | null {
    for (const [leading, bag] of bags.entries()) {
      const found = (this.byPlace.get(this.placeKey(bag, cellOf(doc.location.lng), cellOf(doc.location.lat))) ?? [])
        .filter(({ box }) => contains(box, doc.location))
        .map(({ id, box }) => ({ id, shared: overlap(box, doc.box) }))
        // Fewer words say less, so the street must also be where the old one was.
        .filter(({ shared }) => leading === 0 || shared >= RENAMED_OVERLAP)
        .sort((a, b) => b.shared - a.shared || (a.id < b.id ? -1 : 1))
      if (found[0])
        return found[0].id
    }
    return null
  }

  private placeKey(bag: string, x: number, y: number): string {
    return `${bag}\u0000${x}:${y}`
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list)
    list.push(value)
  else
    map.set(key, [value])
}

function nearest(origin: LatLng, candidates: ReadonlyArray<{ id: string, location: LatLng }>, radius: number): string | null {
  let best: string | null = null
  let bestMeters = radius
  for (const candidate of candidates) {
    const meters = haversineMeters(origin, candidate.location)
    if (meters <= bestMeters) {
      best = candidate.id
      bestMeters = meters
    }
  }
  return best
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

function count(counts: RedirectCounts, doc: Pick<StreetDocument, 'kind' | 'country'>, what: keyof StreetIdCounts): void {
  counts[what]++
  if (doc.kind === 'street')
    (counts.countries[doc.country.toUpperCase()] ??= { kept: 0, moved: 0, gone: 0 })[what]++
}

/** Puts what `search` found into the table; returns the search for the streets it did not find. */
function record(search: SuccessorSearch, redirects: RedirectMap, counts: RedirectCounts, options: RedirectOptions): RewordedSearch {
  const left = new RewordedSearch()
  for (const { doc, successor, corrected } of search.results()) {
    if (successor === null && doc.names.length) {
      left.drop(doc)
      continue
    }
    redirects.set(doc.id, { successor, since: options.today })
    count(counts, doc, successor === null ? 'gone' : 'moved')
    if (corrected)
      counts.corrected++
  }
  return left
}

function recordReworded(search: RewordedSearch, redirects: RedirectMap, counts: RedirectCounts, options: RedirectOptions): void {
  for (const { doc, successor } of search.results()) {
    redirects.set(doc.id, { successor, since: options.today })
    count(counts, doc, successor === null ? 'gone' : 'moved')
    if (successor !== null)
      counts.corrected++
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
 * Redirect builder for large releases, which reads them instead of holding them: keeps only a compact sorted
 * `BigUint64Array` of `after` ids (~8 B/doc) and, of the documents, only the dropped
 * ones and those one of them may lead to (`SuccessorSearch`).
 */
export async function computeRedirectsTwoPass(
  readBefore: () => Iterable<StreetDocument> | AsyncIterable<StreetDocument>,
  readAfter: () => Iterable<StreetDocument> | AsyncIterable<StreetDocument>,
  previous: ReadonlyMap<string, RedirectRow>,
  options: RedirectOptions,
): Promise<{ redirects: RedirectMap, counts: RedirectCounts }> {
  const afterIds = new CompactIdSet()
  for await (const doc of readAfter())
    afterIds.add(doc.id)
  afterIds.freeze()

  const redirects: RedirectMap = new Map()
  const counts: RedirectCounts = { kept: 0, moved: 0, corrected: 0, gone: 0, carried: 0, expired: 0, rows: 0, countries: {} }
  for (const [id, row] of previous) {
    if (afterIds.has(id))
      continue
    redirects.set(id, row)
    counts.carried++
  }

  const search = new SuccessorSearch()
  for await (const doc of readBefore()) {
    if (afterIds.has(doc.id))
      count(counts, doc, 'kept')
    else
      search.drop(doc)
  }
  if (search.size > 0) {
    for await (const doc of readAfter())
      search.offer(doc)
  }
  const left = record(search, redirects, counts, options)
  if (left.size > 0) {
    for await (const doc of readAfter())
      left.offer(doc)
  }
  recordReworded(left, redirects, counts, options)

  return finalizeRedirects(redirects, afterIds, counts, options)
}

export function computeRedirects(
  before: Iterable<StreetDocument>,
  after: Iterable<StreetDocument>,
  previous: ReadonlyMap<string, RedirectRow>,
  options: RedirectOptions,
): { redirects: RedirectMap, counts: RedirectCounts } {
  const newer = [...after]
  const afterIds = new CompactIdSet()
  for (const doc of newer)
    afterIds.add(doc.id)
  afterIds.freeze()

  const redirects: RedirectMap = new Map()
  const counts: RedirectCounts = { kept: 0, moved: 0, corrected: 0, gone: 0, carried: 0, expired: 0, rows: 0, countries: {} }
  for (const [id, row] of previous) {
    if (afterIds.has(id))
      continue
    redirects.set(id, row)
    counts.carried++
  }
  const search = new SuccessorSearch()
  for (const doc of before) {
    if (afterIds.has(doc.id))
      count(counts, doc, 'kept')
    else
      search.drop(doc)
  }
  for (const doc of newer)
    search.offer(doc)
  const left = record(search, redirects, counts, options)
  for (const doc of newer)
    left.offer(doc)
  recordReworded(left, redirects, counts, options)

  return finalizeRedirects(redirects, afterIds, counts, options)
}

/** Write the table into `dir`, replacing any there. */
export function writeRedirects(dir: string, redirects: ReadonlyMap<string, RedirectRow>, meta: { release: string, previous: string, countries?: RedirectCounts['countries'] }): string {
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
      if (meta.countries)
        addMeta.run('countries', JSON.stringify(meta.countries))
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

/** What became of the previous release's streets, as the build that wrote `dir`'s table counted them; null when it did not. */
export function readStreetIdCounts(dir: string): { previous: string, countries: RedirectCounts['countries'] } | null {
  const file = join(dir, REDIRECTS_FILE)
  if (!existsSync(file))
    return null
  const db = new Database(file, { readonly: true })
  try {
    const meta = new Map((db.query('SELECT key, value FROM meta').all() as Array<{ key: string, value: string }>).map(row => [row.key, row.value]))
    const countries = meta.get('countries')
    return countries ? { previous: meta.get('previous') ?? '', countries: JSON.parse(countries) as RedirectCounts['countries'] } : null
  }
  finally {
    db.close()
  }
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
