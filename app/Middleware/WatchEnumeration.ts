import type { GeocodeEndpoint } from '../Security/enumeration'
import type { MapsKeyContext } from './RequireMapsKey'
import { log } from '@stacksjs/logging'
import { Middleware } from '@stacksjs/router'
import { INTERNAL_SCOPE } from '../Billing/meter'
import { featuresOf, recordQuery } from '../Security/enumeration'

interface WatchedRequest {
  url: string
  _maps?: MapsKeyContext
  _middlewareParams?: Record<string, unknown>
  _afterResponse?: Array<(outcome: { status: number, durationMs: number }) => void>
  _parsedSearchParams?: URLSearchParams
}

const ENDPOINTS = new Set<string>(['suggest', 'search', 'reverse', 'retrieve', 'postcode'])

function coordinate(params: URLSearchParams): { lat: number, lng: number } | null {
  const proximity = params.get('proximity')
  if (proximity) {
    const parts = proximity.split(',')
    if (parts.length === 2) {
      const point = { lat: Number(parts[0]), lng: Number(parts[1]) }
      if (Number.isFinite(point.lat) && Number.isFinite(point.lng))
        return point
    }
  }
  const lat = params.get('lat')
  const lng = params.get('lng')
  if (lat === null || lng === null)
    return null
  const point = { lat: Number(lat), lng: Number(lng) }
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) ? point : null
}

/**
 * The text a request asked for. A postcode lookup carries it in the path
 * (`/v1/postcodes/GB/SW1A2AA`), so a sweep through a country's postcodes
 * shows the same prefix and sequence signals a sweep through suggest does.
 */
function queryOf(endpoint: GeocodeEndpoint, url: URL, params: URLSearchParams): string | null {
  if (endpoint !== 'postcode')
    return params.get('q')
  const last = url.pathname.split('/').filter(Boolean).pop()
  if (!last)
    return null
  try {
    return decodeURIComponent(last)
  }
  catch {
    return last
  }
}

/**
 * Feeds enumeration detection (#67): `.middleware('enumeration:suggest')`
 * names the endpoint. Once a request has been answered successfully its
 * features (hashes and counts, never the query text: app/Security/enumeration.ts)
 * are counted against its key, off the request path. Internal keys are not
 * watched.
 */
export default new Middleware({
  name: 'WatchEnumeration',
  // After the key (1), the limiter (2) and metering (3).
  priority: 4,

  async handle(request) {
    const req = request as unknown as WatchedRequest
    const endpoint = String(req._middlewareParams?.enumeration ?? '') as GeocodeEndpoint
    if (!ENDPOINTS.has(endpoint))
      throw new Error(`WatchEnumeration: "enumeration:${endpoint}" names no endpoint; one of ${[...ENDPOINTS].join(', ')}`)
    const key = req._maps?.key
    if (!key || key.scopes.includes(INTERNAL_SCOPE))
      return
    ;(req._afterResponse ??= []).push(({ status }) => {
      if (status >= 400)
        return
      const url = new URL(req.url)
      const params = (req._parsedSearchParams ??= url.searchParams)
      const features = featuresOf({ endpoint, q: queryOf(endpoint, url, params), sessionToken: params.get('session_token'), proximity: coordinate(params) })
      recordQuery(key.id, features).catch((error: unknown) => log.warn(`[abuse] could not count a request for key ${key.id}: ${error instanceof Error ? error.message : String(error)}`))
    })
  },
})
