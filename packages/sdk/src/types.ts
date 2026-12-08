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
  upgrade_url?: string
  reset_at?: string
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
  result: PlaceFeature
  attribution?: string
}

export interface VerifyResponse {
  status: string
  deliverable?: boolean
  corrected?: boolean
  input?: Record<string, unknown>
  normalized?: PlaceFeature | null
  changes?: string[]
  attribution?: string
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
  address?: string
  street?: string
  house_number?: string
  unit?: string
  city?: string
  state?: string
  postcode?: string
  country: string
  permanent?: boolean
}

export interface ClientOptions {
  /** MapsHQ publishable (`mapshq_pk_...`) or secret (`mapshq_sk_...`) key. */
  key: string
  /** Base API URL. Defaults to `https://api.mapshq.org`. */
  baseUrl?: string
  /** Custom Fetch API implementation (for tests or edge runtimes). */
  fetch?: typeof fetch
  /** Maximum automatic retries on HTTP 429 rate-limit responses. Default 2. */
  maxRetries?: number
  /** Optional custom sleep function (used in tests). */
  sleep?: (ms: number) => Promise<void>
}
