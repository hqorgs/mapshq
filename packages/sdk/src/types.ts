/**
 * Typed MapsHQ API v1 request and response types (#186), synchronized with
 * `docs/openapi/v1.skeleton.json`.
 */

export interface ProblemDetails {
  type?: string
  title: string
  status: number
  code: string
  detail: string
  param?: string
  request_id?: string
  signup_url?: string
  upgrade_url?: string
  reset_at?: string
}

export type ResponseFormat = 'json' | 'geojson'

export interface DeliverabilityReport {
  verdict: 'deliverable' | 'partial' | 'undeliverable'
  corrected_fields: string[]
  missing_components: string[]
  unconfirmed_components: string[]
}

export interface Coordinates {
  lat: number
  lng: number
}

export interface AddressComponents {
  house_number?: string | null
  unit?: string | null
  street?: string | null
  city?: string | null
  state?: string | null
  state_code?: string | null
  postcode?: string | null
  country?: string | null
  country_code?: string | null
}

export interface SuggestItem {
  id: string
  label: string
  type: string
  country?: string
  distance?: number
  highlight?: string
}

export interface SuggestResponse {
  results: SuggestItem[]
  attribution?: string
}

export interface PlaceFeature {
  id: string
  label: string
  type: string
  coordinates: Coordinates
  components: AddressComponents
  confidence?: number
  storage?: 'temporary' | 'permanent'
}

export interface SearchResponse {
  results: PlaceFeature[]
  attribution?: string
}

export interface RetrieveResponse {
  results?: PlaceFeature[]
  result?: PlaceFeature
  attribution?: string
  storage?: 'temporary' | 'permanent'
}

export interface VerifyResponse {
  result?: Record<string, unknown> | null
  deliverability?: DeliverabilityReport
  storage?: 'temporary' | 'permanent'
  status?: string
  deliverable?: boolean
  corrected?: boolean
  input?: Record<string, unknown>
  normalized?: PlaceFeature | null
  changes?: string[]
  attribution?: string
}

export interface BulkGeocodeItem {
  q?: string
  lat?: number
  lng?: number
  countries?: string[] | string
  proximity?: Coordinates | string
  bbox?: [number, number, number, number] | string
  language?: string
  limit?: number
  radius?: number
  types?: string[] | string
  categories?: string[] | string
}

export interface BulkGeocodeResponse {
  results: Array<{
    index: number
    mode: 'search' | 'reverse'
    ok: boolean
    results?: PlaceFeature[]
    precision?: string
    error?: { code: string, detail: string, param?: string }
  }>
  summary: { total: number, succeeded: number, failed: number }
  attribution?: string
  storage?: 'temporary' | 'permanent'
}

export interface BulkVerifyResponse {
  results: Array<{
    index: number
    ok: boolean
    result?: Record<string, unknown> | null
    deliverability?: DeliverabilityReport
    error?: { code: string, detail: string, param?: string }
  }>
  summary: { total: number, succeeded: number, failed: number, matched: number }
  attribution?: string
  storage?: 'temporary' | 'permanent'
}

export interface ClientTokenResponse {
  token: string
  expires_at: string
  expires_in: number
  scopes: string[]
  origins?: string[]
  subject?: string
  rate_per_second?: number
}

export interface PostcodeResponse {
  postcode: Record<string, unknown>
  addresses?: { total: number, offset: number, limit: number, results: PlaceFeature[] }
  attribution?: string
}

export interface TimezoneResponse {
  timezone: string
  utc_offset: string
  utc_offset_seconds: number
  dst: boolean
  abbreviation?: string
  nautical?: boolean
  [key: string]: unknown
}

export interface BoundariesResponse {
  boundaries: Array<Record<string, unknown>>
  attribution?: string
  [key: string]: unknown
}

export interface IpResponse {
  ip: string
  country_code?: string | null
  country?: string | null
  region?: string | null
  city?: string | null
  center?: Coordinates | null
  attribution?: string
  [key: string]: unknown
}

export interface DirectionsResponse {
  routes: Array<{
    distance: number
    duration: number
    geometry: unknown
    steps?: Array<Record<string, unknown>>
    summary?: string
  }>
  profile: 'driving' | 'walking' | 'cycling'
  language?: string
  geometries?: 'points' | 'polyline6' | 'geojson'
  navigation_session?: { session_token: string, reroute_count: number, billed: boolean }
  attribution?: string
}

export interface MatrixResponse {
  durations?: Array<Array<number | null>>
  distances?: Array<Array<number | null>>
  profile: string
  attribution?: string
  [key: string]: unknown
}

export interface IsochroneResponse {
  type: 'FeatureCollection'
  features: Array<Record<string, unknown>>
  attribution?: string
  [key: string]: unknown
}

export interface MatchResponse {
  matchings: Array<Record<string, unknown>>
  attribution?: string
  [key: string]: unknown
}

export interface OptimizeResponse {
  trips?: Array<Record<string, unknown>>
  waypoints?: Array<Record<string, unknown>>
  attribution?: string
  [key: string]: unknown
}

export interface ElevationResponse {
  elevations: Array<{ lat: number, lng: number, elevation: number | null }>
  attribution?: string
  [key: string]: unknown
}

export interface BatchJobResponse {
  id: string
  mode: 'search' | 'verify'
  status: string
  rows: number
  processed: number
  matched?: number
  result_url?: string
  storage?: 'temporary' | 'permanent'
}

export interface UsageResponse {
  plan: string
  period: { start: string, end: string }
  meters: Record<string, { used: number, limit: number | null }>
}

export interface RequestOptions {
  signal?: AbortSignal
  headers?: Record<string, string>
  /** Optional `Idempotency-Key` header for safe retries on mutating POST endpoints. */
  idempotencyKey?: string
}

export interface SuggestParams {
  q: string
  countries?: string[] | string
  proximity?: Coordinates | string
  bbox?: [number, number, number, number] | string
  language?: string
  limit?: number
  types?: string[] | string
  categories?: string[] | string
  session_token?: string
  format?: ResponseFormat
  fields?: string[] | string
}

export interface SearchParams {
  q: string
  countries?: string[] | string
  proximity?: Coordinates | string
  bbox?: [number, number, number, number] | string
  language?: string
  limit?: number
  types?: string[] | string
  /** Public categories from `categories()` (`coffee`, `pharmacy`); implies `types=poi`. */
  categories?: string[] | string
  permanent?: boolean
  format?: ResponseFormat
  fields?: string[] | string
}

export interface ReverseParams {
  lat: number
  lng: number
  radius?: number
  language?: string
  limit?: number
  types?: string[] | string
  /** Public categories from `categories()`: only the nearest points of interest of those categories. */
  categories?: string[] | string
  format?: ResponseFormat
  fields?: string[] | string
}

/** One public point-of-interest category (`GET /v1/categories`). */
export interface PoiCategory {
  id: string
  label: string
  labels: Record<string, string>
}

export interface CategoriesResponse {
  categories: PoiCategory[]
}

export interface VerifyParams {
  line?: string
  address?: string
  street?: string
  house_number?: string
  unit?: string
  city?: string
  region?: string
  state?: string
  postalCode?: string
  postal_code?: string
  postcode?: string
  country?: string
  countries?: string[] | string
  language?: string
  permanent?: boolean
}

export interface ClientOptions {
  /**
   * MapsHQ publishable (`mapshq_pk_...`), secret (`mapshq_sk_...`), or signed
   * client token (`mapshq_tok_...`). Optional for keyless public access to
   * `suggest()` and `retrieve()`.
   */
  key?: string
  /** Base API URL. Defaults to `https://api.mapshq.org`. */
  baseUrl?: string
  /** Custom Fetch API implementation (for tests or edge runtimes). */
  fetch?: typeof fetch
  /** Maximum automatic retries on HTTP 429 rate-limit responses. Default 2. */
  maxRetries?: number
  /** Optional custom sleep function (used in tests). */
  sleep?: (ms: number) => Promise<void>
}
