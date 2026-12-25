/**
 * Tier 1 on zig-search (SearchHQ): `StreetIndex` over zig-search's native v1
 * HTTP API (`/v1/collections`, `/v1/aliases`, `/v1/collections/{c}/documents`,
 * `/v1/collections/{c}/search`).
 *
 * - Releases are isolated on-disk memory-mapped collections (`streets_<rel>`),
 *   so a new release builds cleanly beside the live one without doubling RAM.
 * - `activate(release)` performs a single atomic alias swap (`PUT /v1/aliases/streets`).
 * - `pin(release)` returns a view bound directly to `streets_<release>` so
 *   concurrent release swaps never tear a request across two releases (#41).
 * - Candidate recall comes from zig-search's FST + SIMD postings + roaring
 *   bitmap filters + geo column, and final contract scoring uses MapsHQ's
 *   shared `scoreFieldTokens` + `compareHits` so ranking, typos, fuzzy-prefix
 *   and `matchedFields` match `street-index.contract.ts` verbatim.
 */

import type { ImportResult, IndexHealth, IndexStats, NearestQuery, SearchOptions, StreetDocument, StreetHit, StreetHypothesis, StreetIndex } from './StreetIndex'
import { buildDocFieldTokens, fieldsFromMask, fieldsMaskOf, SCORE_OUT, scoreFieldTokens, tokenize, typoBudget } from './MemoryStreetIndex'
import { compareHits, DEFAULT_FIELD_WEIGHTS, haversineMeters, IndexTimeoutError, IndexUnavailableError, isInTown, STREET_FIELDS } from './StreetIndex'

export interface ZigSearchStreetIndexConfig {
  url: string
  apiKey: string
  alias?: string
  collectionPrefix?: string
  timeoutMs?: number
}

const DEFAULT_ALIAS = 'streets'
const DEFAULT_PREFIX = 'streets_'
const ESCAPE: Record<string, string> = { '_': '_u', '.': '_d', '-': '_h' }

export function zigCollectionName(release: string, prefix = DEFAULT_PREFIX): string {
  return `${prefix}${release.replace(/[._-]/g, ch => ESCAPE[ch] ?? ch)}`
}

export function zigReleaseName(collection: string, prefix = DEFAULT_PREFIX): string | null {
  if (!collection.startsWith(prefix))
    return null
  const body = collection.slice(prefix.length)
  return body.replace(/_([udh])/g, (_, k: string) => ({ u: '_', d: '.', h: '-' })[k] ?? `_${k}`)
}

function encodeDocument(doc: StreetDocument): Record<string, unknown> {
  return {
    id: doc.id,
    kind: doc.kind,
    name: doc.name,
    name_alt: (doc.name_alt ?? []).join(' '),
    locality: (doc.locality ?? []).join(' '),
    region: (doc.region ?? []).join(' '),
    postcodes: (doc.postcodes ?? []).join(' '),
    country: doc.country,
    importance: doc.importance,
    location: [doc.location.lat, doc.location.lng],
    _raw: JSON.stringify(doc),
  }
}

function decodeDocument(raw: Record<string, unknown>): StreetDocument {
  if (typeof raw._raw === 'string') {
    try {
      return JSON.parse(raw._raw) as StreetDocument
    }
    catch {}
  }
  const loc = Array.isArray(raw.location) ? raw.location : [0, 0]
  return {
    id: String(raw.id),
    kind: (raw.kind as StreetDocument['kind']) ?? 'street',
    name: String(raw.name ?? ''),
    locality: typeof raw.locality === 'string' && raw.locality ? raw.locality.split(' ') : [],
    country: String(raw.country ?? ''),
    location: { lat: Number(loc[0] ?? 0), lng: Number(loc[1] ?? 0) },
    importance: Number(raw.importance ?? 0),
  }
}

function quoteFilterValue(v: string): string {
  return /^[a-z0-9_.-]+$/i.test(v) ? v : `"${v.replace(/"/g, '\\"')}"`
}

function buildFilter(parts: string[]): string | undefined {
  return parts.length ? parts.join(' AND ') : undefined
}

function inBbox(doc: StreetDocument, bbox: readonly [number, number, number, number]): boolean {
  const [west, south, east, north] = bbox
  const { lat, lng } = doc.location
  if (lat < south || lat > north)
    return false
  return west <= east ? (lng >= west && lng <= east) : (lng >= west || lng <= east)
}

export class ZigSearchStreetIndex implements StreetIndex {
  readonly engine = 'zig-search'
  readonly streetsByDistance = true
  private readonly baseUrl: string
  private readonly apiKey: string
  private readonly alias: string
  private readonly prefix: string
  private readonly defaultTimeoutMs: number
  private readonly pinnedRelease: string | null

  constructor(options: ZigSearchStreetIndexConfig, pinnedRelease: string | null = null) {
    this.baseUrl = options.url.replace(/\/+$/, '')
    this.apiKey = options.apiKey
    this.alias = options.alias ?? DEFAULT_ALIAS
    this.prefix = options.collectionPrefix ?? DEFAULT_PREFIX
    this.defaultTimeoutMs = options.timeoutMs ?? 5000
    this.pinnedRelease = pinnedRelease
  }

  pin(release: string): StreetIndex {
    return new ZigSearchStreetIndex({
      url: this.baseUrl,
      apiKey: this.apiKey,
      alias: this.alias,
      collectionPrefix: this.prefix,
      timeoutMs: this.defaultTimeoutMs,
    }, release)
  }

  private async request(
    path: string,
    init: { method?: string, body?: string, contentType?: string, signal?: AbortSignal, timeoutMs?: number } = {},
  ): Promise<{ status: number, text: string, json: any }> {
    const controller = new AbortController()
    const timeoutMs = init.timeoutMs ?? this.defaultTimeoutMs
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
    const onOuterAbort = () => controller.abort(init.signal?.reason)
    if (init.signal) {
      if (init.signal.aborted)
        controller.abort(init.signal.reason)
      else
        init.signal.addEventListener('abort', onOuterAbort, { once: true })
    }

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
      }
      if (init.body !== undefined)
        headers['Content-Type'] = init.contentType ?? 'application/json'

      const res = await fetch(`${this.baseUrl}${path}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.body,
        signal: controller.signal,
      })
      const text = await res.text()
      let json: any = null
      try {
        json = text ? JSON.parse(text) : null
      }
      catch {
        json = null
      }
      return { status: res.status, text, json }
    }
    catch (err: any) {
      if (err?.name === 'AbortError' || String(err?.message).includes('timeout'))
        throw new IndexTimeoutError()
      throw new IndexUnavailableError(`zig-search request failed: ${String(err?.message || err)}`)
    }
    finally {
      clearTimeout(timer)
      if (init.signal)
        init.signal.removeEventListener('abort', onOuterAbort)
    }
  }

  private async resolveActiveCollection(options?: SearchOptions): Promise<string> {
    if (this.pinnedRelease)
      return zigCollectionName(this.pinnedRelease, this.prefix)

    const res = await this.request('/v1/aliases', { signal: options?.signal, timeoutMs: options?.cutoffMs })
    if (res.status !== 200)
      throw new IndexUnavailableError('Could not read zig-search aliases')
    const aliases: Array<{ alias: string, collection: string }> = Array.isArray(res.json?.aliases) ? res.json.aliases : []
    const found = aliases.find(a => a.alias === this.alias)
    if (!found?.collection)
      throw new IndexUnavailableError()
    return found.collection
  }

  async health(): Promise<IndexHealth> {
    try {
      const h = await this.request('/health', { timeoutMs: 1500 })
      if (h.status !== 200 || !h.json?.ok)
        return { ok: false, ready: false, detail: `HTTP ${h.status}` }
      try {
        await this.resolveActiveCollection()
        return { ok: true, ready: true }
      }
      catch {
        return { ok: true, ready: false, detail: 'No active release' }
      }
    }
    catch (err: any) {
      return { ok: false, ready: false, detail: String(err?.message || err) }
    }
  }

  async stats(): Promise<IndexStats> {
    const [aliasRes, colsRes] = await Promise.all([
      this.request('/v1/aliases'),
      this.request('/v1/collections'),
    ])
    const aliases: Array<{ alias: string, collection: string }> = aliasRes.status === 200 && Array.isArray(aliasRes.json?.aliases) ? aliasRes.json.aliases : []
    const activeCol = aliases.find(a => a.alias === this.alias)?.collection ?? null
    const collections: Array<{ name: string, documents: number }> = colsRes.status === 200 && Array.isArray(colsRes.json?.collections) ? colsRes.json.collections : []

    const releases: string[] = []
    let documents = 0
    for (const col of collections) {
      const rel = zigReleaseName(col.name, this.prefix)
      if (rel !== null)
        releases.push(rel)
      if (col.name === activeCol)
        documents = Number(col.documents ?? 0)
    }

    return {
      activeRelease: activeCol ? zigReleaseName(activeCol, this.prefix) : null,
      releases: releases.sort(),
      documents,
    }
  }

  async createRelease(release: string): Promise<void> {
    const col = zigCollectionName(release, this.prefix)
    const res = await this.request(`/v1/collections/${encodeURIComponent(col)}`, {
      method: 'PUT',
      body: JSON.stringify({
        id: 'id',
        fields: ['name', 'name_alt', 'locality', 'postcodes', 'region'],
        columns: [
          { name: 'kind', type: 'keyword' },
          { name: 'country', type: 'keyword' },
          { name: 'importance', type: 'int' },
          { name: 'location', type: 'geo' },
        ],
        text: { split: 'punctuation', separators: '-/\'.,', symbols: '' },
      }),
    })
    if (res.status !== 201)
      throw new Error(`createRelease(${release}) failed (${res.status}): ${res.text}`)
  }

  async import(release: string, documents: AsyncIterable<StreetDocument> | Iterable<StreetDocument>): Promise<ImportResult> {
    const current = await this.stats()
    if (current.activeRelease === release)
      throw new Error(`Cannot import into active release "${release}".`)

    const col = zigCollectionName(release, this.prefix)
    const batch: string[] = []
    let imported = 0
    let failed = 0
    const errors: string[] = []

    const flush = async () => {
      if (!batch.length)
        return
      const payload = `${batch.join('\n')}\n`
      batch.length = 0
      const res = await this.request(`/v1/collections/${encodeURIComponent(col)}/documents`, {
        method: 'POST',
        contentType: 'application/x-ndjson',
        body: payload,
        timeoutMs: 60_000,
      })
      if (res.status !== 200)
        throw new Error(`import(${release}) failed (${res.status}): ${res.text}`)
      imported += Number(res.json?.put ?? 0)
      failed += Number(res.json?.failed ?? 0)
      if (Array.isArray(res.json?.errors)) {
        for (const e of res.json.errors)
          errors.push(String(e?.message ?? JSON.stringify(e)))
      }
    }

    for await (const doc of documents) {
      batch.push(JSON.stringify(encodeDocument(doc)))
      if (batch.length >= 2000)
        await flush()
    }
    await flush()

    return { imported, failed, errors }
  }

  async activate(release: string): Promise<void> {
    const col = zigCollectionName(release, this.prefix)
    const res = await this.request(`/v1/aliases/${encodeURIComponent(this.alias)}`, {
      method: 'PUT',
      body: JSON.stringify({ collection: col }),
    })
    if (res.status !== 200)
      throw new Error(`activate(${release}) failed (${res.status}): ${res.text}`)
  }

  async drop(release: string): Promise<void> {
    const current = await this.stats()
    if (current.activeRelease === release)
      throw new Error(`Cannot drop active release "${release}".`)
    const col = zigCollectionName(release, this.prefix)
    const res = await this.request(`/v1/collections/${encodeURIComponent(col)}`, { method: 'DELETE' })
    if (res.status !== 200)
      throw new Error(`drop(${release}) failed (${res.status}): ${res.text}`)
  }

  async get(ids: readonly string[], options?: SearchOptions): Promise<StreetDocument[]> {
    if (!ids.length)
      return []
    const col = await this.resolveActiveCollection(options)
    const results = await Promise.all(ids.map(async (id) => {
      const res = await this.request(`/v1/collections/${encodeURIComponent(col)}/documents/${encodeURIComponent(id)}`, {
        signal: options?.signal,
        timeoutMs: options?.cutoffMs,
      })
      if (res.status !== 200 || !res.json)
        return null
      return decodeDocument(res.json)
    }))
    return results.filter((d): d is StreetDocument => d !== null)
  }

  async nearest(query: NearestQuery, options?: SearchOptions): Promise<StreetHit[]> {
    const col = await this.resolveActiveCollection(options)
    const limit = query.limit ?? 5
    const filterParts: string[] = []
    if (query.kinds?.length)
      filterParts.push(`kind IN [${query.kinds.map(quoteFilterValue).join(', ')}]`)
    if (query.countries?.length)
      filterParts.push(`country IN [${query.countries.map(quoteFilterValue).join(', ')}]`)
    if (query.maxMeters !== undefined)
      filterParts.push(`geo_radius(location, ${query.point.lat}, ${query.point.lng}, ${query.maxMeters})`)

    const res = await this.request(`/v1/collections/${encodeURIComponent(col)}/search`, {
      method: 'POST',
      body: JSON.stringify({
        q: '',
        filter: buildFilter(filterParts),
        sort: `location@${query.point.lat}:${query.point.lng}`,
        limit: Math.max(limit * 2, 20),
      }),
      signal: options?.signal,
      timeoutMs: options?.cutoffMs,
    })
    if (res.status !== 200)
      throw new IndexUnavailableError(`nearest failed (${res.status}): ${res.text}`)

    const hits: StreetHit[] = []
    for (const rawHit of (res.json?.hits ?? []) as Array<{ document: Record<string, unknown> }>) {
      const doc = decodeDocument(rawHit.document)
      if (query.categories?.length && !doc.categories?.some(c => query.categories!.includes(c)))
        continue
      const distanceMeters = haversineMeters(query.point, doc.location)
      if (query.maxMeters !== undefined && distanceMeters > query.maxMeters)
        continue
      hits.push({ document: doc, textScore: 1, distanceMeters, typos: 0 })
    }
    hits.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0))
    return hits.slice(0, limit)
  }

  private async runHypothesis(col: string, h: StreetHypothesis, options?: SearchOptions): Promise<StreetHit[]> {
    const tokens = tokenize(h.text)
    if (!tokens.length)
      return []

    const fields = h.fields?.length ? h.fields : [...STREET_FIELDS]
    const fieldMask = fieldsMaskOf(fields)
    const budgets = tokens.map(token => h.typos === false ? 0 : typoBudget(token, h.shortTypos))
    const wantPrefix = h.prefix !== false
    const limit = h.limit ?? 30
    // The engine cannot filter by the first locality, so a town is picked from as many candidates as it gives.
    const candidateLimit = h.town !== undefined ? 250 : Math.min(250, Math.max(limit * 4, 60))

    const filterParts: string[] = []
    if (h.countries?.length)
      filterParts.push(`country IN [${h.countries.map(quoteFilterValue).join(', ')}]`)
    if (h.kinds?.length)
      filterParts.push(`kind IN [${h.kinds.map(quoteFilterValue).join(', ')}]`)
    if (h.proximity && h.radiusMeters !== undefined)
      filterParts.push(`geo_radius(location, ${h.proximity.lat}, ${h.proximity.lng}, ${h.radiusMeters})`)
    if (h.bbox && h.bbox[0] <= h.bbox[2])
      filterParts.push(`geo_box(location, ${h.bbox[1]}, ${h.bbox[0]}, ${h.bbox[3]}, ${h.bbox[2]})`)
    const filter = buildFilter(filterParts)

    const maxScore = tokens.length * Math.max(...fields.map(f => DEFAULT_FIELD_WEIGHTS[f]))
    const queryEngine = async (kept: number, prefix: boolean): Promise<StreetHit[]> => {
      const subTokens = tokens.slice(0, kept)
      const q = subTokens.join(' ')
      const body: Record<string, unknown> = {
        q,
        fields,
        limit: candidateLimit,
        typos: Math.max(...budgets.slice(0, kept), 0),
        prefix,
      }
      if (filter)
        body.filter = filter
      if (h.proximity)
        body.sort = `relevance,location@${h.proximity.lat}:${h.proximity.lng},-importance`
      else
        body.sort = 'relevance,-importance'
      if (options?.cutoffMs)
        body.timeout_ms = options.cutoffMs

      const res = await this.request(`/v1/collections/${encodeURIComponent(col)}/search`, {
        method: 'POST',
        body: JSON.stringify(body),
        signal: options?.signal,
        timeoutMs: options?.cutoffMs,
      })
      if (res.status === 404)
        throw new IndexUnavailableError(`Collection "${col}" not found`)
      if (res.status !== 200)
        throw new IndexUnavailableError(`search failed (${res.status}): ${res.text}`)

      const droppedTokens = tokens.length - kept
      const scored: StreetHit[] = []
      const seen = new Set<string>()
      for (const rawHit of (res.json?.hits ?? []) as Array<{ document: Record<string, unknown> }>) {
        const doc = decodeDocument(rawHit.document)
        if (seen.has(doc.id))
          continue
        seen.add(doc.id)
        if (h.categories?.length && !doc.categories?.some(c => h.categories!.includes(c)))
          continue
        if (h.bbox && !inBbox(doc, h.bbox))
          continue
        if (h.town !== undefined && !isInTown(doc, h.town))
          continue
        const distanceMeters = h.proximity ? haversineMeters(h.proximity, doc.location) : undefined
        if (distanceMeters !== undefined && h.radiusMeters !== undefined && distanceMeters > h.radiusMeters)
          continue

        const fieldTokens = buildDocFieldTokens(doc, fields)
        if (!scoreFieldTokens(fieldTokens, tokens, budgets, kept, fieldMask, prefix))
          continue

        const hit: StreetHit = {
          document: doc,
          textScore: Math.min(1, SCORE_OUT.score / Math.max(1, maxScore)),
          distanceMeters,
          typos: SCORE_OUT.typos,
          ...(droppedTokens > 0 ? { droppedTokens } : {}),
          ...(options?.explain ? { matchedFields: fieldsFromMask(SCORE_OUT.mask) } : {}),
        }
        scored.push(hit)
      }

      scored.sort((a, b) => compareHits(a, b))
      return scored.slice(0, limit)
    }

    // First try all tokens.
    let hits = await queryEngine(tokens.length, wantPrefix)
    if (hits.length > 0 || !h.dropTokens || tokens.length <= 1)
      return hits

    // When dropTokens is requested, drop trailing tokens right-to-left (complete words only).
    for (let kept = tokens.length - 1; kept >= 1; kept--) {
      hits = await queryEngine(kept, false)
      if (hits.length > 0)
        return hits
    }
    return []
  }

  async search(hypotheses: StreetHypothesis[], options?: SearchOptions): Promise<StreetHit[][]> {
    const col = await this.resolveActiveCollection(options)
    return await Promise.all(hypotheses.map(h => this.runHypothesis(col, h, options)))
  }
}
