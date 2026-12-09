/**
 * Shared Playground request builder and ranking inspector helpers (#135).
 * Builds `/v1/suggest` and `/v1/retrieve/{id}` requests with session tokens,
 * generates copy-as-curl snippets, and extracts debug score parts.
 */

export const MAPSHQ_VECTOR_STYLE_URL = 'https://tiles.mapshq.org/style.json'

export interface PlaygroundQueryOptions {
  q: string
  sessionToken: string
  countries?: string
  proximity?: string
  language?: string
  limit?: number
  types?: string
  debug?: boolean
}

export interface PlaygroundSuggestionItem {
  id: string
  title: string
  subtitle?: string
  icon?: string
}

export interface RankingBreakdown {
  id: string
  label: string
  confidence: string
  textMatch: number | null
  distance: number | null
  importance: number | null
  houseNumber: number | null
  total: number | null
}

/** Formats `/v1/suggest` query parameters cleanly, omitting blank optional filters. */
export function buildSuggestQuery(opts: PlaygroundQueryOptions): Record<string, string | number | boolean> {
  const query: Record<string, string | number | boolean> = {
    q: opts.q.trim(),
    session_token: opts.sessionToken,
  }
  if (opts.countries?.trim())
    query.countries = opts.countries.trim().toUpperCase()
  if (opts.proximity?.trim())
    query.proximity = opts.proximity.trim()
  if (opts.language?.trim())
    query.language = opts.language.trim().toLowerCase()
  if (typeof opts.limit === 'number' && Number.isFinite(opts.limit) && opts.limit > 0)
    query.limit = Math.min(20, Math.max(1, Math.trunc(opts.limit)))
  if (opts.types?.trim())
    query.types = opts.types.trim().toLowerCase()
  if (opts.debug)
    query.debug = 1
  return query
}

/** Builds a relative path + query string for suggest. */
export function buildSuggestPath(opts: PlaygroundQueryOptions, endpoint = '/v1/suggest'): string {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(buildSuggestQuery(opts)))
    params.set(k, String(v))
  return `${endpoint}?${params.toString()}`
}

/** Builds a relative path + query string for retrieve, carrying the session token. */
export function buildRetrievePath(id: string, sessionToken: string, endpoint = '/v1/retrieve'): string {
  const params = new URLSearchParams({ session_token: sessionToken })
  return `${endpoint}/${encodeURIComponent(id)}?${params.toString()}`
}

/** Produces a copyable curl command for the current playground request. */
export function buildPlaygroundCurl(baseUrl: string, path: string, apiKeyPlaceholder = '$MAPSHQ_KEY'): string {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const url = `${cleanBase}${path.startsWith('/') ? path : `/${path}`}`
  const safeUrl = url.replace(/'/g, "'\\''")
  return `curl -H "X-MapsHQ-Key: ${apiKeyPlaceholder}" '${safeUrl}'`
}

/** Normalizes a GeoJSON feature or suggestion object into a ranking inspector row. */
export function extractRankingBreakdown(feature: Record<string, any>): RankingBreakdown {
  const props = (feature.properties ?? feature) as Record<string, any>
  const debug = (props.debug ?? props._debug ?? feature.debug ?? {}) as Record<string, any>
  const parts = (debug.parts ?? debug.scores ?? debug) as Record<string, any>
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null)
  return {
    id: String(feature.id ?? props.id ?? ''),
    label: String(props.full_address ?? props.label ?? props.name ?? feature.label ?? ''),
    confidence: String(props.confidence ?? debug.confidence ?? 'unknown'),
    textMatch: num(parts.text_match ?? parts.textMatch ?? parts.match),
    distance: num(parts.distance ?? parts.proximity),
    importance: num(parts.importance),
    houseNumber: num(parts.house_number ?? parts.houseNumber),
    total: num(debug.score ?? debug.total ?? parts.total),
  }
}

/** Maps raw suggest results into native TextInput popover items (`{ id, title, subtitle }`). */
export function toNativeSuggestions(features: readonly Record<string, any>[]): PlaygroundSuggestionItem[] {
  return features.map((f) => {
    const props = (f.properties ?? f) as Record<string, any>
    const id = String(f.id ?? props.id ?? '')
    const title = String(props.name ?? props.label ?? props.full_address ?? id)
    const subtitle = String(props.place_formatted ?? props.context_line ?? props.locality ?? props.country ?? '')
    return subtitle ? { id, title, subtitle } : { id, title }
  })
}
