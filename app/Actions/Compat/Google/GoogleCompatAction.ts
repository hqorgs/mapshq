import type { MapsKeyContext } from '../../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { ApiError, invalidParameter, problemResponse } from '../../../Support/ApiError'
import { mapGoogleAutocompleteParams, toGoogleAutocompleteResponse, toGooglePlaceDetailsResponse } from '../../../Support/Compat/google'
import RetrieveAction from '../../Geocode/RetrieveAction'
import SuggestAction from '../../Geocode/SuggestAction'

/**
 * Google Places Autocomplete & Place Details compatibility handler (#191):
 * translates `/compat/google/maps/api/place/autocomplete/json` and
 * `/compat/google/maps/api/place/details/json` onto native MapsHQ `/v1/suggest`
 * and `/v1/retrieve/{id}` while billing predictions + details as one session.
 */
export default new Action({
  name: 'GoogleCompatAction',
  description: 'Google Places Autocomplete & Place Details compatibility layer over MapsHQ v1',
  method: 'GET',

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const url = new URL(request.url)
      const path = url.pathname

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

      if (path.endsWith('/autocomplete/json')) {
        const params = mapGoogleAutocompleteParams(url.searchParams)
        const proxy = makeProxyRequest(params)
        const res = await SuggestAction.handle(proxy as never) as Response
        ;(request as { _billable?: unknown })._billable = proxy._billable
        if (!res.ok) return res
        const body = await res.json() as { results?: Array<Record<string, unknown>>, attribution?: string }
        return new Response(JSON.stringify(toGoogleAutocompleteResponse(body)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (path.endsWith('/details/json')) {
        const placeId = String(url.searchParams.get('place_id') ?? '').trim()
        if (!placeId)
          throw invalidParameter('place_id', 'place_id is required')
        const params = new URLSearchParams()
        const st = url.searchParams.get('sessiontoken') ?? url.searchParams.get('session_token')
        if (st) params.set('session_token', st)
        const lang = url.searchParams.get('language')
        if (lang) params.set('language', lang)
        const proxy = makeProxyRequest(params, placeId)
        const res = await RetrieveAction.handle(proxy as never) as Response
        ;(request as { _billable?: unknown })._billable = proxy._billable
        if (res.status === 404) {
          return new Response(JSON.stringify(toGooglePlaceDetailsResponse(null)), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          })
        }
        if (!res.ok) return res
        const body = await res.json() as { result?: Record<string, unknown>, attribution?: string }
        return new Response(JSON.stringify(toGooglePlaceDetailsResponse(body.result, body.attribution)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      throw new ApiError('not_found', `Unsupported Google compat endpoint: ${path}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
