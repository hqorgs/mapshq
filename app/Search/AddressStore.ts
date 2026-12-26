/**
 * The Tier 2 address store, read from the API process (#49).
 *
 * `bun:sqlite` is synchronous, and a page-cache miss on the main thread
 * would stall every request in flight. So the read-only handles live in a
 * small pool of Bun workers (`address-store.worker.ts`); this facade sends
 * each request's lookups as one message to one worker and gets decoded
 * entries back.
 *
 * - A release is the set of `addr-<shard>.sqlite` files in one directory
 *   (or one file), each with the manifest the builder wrote (#35). Opening
 *   checks the manifest (format and normalization versions, the build-time
 *   `quick_check`, the byte size) instead of re-checking the file per start.
 * - `switchRelease` opens the new files in every worker, then moves the
 *   pointer; requests already sent finish on the old handles, which close
 *   once they drain (#41 drives it).
 * - A timeout or a worker failure resolves to `{ status: 'unavailable' }`,
 *   never a rejection, so the caller degrades to street confidence.
 */

import type { HouseNumberEntry, HouseNumberMatch } from './tier2/codec'
import type { AddressStoreManifest } from './tier2/build'
import type { LagMonitor, LagSnapshot } from './EventLoopLag'
import type { LatLng } from './StreetIndex'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { assertNormalizationVersion } from './normalize'
import { lagMonitor } from './EventLoopLag'
import { REDIRECTS_FILE } from './redirects'
import { countriesNear } from './Query/countryAt'
import { TIER2_FORMAT, manifestFileName } from './tier2/build'
import { TIER2_FORMAT_VERSION } from './tier2/codec'

export interface AddressStoreOptions {
  /** A release directory holding `addr-<shard>.sqlite` files, or one such file. */
  path: string
  /** Worker count. Default 2. */
  workers?: number
  /** SQLite `mmap_size` per handle; 0 reads through the page cache with pread. Default 0. */
  mmapBytes?: number
  /** Per-request budget before the result is `unavailable`. Default 50 ms. */
  timeoutMs?: number
  /** The same for a reverse lookup, which reads more of the disk and is no keystroke. Default 500 ms. */
  reverseTimeoutMs?: number
  /** Require and check each file's manifest. Default true. */
  verifyManifest?: boolean
  /** Run an event-loop lag monitor and report it in `stats()`. Default false. */
  monitorLag?: boolean
}

/** A street to look up: its id, optionally the country (routes to that shard) and a house number to search. */
export interface StreetRef {
  id: bigint | string
  country?: string
  houseNumber?: string
}

export interface StreetResult {
  id: string
  found: boolean
  shard?: string
  /** Entries on the street. */
  addresses?: number
  /** Every entry, when no house number was asked for. */
  entries?: HouseNumberEntry[]
  /** The search result, when a house number was asked for. */
  match?: HouseNumberMatch
  /** Simplified street centreline from Tier 2 `geometry` table when interpolation may run (#146). */
  geometry?: LatLng[]
}

export type UnavailableReason = 'timeout' | 'worker-failed' | 'closed' | 'error'

export interface Unavailable {
  status: 'unavailable'
  reason: UnavailableReason
  detail?: string
}

export type StreetLookup = { status: 'ok', release: string, streets: StreetResult[] } | Unavailable

export interface PostcodeHit {
  code: string
  country: string
  shard: string
  /** The `postcode` table row (#30, app/Search/tier2/build.ts): `code`, `lat`, `lon`, `addresses`, the extent, `locality`, `region`, `source`. */
  row: Record<string, unknown>
}

export type PostcodeLookup = { status: 'ok', release: string, hit: PostcodeHit | null } | Unavailable

/** One address on a unit postcode: a base number, or one unit hung off it. */
export interface PostcodeAddress {
  /** The street (Tier 1 document id) it is on. */
  streetId: string
  houseNumber: string
  unit: string | null
  latE6: number
  lngE6: number
  placement: HouseNumberEntry['placement']
  source: string
}

/**
 * A page of the addresses on one unit postcode (#156), in street id and
 * house-number order. `supported` is false when the country's shard keeps
 * no postcode streets (no unit postcodes, or a store built before them).
 */
export interface PostcodeAddressPage {
  supported: boolean
  total: number
  addresses: PostcodeAddress[]
}

export type PostcodeAddressLookup = ({ status: 'ok', release: string } & PostcodeAddressPage) | Unavailable

/** What an id this release does not serve became (#58): `found` false when the release knows nothing of it. */
export type RedirectLookup = { status: 'ok', release: string, found: boolean, successor: string | null } | Unavailable

/**
 * The streets a verification key names (#141): `supported` is false when no
 * shard of the country has the key index (a release built before it).
 */
export interface StreetKeyHits {
  supported: boolean
  ids: string[]
}

export type StreetKeyLookup = ({ status: 'ok', release: string } & StreetKeyHits) | Unavailable

/** One address found near a coordinate from the Tier 2 quadkey `cell` table (#140). */
export interface ReverseCellAddress {
  streetId: string
  houseNumber: string
  unit: string | null
  latE6: number
  lngE6: number
  postcode: string | null
  placement: HouseNumberEntry['placement']
  source: string
  distanceMeters: number
  shard: string
}

/** Nearest addresses returned by `AddressStore.lookupReverseCells` (#140). */
export interface ReverseCellHits {
  supported: boolean
  hits: ReverseCellAddress[]
}

/** One street near a coordinate, by its nearest address or, where it has none, its nearest point (#275). */
export interface ReverseStreet {
  streetId: string
  distanceMeters: number
}

/** Nearest streets returned by `AddressStore.lookupReverseStreets`. */
export interface ReverseStreetHits {
  hits: ReverseStreet[]
}

export type ReverseStreetLookup = ({ status: 'ok', release: string } & ReverseStreetHits) | Unavailable

export type ReverseCellLookup = ({ status: 'ok', release: string } & ReverseCellHits) | Unavailable

export interface AddressStoreStats {
  release: string | null
  draining: string[]
  workers: number
  /** Messages sent to each worker since open. */
  messages: number[]
  inFlight: number
  timeouts: number
  workerFailures: number
  eventLoopLag?: LagSnapshot
}

// --- worker protocol ---------------------------------------------------------

export type WorkerRequest =
  | { type: 'open', req: number, release: number, shards: Array<{ name: string, file: string }>, redirects?: string, mmapBytes: number }
  | { type: 'close', req: number, release: number }
  | { type: 'lookup', req: number, release: number, streets: Array<{ id: string, country?: string, houseNumber?: string }>, deadlineEpochMs?: number }
  | { type: 'postcode', req: number, release: number, code: string, country: string, deadlineEpochMs?: number }
  | { type: 'postcodeAddresses', req: number, release: number, code: string, country: string, limit: number, offset: number, deadlineEpochMs?: number }
  | { type: 'redirect', req: number, release: number, id: string, deadlineEpochMs?: number }
  | { type: 'streetKey', req: number, release: number, country: string, postcode: string, name: string, deadlineEpochMs?: number }
  | { type: 'reverseCells', req: number, release: number, lat: number, lng: number, radiusMeters: number, limit: number, country?: string, near?: string[], deadlineEpochMs?: number }
  | { type: 'reverseStreets', req: number, release: number, lat: number, lng: number, radiusMeters: number, limit: number, near?: string[], deadlineEpochMs?: number }
  | { type: 'pause', req: number, ms: number }

export type WorkerReply =
  | { type: 'opened' | 'closed' | 'paused', req: number }
  | { type: 'streets', req: number, streets: StreetResult[] }
  | { type: 'postcode', req: number, hit: PostcodeHit | null }
  | ({ type: 'postcodeAddresses', req: number } & PostcodeAddressPage)
  | { type: 'redirect', req: number, found: boolean, successor: string | null }
  | ({ type: 'streetKey', req: number } & StreetKeyHits)
  | ({ type: 'reverseCells', req: number } & ReverseCellHits)
  | ({ type: 'reverseStreets', req: number } & ReverseStreetHits)
  | { type: 'error', req: number, message: string }

export class AddressStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AddressStoreError'
  }
}

interface Release {
  seq: number
  label: string
  shards: Array<{ name: string, file: string }>
  /** The release's id redirects (#58), when it ships them. */
  redirects?: string
  inFlight: number
}

interface Pending {
  resolve: (reply: WorkerReply | Unavailable) => void
  timer?: ReturnType<typeof setTimeout>
  release?: Release
}

interface Slot {
  worker: Worker
  pending: Map<number, Pending>
  messages: number
  alive: boolean
  /** Restarts in a row without the worker coming back healthy; drives the backoff. */
  restarts: number
  /** Set while the slot waits out its backoff before a new worker starts. */
  respawn?: ReturnType<typeof setTimeout>
}

/** First restart is immediate; after that 250 ms, doubling, up to 30 s. */
export function restartDelayMs(restarts: number): number {
  return restarts <= 1 ? 0 : Math.min(30_000, 250 * 2 ** (restarts - 2))
}

/** Read and check the release at `path`: one shard per `addr-<shard>.sqlite`, and its id redirects (#58) when present. */
export function readRelease(path: string, verifyManifest = true): { label: string, shards: Array<{ name: string, file: string, manifest?: AddressStoreManifest }>, redirects?: string } {
  if (!existsSync(path)) throw new AddressStoreError(`no address store at ${path}`)
  const isDir = statSync(path).isDirectory()
  const redirects = isDir && existsSync(join(path, REDIRECTS_FILE)) ? join(path, REDIRECTS_FILE) : undefined
  const files = isDir
    ? readdirSync(path).filter(f => /^addr-[a-z0-9][a-z0-9-]*\.sqlite$/.test(f)).sort().map(f => join(path, f))
    : [path]
  if (!files.length) throw new AddressStoreError(`no addr-<shard>.sqlite files in ${path}`)
  const shards = files.map((file) => {
    const name = basename(file).replace(/^addr-/, '').replace(/\.sqlite$/, '')
    if (!verifyManifest) return { name, file }
    const manifestPath = join(dirname(file), manifestFileName(name))
    if (!existsSync(manifestPath)) throw new AddressStoreError(`${file} has no manifest (${basename(manifestPath)})`)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as AddressStoreManifest
    if (manifest.format !== TIER2_FORMAT || manifest.formatVersion !== TIER2_FORMAT_VERSION)
      throw new AddressStoreError(`${file}: format ${manifest.format} v${manifest.formatVersion}, this build reads ${TIER2_FORMAT} v${TIER2_FORMAT_VERSION}`)
    assertNormalizationVersion(manifest.normalizationVersion, file)
    if (manifest.quickCheck !== 'ok')
      throw new AddressStoreError(`${file}: quick_check at publish time was "${manifest.quickCheck}"`)
    const bytes = statSync(file).size
    if (bytes !== manifest.bytes)
      throw new AddressStoreError(`${file}: ${bytes} bytes on disk, manifest says ${manifest.bytes}`)
    return { name, file, manifest }
  })
  const releases = new Set(shards.map(s => s.manifest?.release).filter(Boolean))
  return { label: releases.size === 1 ? String([...releases][0]) : path, shards, ...(redirects ? { redirects } : {}) }
}

export class AddressStore {
  private slots: Slot[] = []
  private current?: Release
  private readonly live = new Map<number, Release>()
  private seq = 0
  private req = 0
  private next = 0
  private timeouts = 0
  private failures = 0
  private closed = false
  private monitor?: LagMonitor
  private switching: Promise<void> = Promise.resolve()

  private constructor(private readonly options: Required<Omit<AddressStoreOptions, 'path'>>) {}

  /** Start the workers and open the release at `options.path`. */
  static async open(options: AddressStoreOptions): Promise<AddressStore> {
    const store = new AddressStore({
      workers: Math.max(1, Math.floor(options.workers ?? 2)),
      mmapBytes: options.mmapBytes ?? 0,
      timeoutMs: options.timeoutMs ?? 50,
      reverseTimeoutMs: options.reverseTimeoutMs ?? 500,
      verifyManifest: options.verifyManifest ?? true,
      monitorLag: options.monitorLag ?? false,
    })
    for (let i = 0; i < store.options.workers; i++) store.slots.push(store.spawn())
    try {
      await store.switchRelease(options.path)
    }
    catch (error) {
      await store.close()
      throw error
    }
    if (store.options.monitorLag) store.monitor = lagMonitor()
    return store
  }

  private spawn(restarts = 0): Slot {
    const worker = new Worker(new URL('./address-store.worker.ts', import.meta.url).href)
    const slot: Slot = { worker, pending: new Map(), messages: 0, alive: true, restarts }
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const p = slot.pending.get(event.data.req)
      if (!p) return // already timed out
      slot.pending.delete(event.data.req)
      this.settle(p, event.data)
    }
    const fail = (detail: string): void => this.workerFailed(slot, detail)
    worker.onerror = event => fail(event.message || 'worker error')
    worker.addEventListener('close', () => fail('worker exited'))
    return slot
  }

  private settle(p: Pending, reply: WorkerReply | Unavailable): void {
    if (p.timer) clearTimeout(p.timer)
    if (p.release) this.release(p.release)
    p.resolve(reply)
  }

  /**
   * Fail what the worker held and replace it, re-opening every live release.
   * A worker that keeps dying (a damaged file it crashes on, memory it cannot
   * get) is restarted with a growing delay rather than in a tight loop; the
   * slot is skipped meanwhile, and a lookup with no live worker answers
   * unavailable. Once a replacement has every live release open, the count
   * starts again.
   */
  private workerFailed(slot: Slot, detail: string): void {
    if (!slot.alive) return
    slot.alive = false
    this.failures++
    for (const p of slot.pending.values()) this.settle(p, { status: 'unavailable', reason: 'worker-failed', detail })
    slot.pending.clear()
    slot.worker.terminate()
    if (this.closed) return
    const index = this.slots.indexOf(slot)
    if (index === -1) return
    const restarts = slot.restarts + 1
    const delay = restartDelayMs(restarts)
    if (delay === 0) {
      this.replace(index, restarts)
      return
    }
    slot.respawn = setTimeout(() => {
      slot.respawn = undefined
      if (!this.closed && this.slots[index] === slot) this.replace(index, restarts)
    }, delay)
    slot.respawn.unref?.()
  }

  private replace(index: number, restarts: number): void {
    const fresh = this.spawn(restarts)
    this.slots[index] = fresh
    const reopened = [...this.live.values()].map(r =>
      this.send(fresh, { type: 'open', req: 0, release: r.seq, shards: r.shards, ...(r.redirects ? { redirects: r.redirects } : {}), mmapBytes: this.options.mmapBytes }, 30_000)
        .then(reply => !('status' in reply) && reply.type === 'opened'))
    void Promise.all(reopened).then((ok) => {
      if (ok.every(Boolean)) fresh.restarts = 0
      else this.workerFailed(fresh, 'reopen failed after worker restart')
    })
  }

  private send(slot: Slot, msg: WorkerRequest, timeoutMs: number, release?: Release): Promise<WorkerReply | Unavailable> {
    return new Promise((resolve) => {
      if (!slot.alive) {
        resolve({ status: 'unavailable', reason: 'worker-failed' })
        return
      }
      const req = ++this.req
      const pending: Pending = { resolve, release }
      if (release) release.inFlight++
      pending.timer = setTimeout(() => {
        if (!slot.pending.delete(req)) return
        this.timeouts++
        this.settle(pending, { status: 'unavailable', reason: 'timeout', detail: `no answer within ${timeoutMs} ms` })
      }, timeoutMs)
      slot.pending.set(req, pending)
      slot.messages++
      slot.worker.postMessage({ ...msg, req })
    })
  }

  /** The least busy live worker, round-robin among equals. */
  private pick(): Slot | undefined {
    let best: Slot | undefined
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[(this.next + i) % this.slots.length]!
      if (slot.alive && (!best || slot.pending.size < best.pending.size)) best = slot
    }
    this.next = (this.next + 1) % this.slots.length
    return best
  }

  private release(r: Release): void {
    r.inFlight--
    if (r.inFlight === 0 && r !== this.current && this.live.has(r.seq)) this.retire(r)
  }

  private retire(r: Release): void {
    this.live.delete(r.seq)
    for (const slot of this.slots) void this.send(slot, { type: 'close', req: 0, release: r.seq }, 30_000)
  }

  /**
   * Open the release at `path` in every worker, then make it current. The
   * previous release keeps serving the requests already sent to it and is
   * closed when the last one returns. Serialized so concurrent calls never
   * interleave their open/retire phases.
   */
  async switchRelease(path: string): Promise<void> {
    const run = this.switching.then(() => this.doSwitchRelease(path))
    this.switching = run.catch(() => {})
    return run
  }

  private async doSwitchRelease(path: string): Promise<void> {
    if (this.closed) throw new AddressStoreError('address store is closed')
    const { label, shards, redirects } = readRelease(path, this.options.verifyManifest)
    const release: Release = { seq: ++this.seq, label, shards: shards.map(s => ({ name: s.name, file: s.file })), ...(redirects ? { redirects } : {}), inFlight: 0 }
    const replies = await Promise.all(this.slots.map(slot => this.send(slot, { type: 'open', req: 0, release: release.seq, shards: release.shards, ...(release.redirects ? { redirects: release.redirects } : {}), mmapBytes: this.options.mmapBytes }, 30_000)))
    const failed = replies.find(r => 'status' in r || r.type !== 'opened')
    if (failed) {
      for (const slot of this.slots) void this.send(slot, { type: 'close', req: 0, release: release.seq }, 30_000)
      const why = 'status' in failed ? failed.detail ?? failed.reason : failed.type === 'error' ? failed.message : failed.type
      throw new AddressStoreError(`could not open ${path}: ${why}`)
    }
    const previous = this.current
    this.live.set(release.seq, release)
    this.current = release
    if (previous && previous.inFlight === 0) this.retire(previous)
  }

  /** Send one lookup or postcode request to the least busy worker, on the current release. */
  private async request(msg: { type: 'lookup', streets: Array<{ id: string, country?: string, houseNumber?: string }> } | { type: 'postcode', code: string, country: string } | { type: 'postcodeAddresses', code: string, country: string, limit: number, offset: number } | { type: 'redirect', id: string } | { type: 'streetKey', country: string, postcode: string, name: string } | { type: 'reverseCells', lat: number, lng: number, radiusMeters: number, limit: number, country?: string, near?: string[] } | { type: 'reverseStreets', lat: number, lng: number, radiusMeters: number, limit: number, near?: string[] }, timeoutMs = this.options.timeoutMs): Promise<{ release: Release, reply: WorkerReply } | Unavailable> {
    if (this.closed || !this.current) return { status: 'unavailable', reason: 'closed' }
    const slot = this.pick()
    if (!slot) return { status: 'unavailable', reason: 'worker-failed' }
    const release = this.current
    const deadlineEpochMs = Date.now() + timeoutMs
    const reply = await this.send(slot, { ...msg, req: 0, release: release.seq, deadlineEpochMs }, timeoutMs, release)
    if ('status' in reply) return reply
    if (reply.type === 'error') return { status: 'unavailable', reason: 'error', detail: reply.message }
    return { release, reply }
  }

  /**
   * Look up streets by id, in one message to one worker. With
   * `houseNumbers` (one per id, or one for all) the worker searches each
   * street and returns only the match, not every entry.
   */
  async lookupStreets(ids: ReadonlyArray<bigint | string | StreetRef>, options: { houseNumbers?: string | ReadonlyArray<string | undefined> } = {}): Promise<StreetLookup> {
    const streets = ids.map((ref, i) => {
      const r: StreetRef = typeof ref === 'object' ? ref : { id: ref }
      const hn = r.houseNumber ?? (typeof options.houseNumbers === 'string' ? options.houseNumbers : options.houseNumbers?.[i])
      return { id: String(r.id), ...(r.country ? { country: r.country } : {}), ...(hn !== undefined ? { houseNumber: hn } : {}) }
    })
    if (!streets.length) return { status: 'ok', release: this.current?.label ?? '', streets: [] }
    const result = await this.request({ type: 'lookup', streets })
    if ('status' in result) return result
    if (result.reply.type !== 'streets') return { status: 'unavailable', reason: 'error', detail: `unexpected reply ${result.reply.type}` }
    return { status: 'ok', release: result.release.label, streets: result.reply.streets }
  }

  /** A full unit postcode (#30) from the country's shard, matched without spaces. */
  async lookupPostcode(code: string, country: string): Promise<PostcodeLookup> {
    const result = await this.request({ type: 'postcode', code, country })
    if ('status' in result) return result
    if (result.reply.type !== 'postcode') return { status: 'unavailable', reason: 'error', detail: `unexpected reply ${result.reply.type}` }
    return { status: 'ok', release: result.release.label, hit: result.reply.hit }
  }

  /** A page of the addresses on a full unit postcode (#156), from the country's shard. */
  async lookupPostcodeAddresses(code: string, country: string, page: { limit: number, offset: number }): Promise<PostcodeAddressLookup> {
    const result = await this.request({ type: 'postcodeAddresses', code, country, limit: page.limit, offset: page.offset })
    if ('status' in result) return result
    if (result.reply.type !== 'postcodeAddresses') return { status: 'unavailable', reason: 'error', detail: `unexpected reply ${result.reply.type}` }
    const { supported, total, addresses } = result.reply
    return { status: 'ok', release: result.release.label, supported, total, addresses }
  }

  /**
   * What a document id the current release does not serve became (#58): its
   * successor, a tombstone (`successor: null`), or nothing known
   * (`found: false`, also when the release ships no redirects).
   */
  async redirect(id: string): Promise<RedirectLookup> {
    const result = await this.request({ type: 'redirect', id })
    if ('status' in result) return result
    if (result.reply.type !== 'redirect') return { status: 'unavailable', reason: 'error', detail: `unexpected reply ${result.reply.type}` }
    return { status: 'ok', release: result.release.label, found: result.reply.found, successor: result.reply.successor }
  }

  /**
   * The streets with an address written on `postcode` under the canonical
   * street `name` (#141, `tier2/verifyKey.ts`), from the country's shards.
   */
  async lookupStreetKey(country: string, postcode: string, name: string): Promise<StreetKeyLookup> {
    const result = await this.request({ type: 'streetKey', country, postcode, name })
    if ('status' in result) return result
    if (result.reply.type !== 'streetKey') return { status: 'unavailable', reason: 'error', detail: `unexpected reply ${result.reply.type}` }
    return { status: 'ok', release: result.release.label, supported: result.reply.supported, ids: result.reply.ids }
  }

  /**
   * Nearest address points within `options.radiusMeters` of `point` from the
   * Tier 2 zoom-16 quadkey `cell` table (#140). Runs in one worker turn.
   */
  async lookupReverseCells(point: LatLng, options: { radiusMeters: number, limit: number, country?: string }): Promise<ReverseCellLookup> {
    const result = await this.request({
      type: 'reverseCells',
      lat: point.lat,
      lng: point.lng,
      radiusMeters: options.radiusMeters,
      limit: options.limit,
      ...(options.country ? { country: options.country } : { near: countriesNear(point) }),
    }, this.options.reverseTimeoutMs)
    if ('status' in result) return result
    if (result.reply.type !== 'reverseCells') return { status: 'unavailable', reason: 'error', detail: `unexpected reply ${result.reply.type}` }
    return { status: 'ok', release: result.release.label, supported: result.reply.supported, hits: result.reply.hits }
  }

  /** The streets nearest a coordinate, closest first (#275). */
  async lookupReverseStreets(point: LatLng, options: { radiusMeters: number, limit: number }): Promise<ReverseStreetLookup> {
    const result = await this.request({ type: 'reverseStreets', lat: point.lat, lng: point.lng, radiusMeters: options.radiusMeters, limit: options.limit, near: countriesNear(point) }, this.options.reverseTimeoutMs)
    if ('status' in result) return result
    if (result.reply.type !== 'reverseStreets') return { status: 'unavailable', reason: 'error', detail: `unexpected reply ${result.reply.type}` }
    return { status: 'ok', release: result.release.label, hits: result.reply.hits }
  }

  /** Diagnostics: keep every worker busy for `ms`, as a stalled disk would (tests, load harness). */
  async pauseWorkers(ms: number): Promise<void> {
    await Promise.all(this.slots.map(slot => this.send(slot, { type: 'pause', req: 0, ms }, ms + 30_000)))
  }

  /** Diagnostics: kill one worker as a crash would. It is replaced and its requests resolve as unavailable. */
  crashWorker(index = 0): void {
    const slot = this.slots[index % this.slots.length]
    if (slot) this.workerFailed(slot, 'crashed on request')
  }

  stats(): AddressStoreStats {
    return {
      release: this.current?.label ?? null,
      draining: [...this.live.values()].filter(r => r !== this.current).map(r => r.label),
      workers: this.slots.length,
      messages: this.slots.map(s => s.messages),
      inFlight: this.slots.reduce((n, s) => n + s.pending.size, 0),
      timeouts: this.timeouts,
      workerFailures: this.failures,
      ...(this.monitor ? { eventLoopLag: this.monitor.snapshot() } : {}),
    }
  }

  /** Stop the workers. Pending lookups resolve as unavailable. */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.monitor?.stop()
    for (const slot of this.slots) {
      slot.alive = false
      if (slot.respawn) clearTimeout(slot.respawn)
      for (const p of slot.pending.values()) this.settle(p, { status: 'unavailable', reason: 'closed' })
      slot.pending.clear()
      slot.worker.terminate()
    }
    this.live.clear()
    this.current = undefined
  }
}
