/**
 * Official zero-dependency TypeScript client for the MapsHQ API (#186).
 *
 * Works in browsers, Bun, Node.js 18+, Cloudflare Workers, and Deno.
 */

import type {
  BatchJobResponse,
  BoundariesResponse,
  BulkGeocodeItem,
  BulkGeocodeResponse,
  BulkVerifyResponse,
  CategoriesResponse,
  ClientOptions,
  ClientTokenResponse,
  DirectionsResponse,
  ElevationResponse,
  IpResponse,
  IsochroneResponse,
  MatchResponse,
  MatrixResponse,
  OptimizeResponse,
  PostcodeResponse,
  ProblemDetails,
  RequestOptions,
  ResponseFormat,
  RetrieveResponse,
  ReverseParams,
  SearchParams,
  SearchResponse,
  SuggestParams,
  SuggestResponse,
  TimezoneResponse,
  UsageResponse,
  VerifyParams,
  VerifyResponse,
} from './types'
import { MapsHQError } from './errors'

export { MapsHQError } from './errors'
export type * from './types'

const DEFAULT_BASE_URL = 'https://api.mapshq.org'

function generateSessionToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID()
  return `mhq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function formatList(val: string[] | string | undefined): string | undefined {
  if (val === undefined) return undefined
  return Array.isArray(val) ? val.join(',') : val
}

function formatProximity(val: { lat: number, lng: number } | string | undefined): string | undefined {
  if (val === undefined) return undefined
  return typeof val === 'string' ? val : `${val.lat},${val.lng}`
}

function formatBbox(val: [number, number, number, number] | string | undefined): string | undefined {
  if (val === undefined) return undefined
  return typeof val === 'string' ? val : val.join(',')
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '')
      qs.set(k, String(v))
  }
  const str = qs.toString()
  return str ? `?${str}` : ''
}

function parseRetryDelayMs(res: Response, attempt: number): number {
  const retryAfter = res.headers.get('retry-after')
  if (retryAfter) {
    const secs = Number(retryAfter)
    if (Number.isFinite(secs) && secs >= 0) return Math.min(30_000, secs * 1000)
  }
  const reset = res.headers.get('x-ratelimit-reset')
  if (reset) {
    const epoch = Number(reset)
    if (Number.isFinite(epoch)) {
      const delta = epoch * 1000 - Date.now()
      if (delta > 0) return Math.min(30_000, delta)
    }
  }
  return Math.min(5_000, 250 * 2 ** attempt)
}

export interface SessionClient {
  readonly token: string
  suggest: (params: Omit<SuggestParams, 'session_token'>, opts?: RequestOptions) => Promise<SuggestResponse>
  retrieve: (id: string, opts?: RequestOptions & { permanent?: boolean, language?: string }) => Promise<RetrieveResponse>
  reset: () => string
}

export interface MapsHQClient {
  suggest: (params: SuggestParams, opts?: RequestOptions) => Promise<SuggestResponse>
  retrieve: (id: string, opts?: RequestOptions & { session_token?: string, permanent?: boolean, language?: string, format?: ResponseFormat, fields?: string[] | string }) => Promise<RetrieveResponse>
  search: (params: SearchParams, opts?: RequestOptions) => Promise<SearchResponse>
  reverse: (params: ReverseParams, opts?: RequestOptions) => Promise<SearchResponse>
  /** The public point-of-interest categories that `categories` filters on, labelled in `language`. */
  categories: (opts?: RequestOptions & { language?: string }) => Promise<CategoriesResponse>
  verify: (params: VerifyParams, opts?: RequestOptions) => Promise<VerifyResponse>
  /** Synchronous micro-batch forward/reverse geocoding (up to 50 items). */
  bulkGeocode: (body: { items: Array<string | BulkGeocodeItem>, countries?: string[] | string, language?: string, limit?: number, permanent?: boolean }, opts?: RequestOptions) => Promise<BulkGeocodeResponse>
  /** Synchronous micro-batch structured address verification (up to 50 items). */
  bulkVerify: (body: { items: Array<Record<string, unknown>>, countries?: string[] | string, language?: string, permanent?: boolean }, opts?: RequestOptions) => Promise<BulkVerifyResponse>
  /** Mint a short-lived signed client token (`mapshq_tok_...`) from a secret API key. */
  createToken: (body?: { scopes?: string[], ttl_seconds?: number, origins?: string[], subject?: string, rate_per_second?: number }, opts?: RequestOptions) => Promise<ClientTokenResponse>
  batchCreate: (body: { rows: unknown[], mode?: 'search' | 'verify', countries?: string[], language?: string, permanent?: boolean }, opts?: RequestOptions) => Promise<BatchJobResponse>
  batchStatus: (id: string, opts?: RequestOptions) => Promise<BatchJobResponse>
  batchResults: (id: string, opts?: RequestOptions) => Promise<string>
  batchCancel: (id: string, opts?: RequestOptions) => Promise<void>
  usage: (opts?: RequestOptions) => Promise<UsageResponse>
  postcode: (country: string, code: string, opts?: RequestOptions & { include?: string }) => Promise<PostcodeResponse>
  timezone: (lat: number, lng: number, opts?: RequestOptions) => Promise<TimezoneResponse>
  boundaries: (lat: number, lng: number, opts?: RequestOptions & { levels?: string[] | string }) => Promise<BoundariesResponse>
  ip: (address?: string, opts?: RequestOptions) => Promise<IpResponse>
  directions: (body: { waypoints: Array<{ lat: number, lng: number }>, profile?: 'driving' | 'walking' | 'cycling', alternatives?: boolean, language?: string, geometries?: 'points' | 'polyline6' | 'geojson', session_token?: string }, opts?: RequestOptions) => Promise<DirectionsResponse>
  matrix: (body: { origins: Array<{ lat: number, lng: number }>, destinations: Array<{ lat: number, lng: number }>, profile?: 'driving' | 'walking' | 'cycling', metric?: 'time' | 'distance' | 'both' }, opts?: RequestOptions) => Promise<MatrixResponse>
  isochrone: (params: { center: { lat: number, lng: number }, contours: number[], profile?: 'driving' | 'walking' | 'cycling', contourMetric?: 'time' | 'distance' }, opts?: RequestOptions) => Promise<IsochroneResponse>
  match: (body: { coordinates: Array<{ lat: number, lng: number }>, profile?: 'driving' | 'walking' | 'cycling', timestamps?: number[], radiuses?: number[] }, opts?: RequestOptions) => Promise<MatchResponse>
  optimize: (body: { stops: Array<{ lat: number, lng: number }>, profile?: 'driving' | 'walking' | 'cycling', source?: 'first' | 'any', roundtrip?: boolean }, opts?: RequestOptions) => Promise<OptimizeResponse>
  elevation: (body: { points?: Array<{ lat: number, lng: number }>, line?: Array<{ lat: number, lng: number }> | string, samples?: number }, opts?: RequestOptions) => Promise<ElevationResponse>
  boundary: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
  boundaryGeoJson: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
  styles: (opts?: RequestOptions) => Promise<Record<string, unknown>>
  style: (spec: string, opts?: RequestOptions & { terrain?: boolean }) => Promise<Record<string, unknown>>
  /** Build a signed/keyed Static Maps API image URL (`/v1/static/...`). */
  staticMapUrl: (params: { style: string, position: string, size: string, format?: 'png' | 'svg', markers?: string[], path?: string }) => string
  datasets: {
    list: (opts?: RequestOptions) => Promise<Record<string, unknown>>
    create: (body: { name: string, description?: string }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    get: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    update: (id: string, body: { name?: string, description?: string }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    delete: (id: string, opts?: RequestOptions) => Promise<void>
    export: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    listFeatures: (id: string, params?: { bbox?: [number, number, number, number] | string, near?: { lat: number, lng: number } | string, radius?: number, limit?: number, offset?: number }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    createFeature: (id: string, feature: Record<string, unknown>, opts?: RequestOptions) => Promise<Record<string, unknown>>
    getFeature: (id: string, featureId: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    upsertFeature: (id: string, featureId: string, feature: Record<string, unknown>, opts?: RequestOptions) => Promise<Record<string, unknown>>
    deleteFeature: (id: string, featureId: string, opts?: RequestOptions) => Promise<void>
    import: (id: string, body: Record<string, unknown> | string, opts?: RequestOptions) => Promise<Record<string, unknown>>
  }
  tilesets: {
    create: (body: { dataset_id: string, name?: string, tileset_id?: string, minzoom?: number, maxzoom?: number }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    get: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    tileJson: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    delete: (id: string, opts?: RequestOptions) => Promise<void>
  }
  geofences: {
    list: (opts?: RequestOptions) => Promise<Record<string, unknown>>
    create: (body: Record<string, unknown>, opts?: RequestOptions) => Promise<Record<string, unknown>>
    get: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    states: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    update: (id: string, body: Record<string, unknown>, opts?: RequestOptions) => Promise<Record<string, unknown>>
    delete: (id: string, opts?: RequestOptions) => Promise<void>
    evaluate: (body: { subject: string, lat: number, lng: number, timestamp?: number | string }, opts?: RequestOptions) => Promise<Record<string, unknown>>
  }
  extracts: {
    create: (body: { bbox?: [number, number, number, number], polygon?: Record<string, unknown>, minzoom?: number, maxzoom?: number }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    get: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
  }
  exports: {
    create: (body: { type: string, format?: 'csv' | 'json', month?: string, batch_id?: string }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    get: (id: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
  }
  accounts: {
    list: (opts?: RequestOptions) => Promise<Record<string, unknown>>
    create: (body: { name: string, monthly_quota?: number, rate_per_second?: number }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    update: (id: number | string, body: { name?: string, monthly_quota?: number | null, rate_per_second?: number }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    usage: (opts?: RequestOptions) => Promise<Record<string, unknown>>
    listKeys: (id: number | string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    createKey: (id: number | string, body: { name?: string, kind?: 'secret' | 'publishable', scopes?: string[], allowed_origins?: string[] }, opts?: RequestOptions) => Promise<Record<string, unknown>>
    revokeKey: (id: number | string, keyId: number | string, opts?: RequestOptions) => Promise<void>
    suspend: (id: number | string, reason?: string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    unsuspend: (id: number | string, opts?: RequestOptions) => Promise<Record<string, unknown>>
    delete: (id: number | string, opts?: RequestOptions) => Promise<void>
  }
  /** Create an autocomplete session helper that reuses one `session_token` across suggest calls and final retrieve. */
  session: (token?: string) => SessionClient
  /** Low-level authenticated request helper. */
  request: <T = unknown>(method: string, path: string, body?: unknown, opts?: RequestOptions) => Promise<T>
}

/** Create a typed MapsHQ API client (#186). Omit `key` for keyless public `suggest()` / `retrieve()`. */
export function createClient(options: ClientOptions = {}): MapsHQClient {
  const apiKey = options.key?.trim() || ''
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '')
  const fetcher = options.fetch ?? fetch
  const maxRetries = Math.max(0, options.maxRetries ?? 2)
  const sleep = options.sleep ?? defaultSleep

  async function rawRequest(method: string, path: string, body?: unknown, opts?: RequestOptions): Promise<Response> {
    const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`
    const headers: Record<string, string> = {
      ...(apiKey ? { 'X-MapsHQ-Key': apiKey } : {}),
      'Accept': 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts?.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
      ...(opts?.headers ?? {}),
    }

    for (let attempt = 0; ; attempt++) {
      const res = await fetcher(url, {
        method,
        headers,
        ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
        signal: opts?.signal,
      })

      if (res.status === 429 && attempt < maxRetries) {
        const delayMs = parseRetryDelayMs(res, attempt)
        await sleep(delayMs)
        continue
      }

      if (!res.ok) {
        let problem: ProblemDetails = {
          title: res.statusText || 'Request failed',
          status: res.status,
          code: res.status === 429 ? 'rate_limited' : 'api_error',
          detail: res.statusText || `HTTP ${res.status}`,
        }
        try {
          const parsed = await res.json() as Partial<ProblemDetails>
          problem = { ...problem, ...parsed, status: parsed.status ?? res.status }
        }
        catch {
          // Keep default problem object if body wasn't JSON
        }
        const retryAfterHeader = res.headers.get('retry-after')
        const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : undefined
        throw new MapsHQError(problem, Number.isFinite(retryAfter) ? retryAfter : undefined)
      }

      return res
    }
  }

  async function request<T = unknown>(method: string, path: string, body?: unknown, opts?: RequestOptions): Promise<T> {
    const res = await rawRequest(method, path, body, opts)
    if (res.status === 204) return undefined as T
    return await res.json() as T
  }

  const client: MapsHQClient = {
    request,

    suggest(params, opts) {
      const q = buildQuery({
        q: params.q,
        countries: formatList(params.countries),
        proximity: formatProximity(params.proximity),
        bbox: formatBbox(params.bbox),
        language: params.language,
        limit: params.limit,
        types: formatList(params.types),
        categories: formatList(params.categories),
        session_token: params.session_token,
        format: params.format,
        fields: formatList(params.fields),
      })
      return request<SuggestResponse>('GET', `/v1/suggest${q}`, undefined, opts)
    },

    retrieve(id, opts) {
      const q = buildQuery({
        session_token: opts?.session_token,
        permanent: opts?.permanent ? 'true' : undefined,
        language: opts?.language,
        format: opts?.format,
        fields: formatList(opts?.fields),
      })
      return request<RetrieveResponse>('GET', `/v1/retrieve/${encodeURIComponent(id)}${q}`, undefined, opts)
    },

    search(params, opts) {
      const q = buildQuery({
        q: params.q,
        countries: formatList(params.countries),
        proximity: formatProximity(params.proximity),
        bbox: formatBbox(params.bbox),
        language: params.language,
        limit: params.limit,
        types: formatList(params.types),
        categories: formatList(params.categories),
        permanent: params.permanent ? 'true' : undefined,
        format: params.format,
        fields: formatList(params.fields),
      })
      return request<SearchResponse>('GET', `/v1/search${q}`, undefined, opts)
    },

    reverse(params, opts) {
      const q = buildQuery({
        lat: params.lat,
        lng: params.lng,
        radius: params.radius,
        language: params.language,
        limit: params.limit,
        types: formatList(params.types),
        categories: formatList(params.categories),
        format: params.format,
        fields: formatList(params.fields),
      })
      return request<SearchResponse>('GET', `/v1/reverse${q}`, undefined, opts)
    },

    categories(opts) {
      return request<CategoriesResponse>('GET', `/v1/categories${buildQuery({ language: opts?.language })}`, undefined, opts)
    },

    verify(params, opts) {
      const line = (params.line
        ?? params.address
        ?? [params.house_number, params.street].filter(Boolean).join(' ').trim())
        || undefined
      const postalCode = params.postalCode ?? params.postal_code ?? params.postcode
      const region = params.region ?? params.state
      const payload = {
        ...(line !== undefined ? { line } : {}),
        ...(params.unit !== undefined ? { unit: params.unit } : {}),
        ...(params.city !== undefined ? { city: params.city } : {}),
        ...(postalCode !== undefined ? { postalCode } : {}),
        ...(region !== undefined ? { region } : {}),
        ...(params.country ? { country: params.country } : {}),
        ...(params.countries !== undefined ? { countries: params.countries } : {}),
        ...(params.language !== undefined ? { language: params.language } : {}),
        ...(params.permanent !== undefined ? { permanent: params.permanent } : {}),
      }
      return request<VerifyResponse>('POST', '/v1/verify', payload, opts)
    },

    bulkGeocode(body, opts) {
      return request<BulkGeocodeResponse>('POST', '/v1/geocode/bulk', body, opts)
    },

    bulkVerify(body, opts) {
      return request<BulkVerifyResponse>('POST', '/v1/verify/bulk', body, opts)
    },

    createToken(body, opts) {
      return request<ClientTokenResponse>('POST', '/v1/tokens', body ?? {}, opts)
    },

    batchCreate(body, opts) {
      return request<BatchJobResponse>('POST', '/v1/batch', body, opts)
    },

    batchStatus(id, opts) {
      return request<BatchJobResponse>('GET', `/v1/batch/${encodeURIComponent(id)}`, undefined, opts)
    },

    async batchResults(id, opts) {
      const res = await rawRequest('GET', `/v1/batch/${encodeURIComponent(id)}/results`, undefined, opts)
      return await res.text()
    },

    async batchCancel(id, opts) {
      await rawRequest('DELETE', `/v1/batch/${encodeURIComponent(id)}`, undefined, opts)
    },

    usage(opts) {
      return request<UsageResponse>('GET', '/v1/usage', undefined, opts)
    },

    postcode(country, code, opts) {
      const q = buildQuery({ include: opts?.include })
      return request<PostcodeResponse>('GET', `/v1/postcodes/${encodeURIComponent(country)}/${encodeURIComponent(code)}${q}`, undefined, opts)
    },

    timezone(lat, lng, opts) {
      return request<TimezoneResponse>('GET', `/v1/timezone${buildQuery({ lat, lng })}`, undefined, opts)
    },

    boundaries(lat, lng, opts) {
      return request<BoundariesResponse>('GET', `/v1/boundaries${buildQuery({ lat, lng, levels: formatList(opts?.levels) })}`, undefined, opts)
    },

    ip(address, opts) {
      const path = address ? `/v1/ip/${encodeURIComponent(address)}` : '/v1/ip'
      return request<IpResponse>('GET', path, undefined, opts)
    },

    directions(body, opts) {
      return request<DirectionsResponse>('POST', '/v1/directions', body, opts)
    },

    matrix(body, opts) {
      return request<MatrixResponse>('POST', '/v1/matrix', body, opts)
    },

    isochrone(params, opts) {
      const q = buildQuery({
        center: `${params.center.lat},${params.center.lng}`,
        contours: params.contours.join(','),
        profile: params.profile,
        contourMetric: params.contourMetric,
      })
      return request<IsochroneResponse>('GET', `/v1/isochrone${q}`, undefined, opts)
    },

    elevation(body, opts) {
      return request<ElevationResponse>('POST', '/v1/elevation', body, opts)
    },

    match(body, opts) {
      return request<MatchResponse>('POST', '/v1/match', body, opts)
    },

    optimize(body, opts) {
      return request<OptimizeResponse>('POST', '/v1/optimize', body, opts)
    },

    boundary(id, opts) {
      return request<Record<string, unknown>>('GET', `/v1/boundaries/${encodeURIComponent(id)}`, undefined, opts)
    },

    boundaryGeoJson(id, opts) {
      return request<Record<string, unknown>>('GET', `/v1/boundaries/${encodeURIComponent(id)}/geojson`, undefined, opts)
    },

    styles(opts) {
      return request<Record<string, unknown>>('GET', '/v1/styles', undefined, opts)
    },

    style(spec, opts) {
      const q = buildQuery({ terrain: opts?.terrain ? 'true' : undefined })
      return request<Record<string, unknown>>('GET', `/v1/styles/${encodeURIComponent(spec)}${q}`, undefined, opts)
    },

    staticMapUrl(params) {
      const qs = new URLSearchParams()
      if (apiKey) qs.set('key', apiKey)
      if (params.format) qs.set('format', params.format)
      if (params.path) qs.set('path', params.path)
      for (const m of params.markers ?? []) qs.append('marker', m)
      return `${baseUrl}/v1/static/${encodeURIComponent(params.style)}/${encodeURIComponent(params.position)}/${encodeURIComponent(params.size)}?${qs.toString()}`
    },

    datasets: {
      list: opts => request<Record<string, unknown>>('GET', '/v1/datasets', undefined, opts),
      create: (body, opts) => request<Record<string, unknown>>('POST', '/v1/datasets', body, opts),
      get: (id, opts) => request<Record<string, unknown>>('GET', `/v1/datasets/${encodeURIComponent(id)}`, undefined, opts),
      update: (id, body, opts) => request<Record<string, unknown>>('PATCH', `/v1/datasets/${encodeURIComponent(id)}`, body, opts),
      async delete(id, opts) { await rawRequest('DELETE', `/v1/datasets/${encodeURIComponent(id)}`, undefined, opts) },
      export: (id, opts) => request<Record<string, unknown>>('GET', `/v1/datasets/${encodeURIComponent(id)}/export`, undefined, opts),
      listFeatures: (id, params, opts) => {
        const q = buildQuery({
          bbox: formatBbox(params?.bbox),
          near: formatProximity(params?.near),
          radius: params?.radius,
          limit: params?.limit,
          offset: params?.offset,
        })
        return request<Record<string, unknown>>('GET', `/v1/datasets/${encodeURIComponent(id)}/features${q}`, undefined, opts)
      },
      createFeature: (id, feature, opts) => request<Record<string, unknown>>('POST', `/v1/datasets/${encodeURIComponent(id)}/features`, feature, opts),
      getFeature: (id, featureId, opts) => request<Record<string, unknown>>('GET', `/v1/datasets/${encodeURIComponent(id)}/features/${encodeURIComponent(featureId)}`, undefined, opts),
      upsertFeature: (id, featureId, feature, opts) => request<Record<string, unknown>>('PUT', `/v1/datasets/${encodeURIComponent(id)}/features/${encodeURIComponent(featureId)}`, feature, opts),
      async deleteFeature(id, featureId, opts) { await rawRequest('DELETE', `/v1/datasets/${encodeURIComponent(id)}/features/${encodeURIComponent(featureId)}`, undefined, opts) },
      import: (id, body, opts) => request<Record<string, unknown>>('POST', `/v1/datasets/${encodeURIComponent(id)}/import`, body, opts),
    },

    tilesets: {
      create: (body, opts) => request<Record<string, unknown>>('POST', '/v1/tilesets', body, opts),
      get: (id, opts) => request<Record<string, unknown>>('GET', `/v1/tilesets/${encodeURIComponent(id)}`, undefined, opts),
      tileJson: (id, opts) => request<Record<string, unknown>>('GET', `/v1/tilesets/${encodeURIComponent(id)}/tiles.json`, undefined, opts),
      async delete(id, opts) { await rawRequest('DELETE', `/v1/tilesets/${encodeURIComponent(id)}`, undefined, opts) },
    },

    geofences: {
      list: opts => request<Record<string, unknown>>('GET', '/v1/geofences', undefined, opts),
      create: (body, opts) => request<Record<string, unknown>>('POST', '/v1/geofences', body, opts),
      get: (id, opts) => request<Record<string, unknown>>('GET', `/v1/geofences/${encodeURIComponent(id)}`, undefined, opts),
      states: (id, opts) => request<Record<string, unknown>>('GET', `/v1/geofences/${encodeURIComponent(id)}/states`, undefined, opts),
      update: (id, body, opts) => request<Record<string, unknown>>('PATCH', `/v1/geofences/${encodeURIComponent(id)}`, body, opts),
      async delete(id, opts) { await rawRequest('DELETE', `/v1/geofences/${encodeURIComponent(id)}`, undefined, opts) },
      evaluate: (body, opts) => request<Record<string, unknown>>('POST', '/v1/geofences/evaluate', body, opts),
    },

    extracts: {
      create: (body, opts) => request<Record<string, unknown>>('POST', '/v1/extracts', body, opts),
      get: (id, opts) => request<Record<string, unknown>>('GET', `/v1/extracts/${encodeURIComponent(id)}`, undefined, opts),
    },

    exports: {
      create: (body, opts) => request<Record<string, unknown>>('POST', '/v1/exports', body, opts),
      get: (id, opts) => request<Record<string, unknown>>('GET', `/v1/exports/${encodeURIComponent(id)}`, undefined, opts),
    },

    accounts: {
      list: opts => request<Record<string, unknown>>('GET', '/v1/accounts', undefined, opts),
      create: (body, opts) => request<Record<string, unknown>>('POST', '/v1/accounts', body, opts),
      update: (id, body, opts) => request<Record<string, unknown>>('PATCH', `/v1/accounts/${encodeURIComponent(String(id))}`, body, opts),
      usage: opts => request<Record<string, unknown>>('GET', '/v1/accounts/usage', undefined, opts),
      listKeys: (id, opts) => request<Record<string, unknown>>('GET', `/v1/accounts/${encodeURIComponent(String(id))}/keys`, undefined, opts),
      createKey: (id, body, opts) => request<Record<string, unknown>>('POST', `/v1/accounts/${encodeURIComponent(String(id))}/keys`, body, opts),
      async revokeKey(id, keyId, opts) { await rawRequest('DELETE', `/v1/accounts/${encodeURIComponent(String(id))}/keys/${encodeURIComponent(String(keyId))}`, undefined, opts) },
      suspend: (id, reason, opts) => request<Record<string, unknown>>('POST', `/v1/accounts/${encodeURIComponent(String(id))}/suspend`, reason ? { reason } : {}, opts),
      unsuspend: (id, opts) => request<Record<string, unknown>>('POST', `/v1/accounts/${encodeURIComponent(String(id))}/unsuspend`, {}, opts),
      async delete(id, opts) { await rawRequest('DELETE', `/v1/accounts/${encodeURIComponent(String(id))}`, undefined, opts) },
    },

    session(initialToken) {
      let currentToken = initialToken || generateSessionToken()
      return {
        get token() {
          return currentToken
        },
        suggest(params, opts) {
          return client.suggest({ ...params, session_token: currentToken }, opts)
        },
        async retrieve(id, opts) {
          const result = await client.retrieve(id, { ...opts, session_token: currentToken })
          currentToken = generateSessionToken()
          return result
        },
        reset() {
          currentToken = generateSessionToken()
          return currentToken
        },
      }
    },
  }

  return client
}
