import type { MapsKeyContext } from '../../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../../Billing/policy'
import { asksForPois, poiEntitled } from '../../../Search/poiAccess'
import { ApiError, invalidParameter, problemResponse } from '../../../Support/ApiError'
import { mapMapboxDirectionsProfile, mapMapboxParams, parseMapboxDirectionsCoordinates, toMapboxDirectionsResponse, toMapboxFeatureCollection, toMapboxSuggestResponse } from '../../../Support/Compat/mapbox'
import RetrieveAction from '../../Geocode/RetrieveAction'
import ReverseAction from '../../Geocode/ReverseAction'
import SearchAction from '../../Geocode/SearchAction'
import SuggestAction from '../../Geocode/SuggestAction'
import DirectionsAction from '../../Routing/DirectionsAction'

/**
 * Mapbox Search Box v1 & Directions v5 compatibility handler (#190):
 * translates `suggest`, `retrieve/{id}`, `forward`, `reverse`, and
 * `directions/v5/mapbox/{profile}/{coordinates}` onto MapsHQ's native v1 actions
 * and preserves billing/session and entitlement semantics.
 */
export default new Action({
  name: 'MapboxCompatAction',
  description: 'Mapbox Search Box v1 and Directions v5 compatibility layer over MapsHQ v1',
  method: 'GET',

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const url = new URL(request.url)
      const path = url.pathname
      const idParam = String(request.getParam?.('id') ?? '').trim()

      const checkPois = (params: URLSearchParams) => {
        if (config.mapshq.poi.enabled && asksForPois(params.get('types'), params.get('categories')) && !poiEntitled(maps.entitlements))
          throw new ApiError('plan_not_entitled', `The ${maps.entitlements.plan} plan does not include points of interest; they are available on paid plans`, { upgradeUrl: upgradeUrl() })
      }

      const makeProxyRequest = (params: URLSearchParams, routeParamId?: string) => {
        const proxyUrl = new URL(url.toString())
        proxyUrl.search = params.toString()
        const req = new Request(proxyUrl.toString(), { method: 'GET', headers: request.headers }) as Request & {
          _maps?: MapsKeyContext
          _billable?: unknown
          get: (k: string) => string | null
          getParam: (k: string) => string | undefined
        }
        req._maps = maps
        req.get = (k: string) => params.get(k)
        req.getParam = (k: string) => (k === 'id' ? routeParamId : undefined)
        return req
      }

      if (path.endsWith('/suggest')) {
        const params = mapMapboxParams(url.searchParams, 'suggest')
        checkPois(params)
        const proxy = makeProxyRequest(params)
        const res = await SuggestAction.handle(proxy as never) as Response
        ;(request as { _billable?: unknown })._billable = proxy._billable
        if (!res.ok) return res
        const body = await res.json() as { results?: Array<Record<string, unknown>>, attribution?: string }
        return new Response(JSON.stringify(toMapboxSuggestResponse(body)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (path.includes('/retrieve/')) {
        let decodedId: string
        try {
          decodedId = decodeURIComponent(idParam)
        }
        catch {
          throw invalidParameter('id', 'id contains malformed percent-encoding')
        }
        if (config.mapshq.poi.enabled && decodedId.startsWith('mhq:poi:') && !poiEntitled(maps.entitlements))
          throw new ApiError('plan_not_entitled', `The ${maps.entitlements.plan} plan does not include points of interest; they are available on paid plans`, { upgradeUrl: upgradeUrl() })
        const params = new URLSearchParams()
        const st = url.searchParams.get('session_token')
        if (st) params.set('session_token', st)
        const lang = url.searchParams.get('language')
        if (lang) params.set('language', lang)
        const proxy = makeProxyRequest(params, decodedId)
        const res = await RetrieveAction.handle(proxy as never) as Response
        ;(request as { _billable?: unknown })._billable = proxy._billable
        if (!res.ok) return res
        const body = await res.json() as { results?: Array<Record<string, unknown>>, result?: Record<string, unknown>, attribution?: string }
        const features = body.results ?? (body.result ? [body.result] : [])
        return new Response(JSON.stringify(toMapboxFeatureCollection(features, body.attribution)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (path.endsWith('/forward')) {
        const params = mapMapboxParams(url.searchParams, 'forward')
        checkPois(params)
        const proxy = makeProxyRequest(params)
        const res = await SearchAction.handle(proxy as never) as Response
        if (!res.ok) return res
        const body = await res.json() as { results?: Array<Record<string, unknown>>, attribution?: string }
        return new Response(JSON.stringify(toMapboxFeatureCollection(body.results ?? [], body.attribution)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (path.endsWith('/reverse')) {
        const params = mapMapboxParams(url.searchParams, 'reverse')
        checkPois(params)
        const proxy = makeProxyRequest(params)
        const res = await ReverseAction.handle(proxy as never) as Response
        if (!res.ok) return res
        const body = await res.json() as { results?: Array<Record<string, unknown>>, attribution?: string }
        return new Response(JSON.stringify(toMapboxFeatureCollection(body.results ?? [], body.attribution)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (path.includes('/directions/v5/mapbox/')) {
        const rawProfile = String(request.getParam?.('profile') ?? '')
        const profile = mapMapboxDirectionsProfile(rawProfile)
        if (!profile)
          throw invalidParameter('profile', 'profile must be driving, driving-traffic, walking, or cycling')
        let rawCoords: string
        try {
          rawCoords = decodeURIComponent(String(request.getParam?.('coordinates') ?? ''))
        }
        catch {
          throw invalidParameter('coordinates', 'coordinates contains malformed percent-encoding')
        }
        const waypoints = parseMapboxDirectionsCoordinates(rawCoords)
        if (!waypoints)
          throw invalidParameter('coordinates', 'coordinates must be at least two semicolon-separated "lng,lat" pairs')
        const params = new URLSearchParams()
        params.set('profile', profile)
        params.set('waypoints', waypoints.map(w => `${w.lat},${w.lng}`).join(';'))
        const rawGeom = (url.searchParams.get('geometries') ?? 'geojson').trim().toLowerCase()
        params.set('geometries', rawGeom === 'polyline6' ? 'polyline6' : 'geojson')
        if (url.searchParams.get('alternatives'))
          params.set('alternatives', url.searchParams.get('alternatives')!)
        if (url.searchParams.get('language'))
          params.set('language', url.searchParams.get('language')!)
        const proxy = makeProxyRequest(params)
        const res = await DirectionsAction.handle(proxy as never) as Response
        if (!res.ok) return res
        const body = await res.json() as { routes?: Array<{ distance?: number, duration?: number, geometry?: unknown, steps?: unknown[], summary?: string }> }
        return new Response(JSON.stringify(toMapboxDirectionsResponse(body, waypoints)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      throw new ApiError('not_found', `Unsupported Mapbox compat endpoint: ${path}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
