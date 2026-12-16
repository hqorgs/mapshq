/**
 * Tier 1 on Typesense (#46): `StreetIndex` over the framework's search driver.
 *
 * Every Typesense call goes through `useSearchEngine()` (multi-search,
 * streamed import, collections, health); nothing here talks HTTP itself.
 *
 * - **One request per keystroke.** All hypotheses of a query go out as one
 *   multi-search, one search per hypothesis.
 * - **Releases are collections.** Release `r` lives in `streets_<r>`.
 *   `activate` makes it the one `search` reads; the API addresses it by the
 *   release the pointer names (#41), so Tier 1 and Tier 2 always answer from
 *   the same release.
 * - **Ranking is the contract's.** Typesense sorts by text-match bucket, then
 *   distance (with a proximity point), then importance, as `compareHits` does.
 *   `textScore` is each hit's text match relative to the best in its list,
 *   and `typos` is counted with the same token rules as the memory engine.
 * - Parameters come from `config.mapshq.typesense`.
 */

import type { SearchCollectionSchema, SearchEngineDriver, SearchEngineMultiSearchQuery, SearchEngineSearchParams } from '@stacksjs/types'
import type { ImportResult, IndexHealth, IndexStats, NearestQuery, SearchOptions, StreetDocument, StreetField, StreetHit, StreetHypothesis, StreetIndex, StreetKind } from './StreetIndex'
import { config } from '@stacksjs/config'
import { useSearchEngine } from '@stacksjs/search-engine'
import { tokenize, tokenMatch } from './MemoryStreetIndex'
import { compareHits, haversineMeters, IndexTimeoutError, IndexUnavailableError, STREET_FIELDS } from './StreetIndex'

/** 0.5° (~55 km) grid cell id packed into a positive int32: `(latIdx << 10) | lngIdx`. */
const CELL_SCALE = 2
const LAT_CELLS = 180 * CELL_SCALE
const LNG_CELLS = 360 * CELL_SCALE

export function geoCell(lat: number, lng: number): number {
  const latIdx = Math.max(0, Math.min(LAT_CELLS - 1, Math.floor((lat + 90) * CELL_SCALE)))
  const normLng = (((lng + 180) % 360) + 360) % 360
  const lngIdx = Math.min(LNG_CELLS - 1, Math.floor(normLng * CELL_SCALE))
  return (latIdx << 10) | lngIdx
}

/** 3×3 neighborhood of 0.5° cells (~165 km span) for quantized proximity search. */
export function proximityCells(lat: number, lng: number): number[] {
  const latIdx = Math.max(0, Math.min(LAT_CELLS - 1, Math.floor((lat + 90) * CELL_SCALE)))
  const lngIdx = Math.min(LNG_CELLS - 1, Math.floor(((((lng + 180) % 360) + 360) % 360) * CELL_SCALE))
  const out: number[] = []
  for (let dLat = -1; dLat <= 1; dLat++) {
    const la = latIdx + dLat
    if (la < 0 || la >= LAT_CELLS) continue
    const row = la << 10
    for (let dLng = -1; dLng <= 1; dLng++) {
      const lo = ((lngIdx + dLng) % LNG_CELLS + LNG_CELLS) % LNG_CELLS
      out.push(row | lo)
    }
  }
  return out
}

/** All 0.5° cells overlapping the circle of `radiusMeters` around `(lat, lng)`. */
function cellsInRadius(lat: number, lng: number, radiusMeters: number): number[] {
  const degLat = radiusMeters / 111_320
  const cosLat = Math.max(0.05, Math.cos(lat * Math.PI / 180))
  const degLng = Math.min(180, degLat / cosLat)
  const minLatIdx = Math.max(0, Math.floor((lat - degLat + 90) * CELL_SCALE))
  const maxLatIdx = Math.min(LAT_CELLS - 1, Math.floor((lat + degLat + 90) * CELL_SCALE))
  const spanLng = Math.min(LNG_CELLS - 1, Math.ceil(degLng * CELL_SCALE) + 1)
  const centerLngIdx = Math.min(LNG_CELLS - 1, Math.floor(((((lng + 180) % 360) + 360) % 360) * CELL_SCALE))
  const fullLng = spanLng * 2 + 1 >= LNG_CELLS
  const out: number[] = []
  for (let la = minLatIdx; la <= maxLatIdx; la++) {
    const row = la << 10
    if (fullLng) {
      for (let lo = 0; lo < LNG_CELLS; lo++) out.push(row | lo)
    }
    else {
      for (let d = -spanLng; d <= spanLng; d++) {
        const lo = ((centerLngIdx + d) % LNG_CELLS + LNG_CELLS) % LNG_CELLS
        out.push(row | lo)
      }
    }
  }
  return out
}

/** Above this many cells a bbox is left to the caller's exact filter rather than sent to the engine. */
const MAX_BBOX_CELLS = 512

/**
 * The 0.5° cells a `[west, south, east, north]` box overlaps, across the
 * antimeridian when west > east; undefined when the box is too large to be
 * worth an engine filter (the caller still filters hits exactly).
 */
export function cellsInBbox(bbox: readonly [number, number, number, number]): number[] | undefined {
  const [w, south, e, n] = bbox
  const minLat = Math.max(0, Math.floor((Math.min(south, n) + 90) * CELL_SCALE))
  const maxLat = Math.min(LAT_CELLS - 1, Math.floor((Math.max(south, n) + 90) * CELL_SCALE))
  const lngIdx = (lng: number): number => Math.min(LNG_CELLS - 1, Math.floor(((((lng + 180) % 360) + 360) % 360) * CELL_SCALE))
  const west = lngIdx(w)
  const east = lngIdx(e)
  const wraps = w > e
  const width = wraps ? LNG_CELLS - west + east + 1 : east - west + 1
  if (width * (maxLat - minLat + 1) > MAX_BBOX_CELLS)
    return undefined
  const out: number[] = []
  for (let la = minLat; la <= maxLat; la++) {
    for (let i = 0; i < width; i++)
      out.push((la << 10) | ((west + i) % LNG_CELLS))
  }
  return out
}

/** True when every requested kind has an indexed Typesense `geopoint` (places, postcodes and points of interest, not streets). */
const usesIndexedLocation = (kinds?: readonly StreetKind[]): boolean =>
  Boolean(kinds?.length && !kinds.includes('street'))

/**
 * The collection schema (#45, #221): searchable text pre-folded by the shared
 * normalizer; display fields and street coordinates stored unindexed.
 * `location` is only indexed for non-street documents (places, postcodes and
 * points of interest), saving
 * ~61 B/street (~1.1 GB net across 20M streets) while `cell` supports coarse
 * proximity filtering.
 */
export const STREET_COLLECTION_SCHEMA: SearchCollectionSchema = {
  fields: [
    { name: 'kind', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'name_alt', type: 'string[]', optional: true },
    { name: 'locality', type: 'string[]', optional: true },
    { name: 'region', type: 'string[]', optional: true },
    { name: 'postcodes', type: 'string[]', optional: true },
    { name: 'country', type: 'string' },
    { name: 'location', type: 'geopoint', optional: true },
    { name: 'cell', type: 'int32', optional: true },
    { name: 'lat', type: 'float', index: false, optional: true },
    { name: 'lng', type: 'float', index: false, optional: true },
    { name: 'importance', type: 'int32' },
    { name: 'd_name', type: 'string', index: false, optional: true },
    { name: 'd_street', type: 'string', index: false, optional: true },
    { name: 'd_locality', type: 'string', index: false, optional: true },
    { name: 'd_region', type: 'string', index: false, optional: true },
    { name: 'd_postcode', type: 'string', index: false, optional: true },
    { name: 'd_localities', type: 'string[]', index: false, optional: true },
    { name: 'd_names', type: 'string', index: false, optional: true },
    { name: 'bbox', type: 'float[]', index: false, optional: true },
    { name: 'n_addr', type: 'int32', index: false, optional: true },
    { name: 'source', type: 'string', index: false, optional: true },
    // Points of interest (#145): Overture's category is stored, the public categories filter (`categories=`, category search, #151); neither is searched as text.
    { name: 'category', type: 'string', index: false, optional: true },
    { name: 'categories', type: 'string[]', optional: true },
    { name: 'd_number', type: 'string', index: false, optional: true },
  ],
  defaultSortingField: 'importance',
  tokenSeparators: ['-', '/', '\'', '.', ','],
}

/** Engine order of the searchable fields, matching `query_by_weights`. */
const QUERY_FIELDS: readonly StreetField[] = ['name', 'name_alt', 'locality', 'postcodes', 'region']

const COLLECTION_PREFIX = 'streets_'

const ESCAPE: Record<string, string> = { '_': '_u', '.': '_d', '-': '_h' }
const UNESCAPE: Record<string, string> = { u: '_', d: '.', h: '-' }

/**
 * The collection holding `release`: the id with `_`, `.` and `-` escaped
 * (`2026-11-18.0` → `streets_2026_h11_h18_d0`), so the release can be read
 * back from the name. Folding them all to `_` lost the id: `stats()` then
 * listed releases that never matched the pointer's, and pruning dropped the
 * live release on production (#41).
 */
export function collectionName(release: string): string {
  if (!/^[\w.-]{1,100}$/.test(release))
    throw new Error(`not a release id: ${release}`)
  return `${COLLECTION_PREFIX}${release.replace(/[_.-]/g, c => ESCAPE[c]!)}`
}

/** The release a collection holds, or null for a name `collectionName` did not write. */
export function releaseOfCollection(name: string): string | null {
  if (!name.startsWith(COLLECTION_PREFIX))
    return null
  const body = name.slice(COLLECTION_PREFIX.length)
  let out = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!
    if (c !== '_') {
      out += c
      continue
    }
    const plain = UNESCAPE[body[i + 1] ?? '']
    if (!plain)
      return null
    out += plain
    i++
  }
  return out && collectionName(out) === name ? out : null
}

/**
 * A collection named before ids were escaped (`streets_2026_11_18_0`): listed
 * by `stats()` under its name after the prefix, which no pointer names, so
 * pruning drops it; `drop()` finds it by that name.
 */
function legacyCollection(release: string): string {
  return `${COLLECTION_PREFIX}${release}`
}

/** A document as stored in Typesense (also what `bench:poi` imports, so it measures the stored shape). */
export function toEngine(doc: StreetDocument): Record<string, unknown> {
  const isStreet = doc.kind === 'street'
  return {
    id: doc.id,
    kind: doc.kind,
    name: doc.name,
    ...(doc.name_alt?.length ? { name_alt: doc.name_alt } : {}),
    ...(doc.locality?.length ? { locality: doc.locality } : {}),
    ...(doc.region?.length ? { region: doc.region } : {}),
    ...(doc.postcodes?.length ? { postcodes: doc.postcodes } : {}),
    country: doc.country,
    ...(isStreet
      ? { lat: doc.location.lat, lng: doc.location.lng }
      : { location: [doc.location.lat, doc.location.lng] }),
    cell: geoCell(doc.location.lat, doc.location.lng),
    importance: doc.importance,
    ...(doc.display?.name !== undefined ? { d_name: doc.display.name } : {}),
    ...(doc.display?.number !== undefined ? { d_number: doc.display.number } : {}),
    ...(doc.display?.street !== undefined ? { d_street: doc.display.street } : {}),
    ...(doc.display?.locality !== undefined ? { d_locality: doc.display.locality } : {}),
    ...(doc.display?.region !== undefined ? { d_region: doc.display.region } : {}),
    ...(doc.display?.postcode !== undefined ? { d_postcode: doc.display.postcode } : {}),
    ...(doc.display?.localities?.length ? { d_localities: doc.display.localities } : {}),
    ...(doc.display?.names && Object.keys(doc.display.names).length ? { d_names: JSON.stringify(doc.display.names) } : {}),
    ...(doc.bbox ? { bbox: doc.bbox } : {}),
    ...(doc.addresses !== undefined ? { n_addr: doc.addresses } : {}),
    ...(doc.source ? { source: doc.source } : {}),
    ...(doc.category ? { category: doc.category } : {}),
    ...(doc.categories?.length ? { categories: doc.categories } : {}),
  }
}

/** A Typesense document back as the engine-neutral document. */
function fromEngine(raw: Record<string, any>): StreetDocument {
  const location = Array.isArray(raw.location)
    ? { lat: Number(raw.location[0]), lng: Number(raw.location[1]) }
    : { lat: Number(raw.lat), lng: Number(raw.lng) }
  const doc: StreetDocument = {
    id: String(raw.id),
    kind: raw.kind as StreetKind,
    name: raw.name,
    locality: raw.locality ?? [],
    country: raw.country,
    location,
    importance: Number(raw.importance),
  }
  if (raw.name_alt?.length) doc.name_alt = raw.name_alt
  if (raw.region?.length) doc.region = raw.region
  if (raw.postcodes?.length) doc.postcodes = raw.postcodes
  if (raw.d_name !== undefined || raw.d_number !== undefined || raw.d_street !== undefined || raw.d_locality !== undefined || raw.d_region !== undefined || raw.d_postcode !== undefined || raw.d_localities?.length || raw.d_names !== undefined) {
    const display: NonNullable<StreetDocument['display']> = {}
    if (raw.d_name !== undefined) display.name = raw.d_name
    if (raw.d_number !== undefined) display.number = raw.d_number
    if (raw.d_street !== undefined) display.street = raw.d_street
    if (raw.d_locality !== undefined) display.locality = raw.d_locality
    if (raw.d_region !== undefined) display.region = raw.d_region
    if (raw.d_postcode !== undefined) display.postcode = raw.d_postcode
    if (raw.d_localities?.length) display.localities = raw.d_localities
    if (typeof raw.d_names === 'string' && raw.d_names) {
      try {
        display.names = JSON.parse(raw.d_names) as Record<string, { street?: string, locality?: string }>
      }
      catch {}
    }
    else if (raw.d_names && typeof raw.d_names === 'object') {
      display.names = raw.d_names as Record<string, { street?: string, locality?: string }>
    }
    doc.display = display
  }
  if (raw.bbox) doc.bbox = raw.bbox
  if (raw.n_addr !== undefined) doc.addresses = Number(raw.n_addr)
  if (raw.source) doc.source = raw.source
  if (raw.category) doc.category = raw.category
  if (raw.categories?.length) doc.categories = raw.categories
  return doc
}

const listFilter = (field: string, values: readonly string[]): string => `${field}:=[${values.map(v => `\`${v}\``).join(',')}]`

export class TypesenseStreetIndex implements StreetIndex {
  readonly engine = 'typesense'
  private active: string | null
  private consecutiveFailures = 0
  private circuitOpenUntil = 0
  /** What opened the circuit: an engine that could not be reached, or one that kept timing out. */
  private circuitCause: 'unreachable' | 'timeout' = 'unreachable'
  private static readonly CIRCUIT_THRESHOLD = 5
  private static readonly CIRCUIT_OPEN_MS = 5_000

  constructor(private readonly driver: SearchEngineDriver = useSearchEngine(), options: { release?: string | null } = {}) {
    this.active = options.release ?? null
  }

  private get settings() {
    return config.mapshq.typesense
  }

  /**
   * Runs a driver call. An engine that cannot be reached becomes
   * `IndexUnavailableError` (degraded mode may answer); one that is up but
   * did not answer within `timeoutMs` becomes `IndexTimeoutError` (the
   * request is shed). Either kind, five times running, opens the circuit for
   * five seconds, which fails fast with the same kind.
   */
  private async guarded<T>(what: string, run: (signal: AbortSignal) => Promise<T>, outer?: AbortSignal): Promise<T> {
    const now = Date.now()
    if (this.circuitOpenUntil > now) {
      throw this.circuitCause === 'timeout'
        ? new IndexTimeoutError(`Typesense ${what} skipped: circuit open after timeouts`)
        : new IndexUnavailableError(`Typesense ${what} skipped: circuit open`)
    }
    const timeout = AbortSignal.timeout(this.settings.timeoutMs)
    const signal = AbortSignal.any([timeout, ...(outer ? [outer] : [])])
    try {
      const value = await run(signal)
      this.consecutiveFailures = 0
      this.circuitOpenUntil = 0
      return value
    }
    catch (error) {
      if (outer?.aborted) throw error
      const message = error instanceof Error ? error.message : String(error)
      const unreachable = /ECONNREFUSED|ConnectionRefused|fetch failed|Unable to connect|ECONNRESET|socket hang up/i.test(message)
      const timedOut = !unreachable && (timeout.aborted || signal.aborted || /timed? ?out/i.test(message))
      if (unreachable || timedOut) {
        this.consecutiveFailures++
        if (this.consecutiveFailures >= TypesenseStreetIndex.CIRCUIT_THRESHOLD) {
          this.circuitOpenUntil = Date.now() + TypesenseStreetIndex.CIRCUIT_OPEN_MS
          this.circuitCause = timedOut ? 'timeout' : 'unreachable'
        }
        throw timedOut
          ? new IndexTimeoutError(`Typesense ${what} did not answer within ${this.settings.timeoutMs} ms`)
          : new IndexUnavailableError(`Typesense ${what} failed: ${message}`)
      }
      throw error
    }
  }

  private searchParams(h: StreetHypothesis, tokens: string[], cells?: readonly number[], cutoffMs?: number): SearchEngineSearchParams {
    const s = this.settings
    const fields = QUERY_FIELDS.filter(f => !h.fields || h.fields.includes(f))
    const weights = fields.map(f => s.queryByWeights[QUERY_FIELDS.indexOf(f)])
    const prefix = h.prefix ?? true
    const filters: string[] = []
    if (h.countries?.length) filters.push(listFilter('country', h.countries))
    if (h.kinds?.length) filters.push(listFilter('kind', h.kinds))
    if (h.categories?.length) filters.push(listFilter('categories', h.categories))
    if (cells?.length) filters.push(`cell:=[${cells.join(',')}]`)
    const isWildcard = tokens.length === 0 && Boolean(h.categories?.length)
    const sort = isWildcard ? [] : [`_text_match(buckets: ${s.buckets}):desc`]
    if (h.proximity && usesIndexedLocation(h.kinds)) {
      if (isWildcard) {
        // Category search ranks by distance alone (#151): the exact point, so
        // the nearest place comes first and its distance is true.
        sort.push(`location(${h.proximity.lat}, ${h.proximity.lng}):asc`)
      }
      else {
        // Quantize proximity to 0.01° (~1.1 km, finer than geoPrecisionKm: 3) so
        // nearby callers share Typesense's bounded search cache.
        const qLat = Math.round(h.proximity.lat * 100) / 100
        const qLng = Math.round(h.proximity.lng * 100) / 100
        sort.push(`location(${qLat}, ${qLng}, precision: ${s.geoPrecisionKm}km):asc`)
      }
      if (h.radiusMeters !== undefined)
        filters.push(`location:(${h.proximity.lat}, ${h.proximity.lng}, ${h.radiusMeters / 1000} km)`)
    }
    sort.push('importance:desc')
    // Only a configured cutoff is sent, capped by the caller's remaining time:
    // Typesense 30.2 answers a search that reaches its cutoff with 408 and no
    // results, so sending the remaining time by default turned every broad
    // query ("main st", 200 ms at 15.5M documents) into a failure.
    const effectiveCutoff = s.searchCutoffMs > 0
      ? (cutoffMs !== undefined && cutoffMs > 0 ? Math.min(s.searchCutoffMs, Math.ceil(cutoffMs)) : s.searchCutoffMs)
      : 0
    return {
      q: isWildcard ? '*' : tokens.join(' '),
      query_by: fields.join(','),
      query_by_weights: weights.join(','),
      // The last token is a prefix while typing; `region` never is (ADR 0001).
      prefix: fields.map(f => (prefix && f !== 'region' ? 'true' : 'false')).join(','),
      num_typos: s.numTypos,
      min_len_1typo: s.minLen1Typo,
      min_len_2typo: 100,
      typo_tokens_threshold: s.typoTokensThreshold,
      drop_tokens_threshold: h.dropTokens ? 1 : 0,
      drop_tokens_mode: 'right_to_left',
      enable_typos_for_numerical_tokens: false,
      prioritize_token_position: true,
      text_match_type: s.textMatchType,
      max_candidates: s.maxCandidates,
      limit: h.limit ?? s.perPage,
      ...(effectiveCutoff > 0 ? { search_cutoff_ms: effectiveCutoff } : {}),
      highlight_fields: 'none',
      exclude_fields: 'cell',
      use_cache: true,
      cache_ttl: 60,
      sort_by: sort.join(','),
      ...(filters.length ? { filter_by: filters.join(' && ') } : {}),
    }
  }

  async search(hypotheses: StreetHypothesis[], options: SearchOptions = {}): Promise<StreetHit[][]> {
    const collection = this.requireActive()
    const prepared = hypotheses.map(h => ({ h, tokens: tokenize(h.text) }))
    const searchable = prepared.filter(p => p.tokens.length || p.h.categories?.length)
    if (!searchable.length) return hypotheses.map(() => [])

    // Build one multi-search request per keystroke. When a hypothesis requests
    // proximity and may return streets (which don't index `location`), send a
    // coarse-cell local sub-query alongside the global sub-query and merge.
    const searches: SearchEngineMultiSearchQuery[] = []
    const plan: Array<{ p: typeof searchable[number], indices: number[], rerankProximity: boolean }> = []
    const { cutoffMs } = options
    for (const p of searchable) {
      // A bbox narrows every sub-query to the cells it overlaps; the exact
      // edge is the caller's filter, since streets have no indexed geopoint.
      const boxCells = p.h.bbox ? cellsInBbox(p.h.bbox) : undefined
      const nearCells = p.h.proximity && !usesIndexedLocation(p.h.kinds)
        ? proximityCells(p.h.proximity.lat, p.h.proximity.lng).filter(c => !boxCells || boxCells.includes(c))
        : []
      if (nearCells.length) {
        const nearIdx = searches.length
        searches.push({ index: collection, ...this.searchParams(p.h, p.tokens, nearCells, cutoffMs) })
        const globalIdx = searches.length
        searches.push({ index: collection, ...this.searchParams(p.h, p.tokens, boxCells, cutoffMs) })
        plan.push({ p, indices: [nearIdx, globalIdx], rerankProximity: true })
      }
      else {
        const idx = searches.length
        searches.push({ index: collection, ...this.searchParams(p.h, p.tokens, boxCells, cutoffMs) })
        plan.push({ p, indices: [idx], rerankProximity: !!p.h.proximity && !usesIndexedLocation(p.h.kinds) })
      }
    }

    const { results } = await this.guarded('search', signal => this.driver.multiSearch(
      searches,
      {},
      { signal },
    ), options.signal)

    // Normalize textMatch across ALL hypotheses together so a weak match in one
    // hypothesis does not receive textScore = 1.0 and tie a strong match in another.
    let globalBest = 1
    for (const result of results) {
      if (!result || result.error) throw new Error(`Typesense search failed: ${result?.error?.message ?? 'no result'}`)
      for (const hit of result.hits as Array<Record<string, any>>) {
        const tm = Number(hit._meta?.textMatch ?? 0)
        if (tm > globalBest) globalBest = tm
      }
    }

    const byHypothesis = new Map<StreetHypothesis, StreetHit[]>()
    for (const entry of plan) {
      const merged = new Map<string, Record<string, any>>()
      for (const idx of entry.indices) {
        for (const rawHit of results[idx]!.hits as Array<Record<string, any>>) {
          const id = String(rawHit.id)
          const existing = merged.get(id)
          if (!existing || Number(rawHit._meta?.textMatch ?? 0) > Number(existing._meta?.textMatch ?? 0))
            merged.set(id, rawHit)
        }
      }
      let hits = this.toHits([...merged.values()], entry.p.h, entry.p.tokens, globalBest, options.explain === true)
      if (entry.rerankProximity && entry.p.h.proximity) {
        const limit = entry.p.h.limit ?? this.settings.perPage
        hits.sort((a, b) => compareHits(a, b, this.settings.buckets))
        if (hits.length > limit) hits = hits.slice(0, limit)
      }
      byHypothesis.set(entry.p.h, hits)
    }
    return hypotheses.map(h => byHypothesis.get(h) ?? [])
  }

  private toHits(hits: Array<Record<string, any>>, h: StreetHypothesis, tokens: string[], best: number, explain: boolean): StreetHit[] {
    const fields = h.fields ?? STREET_FIELDS
    const prefix = h.prefix ?? true
    return hits.map((hit) => {
      const _meta = hit._meta
      const document = fromEngine(hit)
      // Fast path: Typesense's `text_match_info` tells us when every token
      // matched with zero typos (typo_prefix_score === 0 for exact, or <= 1
      // when prefix is enabled and all tokens matched). Otherwise compute the
      // contract's exact typo & dropped-token counts.
      const tmi = _meta?.textMatchInfo as { tokens_matched?: number, typo_prefix_score?: number, num_tokens_dropped?: number } | undefined
      let dropped = 0
      let match: { typos: number, fields: StreetField[] } | null = null
      let typos: number | null
      if (
        !explain
        && tmi
        && Number(tmi.tokens_matched) === tokens.length
        && Number(tmi.num_tokens_dropped ?? 0) === 0
        && (Number(tmi.typo_prefix_score) === 0 || (prefix && Number(tmi.typo_prefix_score) === 1))
      ) {
        typos = 0
      }
      else {
        match = tokenMatch(document, tokens, fields, prefix)
        while (match === null && h.dropTokens && dropped < tokens.length - 1) {
          dropped++
          match = tokenMatch(document, tokens.slice(0, tokens.length - dropped), fields, false)
        }
        typos = match?.typos ?? null
      }
      const distanceMeters = _meta?.geoDistanceMeters?.location !== undefined
        ? Number(_meta.geoDistanceMeters.location)
        : (h.proximity ? haversineMeters(h.proximity, document.location) : undefined)
      return {
        document,
        textScore: Math.min(1, Number(_meta?.textMatch ?? 0) / best) * ((tokens.length - dropped) / tokens.length),
        typos: typos ?? 0,
        ...(match ? { matchedFields: match.fields } : {}),
        ...(dropped ? { droppedTokens: dropped } : {}),
        ...(distanceMeters !== undefined ? { distanceMeters } : {}),
      }
    })
  }

  async get(ids: readonly string[], options: SearchOptions = {}): Promise<StreetDocument[]> {
    const collection = this.requireActive()
    if (!ids.length) return []
    const { results } = await this.guarded('get', signal => this.driver.multiSearch([{
      index: collection,
      q: '*',
      query_by: 'name',
      exclude_fields: 'cell',
      limit: ids.length,
      filter_by: `id:=[${ids.map(id => `\`${id}\``).join(',')}]`,
    }], {}, { signal }), options.signal)
    const result = results[0]
    if (!result || result.error) throw new Error(`Typesense get failed: ${result?.error?.message ?? 'no result'}`)
    const byId = new Map<string, StreetDocument>()
    for (const hit of result.hits as Array<Record<string, any>>)
      byId.set(String(hit.id), fromEngine(hit))
    return ids.map(id => byId.get(id)).filter((d): d is StreetDocument => !!d)
  }

  async nearest(query: NearestQuery, options: SearchOptions = {}): Promise<StreetHit[]> {
    const collection = this.requireActive()
    const limit = query.limit ?? 5
    const filters: string[] = []
    if (query.kinds?.length) filters.push(listFilter('kind', query.kinds))
    if (query.countries?.length) filters.push(listFilter('country', query.countries))
    if (query.categories?.length) filters.push(listFilter('categories', query.categories))

    if (usesIndexedLocation(query.kinds)) {
      const { results } = await this.guarded('nearest', signal => this.driver.multiSearch([{
        index: collection,
        q: '*',
        query_by: 'name',
        exclude_fields: 'cell',
        limit,
        sort_by: `location(${query.point.lat}, ${query.point.lng}):asc,importance:desc`,
        filter_by: [
          ...filters,
          ...(query.maxMeters !== undefined ? [`location:(${query.point.lat}, ${query.point.lng}, ${query.maxMeters / 1000} km)`] : []),
        ].join(' && ') || undefined,
      }], {}, { signal }), options.signal)
      const result = results[0]
      if (!result || result.error) throw new Error(`Typesense nearest failed: ${result?.error?.message ?? 'no result'}`)
      return (result.hits as Array<Record<string, any>>).map(hit => ({
        document: fromEngine(hit),
        textScore: 0,
        typos: 0,
        distanceMeters: Number(hit._meta?.geoDistanceMeters?.location ?? 0),
      }))
    }

    // Streets do not index `location` (#221). Query the coarse `cell` neighborhood
    // and rank candidates by exact haversine distance.
    const candidateLimit = Math.min(250, Math.max(limit * 10, 50))
    const rankRaw = (rawHits: Array<Record<string, any>>): StreetHit[] => {
      const hits: StreetHit[] = []
      for (const hit of rawHits) {
        const document = fromEngine(hit)
        const distanceMeters = haversineMeters(query.point, document.location)
        if (query.maxMeters !== undefined && distanceMeters > query.maxMeters) continue
        hits.push({ document, textScore: 0, typos: 0, distanceMeters })
      }
      hits.sort((a, b) => (a.distanceMeters! - b.distanceMeters!) || (b.document.importance - a.document.importance) || a.document.id.localeCompare(b.document.id))
      return hits.slice(0, limit)
    }

    const bounded = query.maxMeters !== undefined && query.maxMeters <= 250_000
    const cells = bounded
      ? cellsInRadius(query.point.lat, query.point.lng, query.maxMeters!)
      : proximityCells(query.point.lat, query.point.lng)

    const { results } = await this.guarded('nearest', signal => this.driver.multiSearch([{
      index: collection,
      q: '*',
      query_by: 'name',
      exclude_fields: 'cell',
      limit: candidateLimit,
      sort_by: 'importance:desc',
      filter_by: [...filters, `cell:=[${cells.join(',')}]`].join(' && '),
    }], {}, { signal }), options.signal)
    const result = results[0]
    if (!result || result.error) throw new Error(`Typesense nearest failed: ${result?.error?.message ?? 'no result'}`)
    const local = rankRaw(result.hits as Array<Record<string, any>>)
    if (bounded || local.length >= limit) return local

    // Sparse area with no maxMeters (or > 250 km): fall back to wider scan.
    const { results: fallbackResults } = await this.guarded('nearest', signal => this.driver.multiSearch([{
      index: collection,
      q: '*',
      query_by: 'name',
      exclude_fields: 'cell',
      limit: 250,
      sort_by: 'importance:desc',
      ...(filters.length ? { filter_by: filters.join(' && ') } : {}),
    }], {}, { signal }), options.signal)
    const fallback = fallbackResults[0]
    if (!fallback || fallback.error) throw new Error(`Typesense nearest failed: ${fallback?.error?.message ?? 'no result'}`)
    return rankRaw(fallback.hits as Array<Record<string, any>>)
  }

  async health(): Promise<IndexHealth> {
    const h = await this.driver.health({ timeoutMs: this.settings.timeoutMs }).catch(error => ({ ok: false, loading: false, detail: String(error) }))
    return {
      ok: h.ok,
      ready: h.ok && this.active !== null,
      ...(h.loading ? { loading: true } : {}),
      detail: h.ok ? (this.active ? `release ${this.active}` : 'no active release') : (h.detail ?? 'unreachable'),
    }
  }

  async stats(): Promise<IndexStats> {
    const indexes = (await this.guarded('stats', () => this.driver.metrics())).indexes ?? []
    const releases = indexes.filter(i => i.name.startsWith(COLLECTION_PREFIX))
      .map(i => releaseOfCollection(i.name) ?? i.name.slice(COLLECTION_PREFIX.length)).sort()
    const active = this.active ? indexes.find(i => i.name === collectionName(this.active!)) : undefined
    return { activeRelease: this.active, releases, documents: active?.documents ?? 0 }
  }

  private async exists(name: string): Promise<boolean> {
    try {
      await this.driver.getIndex(name)
      return true
    }
    catch {
      return false
    }
  }

  async createRelease(release: string): Promise<void> {
    const name = collectionName(release)
    if (await this.guarded('createRelease', () => this.exists(name)))
      throw new Error(`Release ${release} already exists`)
    await this.guarded('createRelease', async () => { await this.driver.createIndex(name, { schema: STREET_COLLECTION_SCHEMA }) })
  }

  async import(release: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>): Promise<ImportResult> {
    if (release === this.active) throw new Error(`Release ${release} is active; import into a new release`)
    const name = collectionName(release)
    const source = (async function* () { for await (const d of documents) yield toEngine(d) })()
    const result = await this.driver.importDocuments(name, source, { action: 'create' })
    return { imported: result.imported, failed: result.failed, errors: result.failureSample.map(f => String((f as { error?: unknown }).error ?? f)) }
  }

  async activate(release: string): Promise<void> {
    if (!(await this.guarded('activate', () => this.exists(collectionName(release)))))
      throw new Error(`Release ${release} does not exist`)
    this.active = release
  }

  async drop(release: string): Promise<void> {
    if (release === this.active) throw new Error(`Release ${release} is active and cannot be dropped`)
    await this.guarded('drop', async () => {
      const name = collectionName(release)
      const legacy = legacyCollection(release)
      await this.driver.deleteIndex(!(await this.exists(name)) && await this.exists(legacy) ? legacy : name)
    })
  }

  /** Reads `release`'s collection; whether it exists is checked by whoever pins it (the release swap checks first). */
  pin(release: string): TypesenseStreetIndex {
    return new TypesenseStreetIndex(this.driver, { release })
  }

  private requireActive(): string {
    if (!this.active) throw new IndexUnavailableError()
    return collectionName(this.active)
  }
}
