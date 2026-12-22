/**
 * The dashboard playground's state as plain data (#124): what the person set,
 * the `/v1` request it stands for (URL, curl, ts-maps), the share link that
 * carries it, and the checks the ranking inspector runs on an answer.
 *
 * Pure functions only, so `resources/views/dashboard/playground.stx` and its
 * tests read the same rules. Nothing here ever holds an API key: requests are
 * written with `$MAPSHQ_KEY` in place of one, the share link drops `key`,
 * `project` and `session_token`, and the dashboard names the key it runs as by
 * id (`playgroundPath`).
 */

export const PLAYGROUND_MODES = ['suggest', 'search', 'reverse', 'verify'] as const
export type PlaygroundMode = typeof PLAYGROUND_MODES[number]

/** The `types` filter (#57, `RESULT_TYPES` in app/Search/params.ts). */
export const PLAYGROUND_TYPES = ['address', 'street', 'place', 'district', 'region', 'country', 'postcode'] as const

/** ts-maps' own default (`MAPSHQ_API_URL`), which the request panel writes URLs against. */
export const PUBLIC_API_URL = 'https://api.mapshq.org'

export interface LatLng {
  lat: number
  lng: number
}

/** `[west, south, east, north]`, as `bbox` is sent. */
export type Bbox = [number, number, number, number]

export interface PlaygroundAddress {
  line: string
  city: string
  postalCode: string
  region: string
  country: string
}

export interface PlaygroundQuery {
  mode: PlaygroundMode
  /** The typed query (suggest and search). */
  q: string
  countries: string[]
  proximity: LatLng | null
  bbox: Bbox | null
  language: string
  types: string[]
  /** Null leaves `limit` out, so the server's default applies. */
  limit: number | null
  /** Suggest's billing session (#54). Never shared. */
  sessionToken: string
  /** The point reverse geocodes (set by clicking the map). */
  point: LatLng | null
  /** What verify checks. */
  address: PlaygroundAddress
}

export interface PlaygroundLimits {
  maxLimit: number
  maxCountries: number
}

export interface PlaygroundRequest {
  method: 'GET' | 'POST'
  /** The `/v1` operation: `suggest`, `search`, `reverse`, `verify` or `retrieve/{id}`. */
  operation: string
  params: Array<[string, string]>
  body?: Record<string, unknown>
}

export function emptyAddress(): PlaygroundAddress {
  return { line: '', city: '', postalCode: '', region: '', country: '' }
}

export function emptyQuery(mode: PlaygroundMode = 'suggest'): PlaygroundQuery {
  return { mode, q: '', countries: [], proximity: null, bbox: null, language: '', types: [], limit: null, sessionToken: '', point: null, address: emptyAddress() }
}

export function isMode(value: unknown): value is PlaygroundMode {
  return typeof value === 'string' && (PLAYGROUND_MODES as readonly string[]).includes(value)
}

function round(n: number): string {
  return String(Math.round(n * 1e6) / 1e6)
}

/** A latitude and longitude in range, or null. */
export function latLng(lat: unknown, lng: unknown): LatLng | null {
  const a = typeof lat === 'number' ? lat : Number(String(lat ?? '').trim() || Number.NaN)
  const b = typeof lng === 'number' ? lng : Number(String(lng ?? '').trim() || Number.NaN)
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180)
    return null
  return { lat: a, lng: b }
}

/** `lat,lng` text, or null. */
export function parseLatLng(text: string): LatLng | null {
  const parts = String(text ?? '').split(',')
  return parts.length === 2 ? latLng(parts[0], parts[1]) : null
}

export function formatLatLng(point: LatLng | null): string {
  return point ? `${round(point.lat)},${round(point.lng)}` : ''
}

/** `west,south,east,north` text, or null; south must not be north of north. */
export function parseBbox(text: string): Bbox | null {
  const parts = String(text ?? '').split(',').map(p => p.trim())
  if (parts.length !== 4 || parts.some(p => p === ''))
    return null
  const [w, s, e, n] = parts.map(Number) as Bbox
  if (![w, s, e, n].every(Number.isFinite) || Math.abs(w) > 180 || Math.abs(e) > 180 || Math.abs(s) > 90 || Math.abs(n) > 90 || s > n)
    return null
  return [w, s, e, n]
}

export function formatBbox(bbox: Bbox | null): string {
  return bbox ? bbox.map(round).join(',') : ''
}

/** The box two clicked corners span, whichever order they were clicked in. */
export function bboxFromCorners(a: LatLng, b: LatLng): Bbox {
  return [Math.min(a.lng, b.lng), Math.min(a.lat, b.lat), Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)]
}

/** Country codes from free text: two letters each, upper case, no repeats, at most `max`. */
export function parseCountries(text: string, max = Number.POSITIVE_INFINITY): string[] {
  const codes = String(text ?? '').split(/[\s,]+/).map(c => c.trim().toUpperCase()).filter(c => /^[A-Z]{2}$/.test(c))
  return [...new Set(codes)].slice(0, max)
}

export function clampLimit(value: unknown, maxLimit: number): number | null {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim() || Number.NaN)
  if (!Number.isFinite(n))
    return null
  return Math.min(maxLimit, Math.max(1, Math.round(n)))
}

function geoParams(query: PlaygroundQuery, params: Array<[string, string]>): void {
  if (query.limit !== null)
    params.push(['limit', String(query.limit)])
  if (query.proximity) {
    params.push(['lat', round(query.proximity.lat)])
    params.push(['lng', round(query.proximity.lng)])
  }
  if (query.countries.length)
    params.push(['countries', query.countries.map(c => c.toLowerCase()).join(',')])
  if (query.bbox)
    params.push(['bbox', formatBbox(query.bbox)])
  if (query.language.trim())
    params.push(['language', query.language.trim()])
  if (query.types.length)
    params.push(['types', query.types.join(',')])
}

/** The `/v1` request the playground's current state stands for. */
export function describeRequest(query: PlaygroundQuery): PlaygroundRequest {
  if (query.mode === 'reverse') {
    const params: Array<[string, string]> = []
    if (query.point) {
      params.push(['lat', round(query.point.lat)])
      params.push(['lng', round(query.point.lng)])
    }
    if (query.limit !== null)
      params.push(['limit', String(query.limit)])
    if (query.language.trim())
      params.push(['language', query.language.trim()])
    return { method: 'GET', operation: 'reverse', params }
  }
  if (query.mode === 'verify') {
    const a = query.address
    const body: Record<string, unknown> = { line: a.line.trim(), city: a.city.trim(), postalCode: a.postalCode.trim() }
    if (a.region.trim())
      body.region = a.region.trim()
    if (a.country.trim())
      body.country = a.country.trim()
    if (query.language.trim())
      body.language = query.language.trim()
    if (query.bbox)
      body.bbox = query.bbox
    if (query.countries.length)
      body.countries = query.countries.map(c => c.toLowerCase())
    return { method: 'POST', operation: 'verify', params: [], body }
  }
  const params: Array<[string, string]> = [['q', query.q]]
  geoParams(query, params)
  if (query.mode === 'suggest' && query.sessionToken)
    params.push(['session_token', query.sessionToken])
  return { method: 'GET', operation: query.mode, params }
}

/** `GET /v1/retrieve/{id}` for a chosen suggestion, ending its session. */
export function describeRetrieve(id: string, query: PlaygroundQuery): PlaygroundRequest {
  const params: Array<[string, string]> = []
  if (query.language.trim())
    params.push(['language', query.language.trim()])
  if (query.sessionToken)
    params.push(['session_token', query.sessionToken])
  return { method: 'GET', operation: `retrieve/${encodeURIComponent(id)}`, params }
}

function queryString(params: Array<[string, string]>): string {
  const search = new URLSearchParams()
  for (const [k, v] of params) search.append(k, v)
  const s = search.toString()
  return s ? `?${s}` : ''
}

/** The exact URL a customer calls for this request. */
export function requestUrl(request: PlaygroundRequest, base: string = PUBLIC_API_URL): string {
  return `${base.replace(/\/+$/, '')}/v1/${request.operation}${queryString(request.params)}`
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

/** A curl command for this request, with the key read from `$MAPSHQ_KEY`. */
export function curlCommand(request: PlaygroundRequest, base: string = PUBLIC_API_URL): string {
  const lines = [`curl ${request.method === 'POST' ? '-X POST ' : ''}${shellQuote(requestUrl(request, base))}`, `  -H "X-MapsHQ-Key: $MAPSHQ_KEY"`]
  if (request.body) {
    lines.push(`  -H 'Content-Type: application/json'`)
    lines.push(`  -d ${shellQuote(JSON.stringify(request.body))}`)
  }
  return lines.join(' \\\n')
}

/** A value as TypeScript source: single-quoted strings, bare keys where they may be. */
function literal(value: unknown): string {
  if (typeof value === 'string')
    return `'${value.replace(/\\/g, '\\\\').replace(/'/g, `\\'`).replace(/\n/g, '\\n')}'`
  if (Array.isArray(value))
    return `[${value.map(literal).join(', ')}]`
  if (value && typeof value === 'object') {
    const fields = Object.entries(value).map(([k, v]) => `${/^[a-z_$][\w$]*$/i.test(k) ? k : literal(k)}: ${literal(v)}`)
    return fields.length ? `{ ${fields.join(', ')} }` : '{}'
  }
  return String(value)
}

function optionsLiteral(entries: Array<[string, unknown]>): string {
  if (!entries.length)
    return ''
  return `, {\n${entries.map(([k, v]) => `  ${k}: ${literal(v)},`).join('\n')}\n}`
}

/** The ts-maps call (`ts-maps/services`) for this request. */
export function tsMapsSnippet(query: PlaygroundQuery, retrieveId?: string): string {
  const options: Array<[string, unknown]> = []
  const language = query.language.trim()
  if (query.mode === 'verify') {
    const request = describeRequest(query)
    const { language: lang, bbox, countries, ...address } = request.body as Record<string, unknown>
    if (bbox)
      options.push(['bbox', bbox])
    if (countries)
      options.push(['countries', countries])
    if (lang)
      options.push(['language', lang])
    return [
      `import { MapsHQAddressVerifier } from 'ts-maps/services'`,
      '',
      `const verifier = new MapsHQAddressVerifier({ apiKey: process.env.MAPSHQ_KEY! })`,
      `const verified = await verifier.verify(${literal(address)}${optionsLiteral(options)})`,
    ].join('\n')
  }
  const head = [`import { MapsHQGeocoder } from 'ts-maps/services'`, '', `const geocoder = new MapsHQGeocoder({ apiKey: process.env.MAPSHQ_KEY! })`]
  if (retrieveId) {
    if (language)
      options.push(['language', language])
    if (query.sessionToken)
      options.push(['sessionToken', query.sessionToken])
    return [...head, `const result = await geocoder.retrieve(${literal(retrieveId)}${optionsLiteral(options)})`].join('\n')
  }
  if (query.limit !== null)
    options.push(['limit', query.limit])
  if (query.mode === 'reverse') {
    if (language)
      options.push(['language', language])
    const point = query.point ? { lat: Number(round(query.point.lat)), lng: Number(round(query.point.lng)) } : { lat: 0, lng: 0 }
    return [...head, `const results = await geocoder.reverse(${literal(point)}${optionsLiteral(options)})`].join('\n')
  }
  if (query.proximity)
    options.push(['proximity', { lat: Number(round(query.proximity.lat)), lng: Number(round(query.proximity.lng)) }])
  if (query.bbox)
    options.push(['bbox', query.bbox.map(n => Number(round(n)))])
  if (query.countries.length)
    options.push(['countries', query.countries.map(c => c.toLowerCase())])
  if (language)
    options.push(['language', language])
  if (query.types.length)
    options.push(['types', query.types])
  if (query.mode === 'suggest') {
    if (query.sessionToken)
      options.push(['sessionToken', query.sessionToken])
    return [...head, `const suggestions = await geocoder.suggest(${literal(query.q)}${optionsLiteral(options)})`].join('\n')
  }
  return [...head, `const results = await geocoder.search(${literal(query.q)}${optionsLiteral(options)})`].join('\n')
}

/**
 * The dashboard's own path for a request: the same operation under
 * `/api/playground`, run for the key the member chose, named by its id and its
 * project's. The browser never holds the key itself.
 */
export function playgroundPath(request: PlaygroundRequest, chosen: { project: string, key: string }): string {
  const params: Array<[string, string]> = [...request.params, ['project', chosen.project], ['key', chosen.key], ['debug', '1']]
  return `/api/playground/${request.operation}${queryString(params)}`
}

/** Parameters a share link never carries: who runs it and their billing session are the reader's own. */
const PRIVATE_PARAMS = new Set(['key', 'project', 'session_token', 'sessionToken', 'debug'])

/** The share link's query string: every parameter, never the key, project or session. */
export function encodeShare(query: PlaygroundQuery): string {
  const params: Array<[string, string]> = [['mode', query.mode]]
  if (query.mode === 'suggest' || query.mode === 'search') {
    if (query.q)
      params.push(['q', query.q])
  }
  if (query.mode === 'reverse' && query.point)
    params.push(['point', formatLatLng(query.point)])
  if (query.mode === 'verify') {
    const a = query.address
    for (const [k, v] of [['line', a.line], ['city', a.city], ['postalCode', a.postalCode], ['region', a.region], ['country', a.country]] as const) {
      if (v.trim())
        params.push([k, v.trim()])
    }
  }
  if (query.countries.length)
    params.push(['countries', query.countries.join(',')])
  if (query.proximity)
    params.push(['proximity', formatLatLng(query.proximity)])
  if (query.bbox)
    params.push(['bbox', formatBbox(query.bbox)])
  if (query.language.trim())
    params.push(['language', query.language.trim()])
  if (query.types.length)
    params.push(['types', query.types.join(',')])
  if (query.limit !== null)
    params.push(['limit', String(query.limit)])
  return queryString(params.filter(([k]) => !PRIVATE_PARAMS.has(k)))
}

/** A share link's query back into state; anything unknown, out of range or private is dropped. */
export function decodeShare(search: string | Record<string, string>, limits: PlaygroundLimits): PlaygroundQuery {
  const record = typeof search === 'string' ? Object.fromEntries(new URLSearchParams(search)) : search
  const get = (name: string): string => String(record[name] ?? '')
  const mode = isMode(get('mode')) ? get('mode') as PlaygroundMode : 'suggest'
  const query = emptyQuery(mode)
  query.q = get('q').slice(0, 256)
  query.point = parseLatLng(get('point'))
  query.address = { line: get('line'), city: get('city'), postalCode: get('postalCode'), region: get('region'), country: get('country') }
  query.countries = parseCountries(get('countries'), limits.maxCountries)
  query.proximity = parseLatLng(get('proximity'))
  query.bbox = parseBbox(get('bbox'))
  const language = get('language').trim()
  query.language = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language) ? language : ''
  query.types = [...new Set(get('types').split(',').map(t => t.trim()).filter(t => (PLAYGROUND_TYPES as readonly string[]).includes(t)))]
  query.limit = get('limit') ? clampLimit(get('limit'), limits.maxLimit) : null
  return query
}

/** `Server-Timing` as stages and milliseconds, in the order the server wrote them. */
export function parseServerTiming(header: string | null | undefined): Array<{ name: string, ms: number }> {
  if (!header)
    return []
  return header.split(',').map((part) => {
    const [name, ...attrs] = part.trim().split(';').map(s => s.trim())
    const dur = attrs.find(a => a.startsWith('dur='))
    return { name: name ?? '', ms: dur ? Number(dur.slice(4)) : Number.NaN }
  }).filter(t => t.name && Number.isFinite(t.ms))
}

/**
 * One result's ranking breakdown, as the playground endpoint returns it in
 * `debug` (app/Search/rank.ts `ScoreParts`, joined to the result by its public
 * id). The optional fields are the inspector's full explanation; it shows
 * whichever the answer carries.
 */
export interface DebugEntry {
  /** The result's `properties.id`. */
  id: string
  /** Text-match band, 0 to `buckets - 1`. */
  bucket: number
  /** `bucket * 2`, plus one for a street (a street sits above a place in one band). */
  tier: number
  /** House-number hit: 1 exact, 0.6 interpolated, 0 none. */
  number: number
  /** Closeness to the proximity point, 0 to 1. */
  distance: number
  /** Importance share, 0 to 1 (log-scaled). */
  importance: number
  /** Weighted blend of the shares that apply, 0 to 1. */
  blend: number
  relevance?: number
  kind?: string
  text?: { score: number, typos?: number, droppedTokens?: number, fields?: string[] }
  distanceMeters?: number
  importanceRaw?: number
  resolution?: { numberHit: 'exact' | 'interpolated' | 'none', confidence?: string, accuracy?: string, houseNumber?: string }
  /** How far the result agrees with the query's words: its name as a phrase, its own locality named (0..1). */
  agreement?: number
  /** The weights that applied to this result (a share is left out without a number, proximity or query text). */
  shares?: Array<{ part: 'number' | 'distance' | 'importance' | 'agreement', weight: number }>
  hypothesis?: { index: number, reason: string, country: string, source?: string, houseNumber?: string, postcode?: string, unit?: string }
}

export interface PlaygroundResult {
  text?: string
  relevance?: number
  center?: LatLng
  placeType?: string
  properties?: Record<string, unknown> & { id?: string }
}

/** The relevance rank.ts gives these parts: the tier, then the blend inside it. */
export function expectedRelevance(entry: Pick<DebugEntry, 'tier' | 'blend'>, buckets: number): number {
  return (entry.tier + Math.min(entry.blend, 0.999999)) / (buckets * 2)
}

/** The blend the shares add up to, when the answer says which applied. */
export function blendFromShares(entry: DebugEntry): number | null {
  if (!entry.shares?.length)
    return null
  const total = entry.shares.reduce((s, x) => s + x.weight, 0)
  return total > 0 ? entry.shares.reduce((s, x) => s + x.weight * (entry[x.part] ?? 0), 0) / total : 0
}

export function debugFor(result: PlaygroundResult | null | undefined, entries: readonly DebugEntry[]): DebugEntry | undefined {
  const id = result?.properties?.id
  return id ? entries.find(e => e.id === id) : undefined
}

export interface RankingCheck {
  /** Every result has parts, and they give its relevance and its place. */
  consistent: boolean
  problems: string[]
}

const EPSILON = 1e-9

/**
 * Whether the inspector's parts explain the returned order: each result's
 * relevance is what its tier and blend give, the shares add up to the blend,
 * and no result sits above one with a higher tier, or a higher blend in the
 * same tier.
 */
export function checkRanking(results: readonly PlaygroundResult[], entries: readonly DebugEntry[], buckets: number): RankingCheck {
  const problems: string[] = []
  let previous: DebugEntry | undefined
  results.forEach((result, i) => {
    const label = `#${i + 1}`
    const entry = debugFor(result, entries)
    if (!entry) {
      problems.push(`${label} has no score parts`)
      return
    }
    if (entry.tier !== entry.bucket * 2 && entry.tier !== entry.bucket * 2 + 1)
      problems.push(`${label}: tier ${entry.tier} is not bucket ${entry.bucket} doubled`)
    const shares = blendFromShares(entry)
    if (shares !== null && Math.abs(shares - entry.blend) > EPSILON)
      problems.push(`${label}: shares add up to ${shares}, not the blend ${entry.blend}`)
    const relevance = expectedRelevance(entry, buckets)
    if (typeof result.relevance === 'number' && Math.abs(relevance - result.relevance) > EPSILON)
      problems.push(`${label}: tier and blend give ${relevance}, the result says ${result.relevance}`)
    if (previous && (entry.tier > previous.tier || (entry.tier === previous.tier && entry.blend > previous.blend + EPSILON)))
      problems.push(`${label} outranks the result above it`)
    previous = entry
  })
  return { consistent: problems.length === 0, problems }
}
