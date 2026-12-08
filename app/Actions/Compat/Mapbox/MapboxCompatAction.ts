import type { MapsKeyContext } from '../../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { ApiError, problemResponse } from '../../../Support/ApiError'
import { mapMapboxParams, toMapboxFeatureCollection, toMapboxSuggestResponse } from '../../../Support/Compat/mapbox'
import RetrieveAction from '../../Geocode/RetrieveAction'
import ReverseAction from '../../Geocode/ReverseAction'
import SearchAction from '../../Geocode/SearchAction'
import SuggestAction from '../../Geocode/SuggestAction'

/**
 * Mapbox Search Box v1 compatibility handler (#190):
 * translates `suggest`, `retrieve/{id}`, `forward`, and `reverse` onto MapsHQ's
 * native v1 actions and preserves billing/session semantics.
 */
export default new Action({
  name: 'MapboxCompatAction',
  description: 'Mapbox Search Box API v1 compatibility layer over MapsHQ v1',
  method: 'GET',

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const url = new URL(request.url)
      const path = url.pathname
      const idParam = String(request.getParam?.('id') ?? '').trim()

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
        const params = new URLSearchParams()
        const st = url.searchParams.get('session_token')
        if (st) params.set('session_token', st)
        const lang = url.searchParams.get('language')
        if (lang) params.set('language', lang)
        const proxy = makeProxyRequest(params, decodeURIComponent(idParam))
        const res = await RetrieveAction.handle(proxy as never) as Response
        ;(request as { _billable?: unknown })._billable = proxy._billable
        if (!res.ok) return res
        const body = await res.json() as { result?: Record<string, unknown>, attribution?: string }
        return new Response(JSON.stringify(toMapboxFeatureCollection(body.result ? [body.result] : [], body.attribution)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (path.endsWith('/forward')) {
        const params = mapMapboxParams(url.searchParams, 'forward')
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
        const proxy = makeProxyRequest(params)
        const res = await ReverseAction.handle(proxy as never) as Response
        if (!res.ok) return res
        const body = await res.json() as { results?: Array<Record<string, unknown>>, attribution?: string }
        return new Response(JSON.stringify(toMapboxFeatureCollection(body.results ?? [], body.attribution)), {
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
