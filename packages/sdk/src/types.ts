/**
 * Typed MapsHQ API v1 request and response types (#186).
 *
 * `tests/types/sdk-contract.ts` holds them to the server's own types, and
 * `tests/feature/sdk-shapes.test.ts` to what the routes answer.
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

/** What a result is. */
export type PlaceType = 'address' | 'place' | 'postcode' | 'region' | 'district' | 'country' | 'poi'

/** Whether results may be kept indefinitely (`permanent: true` on a plan that allows it). */
export type Storage = 'temporary' | 'permanent'

/**
 * The address parts and details of a result. A part the data does not have is
 * `null`. New keys may appear within `/v1`.
 */
export interface PlaceProperties {
  /** The same stable id as the result's own. */
  id?: string
  /** The name of a place, postcode or point of interest; `null` for an address. */
  name?: string | null
  /** `house`, `street`, `city`, `postcode`, `region`, `district`, `country`, or a point of interest's category. */
  type?: string
  house_number?: string | null
  street?: string | null
  unit?: string | null
  postcode?: string | null
  city?: string | null
  /** The district of a town or village whose name and state another place shares; absent everywhere else. */
  district?: string
  /** The region, state or province. */
  state?: string | null
  /** ISO 3166-1 alpha-2, lower case. */
  country_code?: string | null
  /** How precisely an address or street was located. Absent for places. */
  confidence?: 'rooftop' | 'interpolated' | 'street'
  /** `rooftop`, `entrance`, `parcel`, `range`, `interpolated` or `centroid`. */
  accuracy?: string
  /** The data source's slug. */
  source?: string
  /** A point of interest's main category. */
  category?: string
  categories?: string[]
  [key: string]: unknown
}

/** One address, place, postcode or point of interest. */
export interface Place {
  /** Stable id, for `retrieve()`. Absent for a typed coordinate or a category suggestion. */
  id?: string
  /** The display text, formatted for the result's country. */
  text: string
  center: Coordinates
  /** `[west, south, east, north]`, for results with an extent. */
  bbox?: [number, number, number, number]
  placeType?: PlaceType
  /** 0 to 1. */
  relevance?: number
  properties?: PlaceProperties
}

/** What `suggest()`, `search()` and `reverse()` answer, best match first. */
export interface PlacesResponse {
  results: Place[]
  /** Credit for the data. Show it wherever you show the results. */
  attribution: string
  storage?: Storage
}

/** What `retrieve()` answers: always exactly one place. An unknown id throws a `MapsHQError`. */
export interface RetrieveResponse extends PlacesResponse {
  results: [Place]
}

/** A place as a GeoJSON feature; `geometry.coordinates` is `[lng, lat]`. */
export interface PlaceFeature {
  type: 'Feature'
  id?: string
  geometry: { type: 'Point', coordinates: [lng: number, lat: number] }
  bbox?: [number, number, number, number]
  properties: PlaceProperties & { text?: string, placeType?: PlaceType, relevance?: number }
}

/** The answer with `format: 'geojson'`. */
export interface PlaceFeatureCollection {
  type: 'FeatureCollection'
  features: PlaceFeature[]
  attribution?: string
  storage?: Storage
}

/** `Json`, or a GeoJSON collection when the call asks for `format: 'geojson'`. */
export type Formatted<Format, Json> = Format extends 'geojson' ? PlaceFeatureCollection : Json

/** The address a verification matched, as the data has it. */
export interface VerifiedAddress {
  line: string
  unit?: string
  city: string
  postalCode: string
  region?: string
  country?: string
  latitude: number
  longitude: number
  source: string
  confidence: 'rooftop' | 'interpolated' | 'street'
}

export interface VerifyResponse {
  /** `null` when no address matched. */
  result: VerifiedAddress | null
  deliverability: DeliverabilityReport
  attribution: string
  storage: Storage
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

export interface ItemError {
  code: string
  detail: string
  param?: string
}

export interface BulkGeocodeResponse {
  results: Array<{
    index: number
    mode: 'search' | 'reverse'
    ok: boolean
    results?: Place[]
    precision?: string
    error?: ItemError
  }>
  summary: { total: number, succeeded: number, failed: number }
  attribution: string
  storage: Storage
}

export interface BulkVerifyResponse {
  results: Array<{
    index: number
    ok: boolean
    result?: VerifiedAddress | null
    deliverability?: DeliverabilityReport
    error?: ItemError
  }>
  summary: { total: number, succeeded: number, failed: number, matched: number }
  attribution: string
  storage: Storage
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
  postcode: {
    id: string
    code: string
    country_code: string
    /** A full unit postcode (`SW1A 2AA`), or the area around it (`SW1A`). */
    level: 'unit' | 'area'
    area: string
    center: Coordinates
    bbox: [number, number, number, number] | null
    /** How many addresses it has. */
    addresses: number
    localities: string[]
    hierarchy: Array<{ type: string, name?: string, code?: string }>
    source: string
  }
  /** With `include: 'addresses'`. */
  addresses?: { total: number, offset: number, limit: number, results: Place[] }
  attribution: string
}

export interface TimezoneResponse {
  /** IANA name, such as `Europe/Berlin`. */
  timezone: string
  /** Whether the point is at sea, where zones follow longitude. */
  nautical: boolean
  utc_offset_seconds: number
  dst: boolean
  abbreviation: string
  /** The moment the offset is for, ISO 8601. */
  at: string
  attribution: string
}

export interface Boundary {
  /** `country`, `region`, `county`, `locality` and so on. */
  level: string
  /** Stable across releases. */
  id: string
  name: string | null
  /** ISO 3166-1 for a country, ISO 3166-2 for a region. */
  iso_code: string | null
}

export interface BoundariesResponse {
  /** The areas containing the point, country first. */
  boundaries: Boundary[]
  attribution: string
}

export interface IpResponse {
  ip: string
  version: 4 | 6
  /** The IPv4 address an IPv6 one carries, when that is what was located. */
  located_as?: string
  country: { code: string, name: string } | null
  region: string | null
  city: string | null
  postcode: string | null
  /** An approximate point, never an address. */
  location: Coordinates | null
  precision: string | null
  timezone: string | null
  asn: { number: number, name: string } | null
  sources: Array<{ dataset: string, layer: string, license: string }>
  attribution: string
  release: string
}

export type RoutingProfile = 'driving' | 'walking' | 'cycling'

export interface RouteStep {
  /** Metres. */
  distance: number
  /** Seconds. */
  duration: number
  instruction: string
  geometry: Coordinates[]
  maneuver?: string
  name?: string
  exit?: number
  [key: string]: unknown
}

export interface Route {
  /** Metres. */
  distance: number
  /** Seconds. */
  duration: number
  /** Points, an encoded polyline (`polyline6`) or a GeoJSON line (`geojson`), as `geometries` asked. */
  geometry: Coordinates[] | string | { type: 'LineString', coordinates: Array<[lng: number, lat: number]> }
  steps: RouteStep[]
  [key: string]: unknown
}

export interface DirectionsResponse {
  routes: Route[]
  profile: RoutingProfile
  language?: string
  /** Absent for the default, `points`. */
  geometries?: 'polyline6' | 'geojson'
  navigation_session?: { session_token: string, reroute_count: number, billed: boolean }
  attribution: string
}

export interface MatrixResponse {
  /** Seconds, `[origin][destination]`; `null` where there is no route. */
  durations?: Array<Array<number | null>>
  /** Metres, `[origin][destination]`. */
  distances?: Array<Array<number | null>>
  elements: number
  profile: RoutingProfile
  attribution: string
}

export interface IsochroneResponse {
  type: 'FeatureCollection'
  features: Array<{
    type: 'Feature'
    properties: { contour: number, metric: 'time' | 'distance', profile: RoutingProfile }
    geometry: { type: 'Polygon', coordinates: Array<Array<[lng: number, lat: number]>> }
  }>
  isochrones: Array<{ contour: number, geometry: Coordinates[], holes?: Coordinates[][] }>
  attribution: string
}

export interface MatchResponse {
  matchings: Array<{
    geometry: Coordinates[]
    distance: number
    duration: number
    confidence: number
    legs: Array<{ distance: number, duration: number, summary?: string }>
  }>
  /** One per point sent; `null` where the point matched no road. */
  tracepoints: Array<{
    location: [lng: number, lat: number]
    originalIndex: number
    distanceMeters: number
    name?: string
    matchingsIndex: number
    waypointIndex: number
  } | null>
  profile: RoutingProfile
  attribution: string
}

export interface OptimizeResponse {
  /** The stops in visiting order. */
  waypoints: Array<{ waypoint_index: number, original_index: number, location: [lng: number, lat: number] }>
  total_duration: number
  total_distance: number
  legs: Array<{ from: number, to: number, duration: number, distance: number }>
  solver: 'exact' | 'heuristic'
  route: Route
  profile: RoutingProfile
  attribution: string
}

/** For `points`: the height at each. */
export interface ElevationPointsResponse {
  mode: 'points'
  model: string
  source: string
  /** Metres, in the order sent; `null` where there is no data. */
  elevations: Array<number | null>
  results: Array<{ lat: number, lng: number, elevation: number | null }>
  attribution: string
}

/** For `line`: the heights along it. */
export interface ElevationProfileResponse {
  mode: 'profile'
  model: string
  source: string
  elevations: Array<number | null>
  points: Array<{ lat: number, lng: number, distance: number, elevation: number | null }>
  totalDistance: number
  ascent: number
  descent: number
  minElevation: number | null
  maxElevation: number | null
  attribution: string
}

export type ElevationResponse = ElevationPointsResponse | ElevationProfileResponse

export interface BatchJobResponse {
  id: string
  mode: 'search' | 'verify'
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  rows: number
  processed: number
  /** Set once the job is `completed`; `batchResults(id)` downloads it. */
  result_url: string | null
  /** On the answer to `batchCreate()`. */
  storage?: Storage
}

export interface UsageMeter {
  meter: string
  used: number
  /** `null` when the plan has no limit. */
  limit: number | null
  period: string
  state: string
  upgradeUrl: string
  overage: number
  projected: number
  projectedOverage: number | null
}

export interface UsageResponse {
  plan: string
  status: string
  period: { key: string, start: string, end: string }
  meters: UsageMeter[]
  tiles: { requests: number, tilejson: number, bytes: number, collectedUntil: string | null }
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
  /** Favours results near a point; `'ip'` uses the caller's rough location. */
  proximity?: Coordinates | string
  bbox?: [number, number, number, number] | string
  language?: string
  /** At most 10. */
  limit?: number
  types?: string[] | string
  categories?: string[] | string
  /** A UUID v4 shared by one search's keystrokes and its `retrieve()`; `session()` handles it. */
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

/** A postal address to verify. `line`, `city` and `postalCode` are required. */
export interface VerifyParams {
  /** Street and house number as they are written locally: `Unter den Linden 1`, `1 Main St`. */
  line: string
  /** Apartment, suite or unit. */
  unit?: string
  city: string
  postalCode: string
  region?: string
  country?: string
  countries?: string[] | string
  language?: string
  bbox?: [number, number, number, number]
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
