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

import type { SearchCollectionSchema, SearchEngineDriver } from '@stacksjs/types'
import type { ImportResult, IndexHealth, IndexStats, NearestQuery, SearchOptions, StreetDocument, StreetField, StreetHit, StreetHypothesis, StreetIndex, StreetKind } from './StreetIndex'
import { config } from '@stacksjs/config'
import { useSearchEngine } from '@stacksjs/search-engine'
import { tokenize, tokenTypos } from './MemoryStreetIndex'
import { IndexUnavailableError, STREET_FIELDS } from './StreetIndex'

/** The collection schema (#45): searchable text pre-folded by the shared normalizer; display fields stored, not indexed. */
export const STREET_COLLECTION_SCHEMA: SearchCollectionSchema = {
  fields: [
    { name: 'kind', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'name_alt', type: 'string[]', optional: true },
    { name: 'locality', type: 'string[]' },
    { name: 'region', type: 'string[]', optional: true },
    { name: 'postcodes', type: 'string[]', optional: true },
    { name: 'country', type: 'string' },
    { name: 'location', type: 'geopoint' },
    { name: 'importance', type: 'int32' },
    { name: 'd_street', type: 'string', index: false, optional: true },
    { name: 'd_locality', type: 'string', index: false, optional: true },
    { name: 'd_region', type: 'string', index: false, optional: true },
    { name: 'd_postcode', type: 'string', index: false, optional: true },
    { name: 'bbox', type: 'float[]', index: false, optional: true },
    { name: 'n_addr', type: 'int32', index: false, optional: true },
    { name: 'source', type: 'string', index: false, optional: true },
  ],
  defaultSortingField: 'importance',
  tokenSeparators: ['-', '/', '\'', '.', ','],
}

/** Engine order of the searchable fields, matching `query_by_weights`. */
const QUERY_FIELDS: readonly StreetField[] = ['name', 'name_alt', 'locality', 'postcodes', 'region']

const COLLECTION_PREFIX = 'streets_'

export function collectionName(release: string): string {
  if (!/^[\w.-]{1,100}$/.test(release))
    throw new Error(`not a release id: ${release}`)
  return `${COLLECTION_PREFIX}${release.replace(/[.-]/g, '_')}`
}

/** A document as stored in Typesense. */
function toEngine(doc: StreetDocument): Record<string, unknown> {
  return {
    id: doc.id,
    kind: doc.kind,
    name: doc.name,
    ...(doc.name_alt?.length ? { name_alt: doc.name_alt } : {}),
    locality: doc.locality,
    ...(doc.region?.length ? { region: doc.region } : {}),
    ...(doc.postcodes?.length ? { postcodes: doc.postcodes } : {}),
    country: doc.country,
    location: [doc.location.lat, doc.location.lng],
    importance: doc.importance,
    ...(doc.display?.street !== undefined ? { d_street: doc.display.street } : {}),
    ...(doc.display?.locality !== undefined ? { d_locality: doc.display.locality } : {}),
    ...(doc.display?.region !== undefined ? { d_region: doc.display.region } : {}),
    ...(doc.display?.postcode !== undefined ? { d_postcode: doc.display.postcode } : {}),
    ...(doc.bbox ? { bbox: doc.bbox } : {}),
    ...(doc.addresses !== undefined ? { n_addr: doc.addresses } : {}),
    ...(doc.source ? { source: doc.source } : {}),
  }
}

/** A Typesense document back as the engine-neutral document. */
function fromEngine(raw: Record<string, any>): StreetDocument {
  const display = { street: raw.d_street, locality: raw.d_locality, region: raw.d_region, postcode: raw.d_postcode }
  return {
    id: String(raw.id),
    kind: raw.kind as StreetKind,
    name: raw.name,
    ...(raw.name_alt?.length ? { name_alt: raw.name_alt } : {}),
    locality: raw.locality ?? [],
    ...(raw.region?.length ? { region: raw.region } : {}),
    ...(raw.postcodes?.length ? { postcodes: raw.postcodes } : {}),
    country: raw.country,
    location: { lat: raw.location[0], lng: raw.location[1] },
    importance: Number(raw.importance),
    ...(Object.values(display).some(v => v !== undefined) ? { display: Object.fromEntries(Object.entries(display).filter(([, v]) => v !== undefined)) } : {}),
    ...(raw.bbox ? { bbox: raw.bbox } : {}),
    ...(raw.n_addr !== undefined ? { addresses: Number(raw.n_addr) } : {}),
    ...(raw.source ? { source: raw.source } : {}),
  }
}

const listFilter = (field: string, values: readonly string[]): string => `${field}:=[${values.map(v => `\`${v}\``).join(',')}]`

export class TypesenseStreetIndex implements StreetIndex {
  readonly engine = 'typesense'
  private active: string | null

  constructor(private readonly driver: SearchEngineDriver = useSearchEngine(), options: { release?: string | null } = {}) {
    this.active = options.release ?? null
  }

  private get settings() {
    return config.mapshq.typesense
  }

  /** Runs a driver call, turning a connection failure or timeout into `IndexUnavailableError`. */
  private async guarded<T>(what: string, run: (signal: AbortSignal) => Promise<T>, outer?: AbortSignal): Promise<T> {
    const signal = AbortSignal.any([AbortSignal.timeout(this.settings.timeoutMs), ...(outer ? [outer] : [])])
    try {
      return await run(signal)
    }
    catch (error) {
      if (outer?.aborted) throw error
      const message = error instanceof Error ? error.message : String(error)
      if (signal.aborted || /ECONNREFUSED|ConnectionRefused|fetch failed|Unable to connect|timed? ?out/i.test(message))
        throw new IndexUnavailableError(`Typesense ${what} failed: ${message}`)
      throw error
    }
  }

  private searchParams(h: StreetHypothesis, tokens: string[]): Record<string, unknown> {
    const s = this.settings
    const fields = QUERY_FIELDS.filter(f => !h.fields || h.fields.includes(f))
    const weights = fields.map(f => s.queryByWeights[QUERY_FIELDS.indexOf(f)])
    const prefix = h.prefix ?? true
    const filters: string[] = []
    if (h.countries?.length) filters.push(listFilter('country', h.countries))
    if (h.kinds?.length) filters.push(listFilter('kind', h.kinds))
    const sort = [`_text_match(buckets: ${s.buckets}):desc`]
    if (h.proximity) {
      // Quantize proximity to 0.01° (~1.1 km, finer than geoPrecisionKm: 3) so
      // nearby callers share Typesense's bounded search cache.
      const qLat = Math.round(h.proximity.lat * 100) / 100
      const qLng = Math.round(h.proximity.lng * 100) / 100
      sort.push(`location(${qLat}, ${qLng}, precision: ${s.geoPrecisionKm}km):asc`)
    }
    sort.push('importance:desc')
    return {
      q: tokens.join(' '),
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
      ...(s.searchCutoffMs > 0 ? { search_cutoff_ms: s.searchCutoffMs } : {}),
      highlight_fields: 'none',
      use_cache: true,
      cache_ttl: 60,
      sort_by: sort.join(','),
      ...(filters.length ? { filter_by: filters.join(' && ') } : {}),
    }
  }

  async search(hypotheses: StreetHypothesis[], options: SearchOptions = {}): Promise<StreetHit[][]> {
    const collection = this.requireActive()
    const prepared = hypotheses.map(h => ({ h, tokens: tokenize(h.text) }))
    const searchable = prepared.filter(p => p.tokens.length)
    if (!searchable.length) return hypotheses.map(() => [])
    const { results } = await this.guarded('search', signal => this.driver.multiSearch(
      searchable.map(p => ({ index: collection, ...this.searchParams(p.h, p.tokens) })),
      {},
      { signal },
    ), options.signal)
    const byHypothesis = new Map<StreetHypothesis, StreetHit[]>()
    searchable.forEach((p, i) => {
      const result = results[i]
      if (!result || result.error) throw new Error(`Typesense search failed: ${result?.error?.message ?? 'no result'}`)
      byHypothesis.set(p.h, this.toHits(result.hits as Array<Record<string, any>>, p.h, p.tokens))
    })
    return hypotheses.map(h => byHypothesis.get(h) ?? [])
  }

  private toHits(hits: Array<Record<string, any>>, h: StreetHypothesis, tokens: string[]): StreetHit[] {
    const best = Math.max(1, ...hits.map(hit => Number(hit._meta?.textMatch ?? 0)))
    const fields = h.fields ?? [...STREET_FIELDS]
    return hits.map((hit) => {
      const { _meta, ...raw } = hit
      const document = fromEngine(raw)
      // Typesense dropped trailing words when no document matched them all; find how many, as the memory engine reports it.
      let dropped = 0
      let typos = tokenTypos(document, tokens, fields, h.prefix ?? true)
      while (typos === null && h.dropTokens && dropped < tokens.length - 1) {
        dropped++
        typos = tokenTypos(document, tokens.slice(0, tokens.length - dropped), fields, false)
      }
      return {
        document,
        textScore: Math.min(1, Number(_meta?.textMatch ?? 0) / best) * ((tokens.length - dropped) / tokens.length),
        typos: typos ?? 0,
        ...(dropped ? { droppedTokens: dropped } : {}),
        ...(_meta?.geoDistanceMeters?.location !== undefined ? { distanceMeters: Number(_meta.geoDistanceMeters.location) } : {}),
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
      limit: ids.length,
      filter_by: `id:=[${ids.map(id => `\`${id}\``).join(',')}]`,
    }], {}, { signal }), options.signal)
    const result = results[0]
    if (!result || result.error) throw new Error(`Typesense get failed: ${result?.error?.message ?? 'no result'}`)
    const byId = new Map((result.hits as Array<Record<string, any>>).map(({ _meta, ...raw }) => [String(raw.id), fromEngine(raw)]))
    return ids.map(id => byId.get(id)).filter((d): d is StreetDocument => !!d)
  }

  async nearest(query: NearestQuery, options: SearchOptions = {}): Promise<StreetHit[]> {
    const collection = this.requireActive()
    const filters: string[] = []
    if (query.kinds?.length) filters.push(listFilter('kind', query.kinds))
    if (query.countries?.length) filters.push(listFilter('country', query.countries))
    const { results } = await this.guarded('nearest', signal => this.driver.multiSearch([{
      index: collection,
      q: '*',
      query_by: 'name',
      limit: query.limit ?? 5,
      sort_by: `location(${query.point.lat}, ${query.point.lng}):asc,importance:desc`,
      filter_by: [
        ...filters,
        ...(query.maxMeters !== undefined ? [`location:(${query.point.lat}, ${query.point.lng}, ${query.maxMeters / 1000} km)`] : []),
      ].join(' && ') || undefined,
    }], {}, { signal }), options.signal)
    const result = results[0]
    if (!result || result.error) throw new Error(`Typesense nearest failed: ${result?.error?.message ?? 'no result'}`)
    return (result.hits as Array<Record<string, any>>).map(({ _meta, ...raw }) => ({
      document: fromEngine(raw),
      textScore: 0,
      typos: 0,
      distanceMeters: Number(_meta?.geoDistanceMeters?.location ?? 0),
    }))
  }

  async health(): Promise<IndexHealth> {
    const h = await this.driver.health({ timeoutMs: this.settings.timeoutMs }).catch(error => ({ ok: false, detail: String(error) }))
    return { ok: h.ok, ready: h.ok && this.active !== null, detail: h.ok ? (this.active ? `release ${this.active}` : 'no active release') : (h.detail ?? 'unreachable') }
  }

  async stats(): Promise<IndexStats> {
    const indexes = (await this.guarded('stats', () => this.driver.metrics())).indexes ?? []
    const releases = indexes.filter(i => i.name.startsWith(COLLECTION_PREFIX)).map(i => i.name.slice(COLLECTION_PREFIX.length)).sort()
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
    await this.guarded('drop', async () => { await this.driver.deleteIndex(collectionName(release)) })
  }

  private requireActive(): string {
    if (!this.active) throw new IndexUnavailableError()
    return collectionName(this.active)
  }
}
