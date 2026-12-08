import type { JsonRpcRequest } from '../../../packages/mcp/src/server'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { handleMcpRequest } from '../../../packages/mcp/src/server'
import { createClient } from '../../../packages/sdk/src/index'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import ReverseAction from '../Geocode/ReverseAction'
import SearchAction from '../Geocode/SearchAction'
import SuggestAction from '../Geocode/SuggestAction'
import VerifyAction from '../Geocode/VerifyAction'
import BoundariesAction from '../Lookup/BoundariesAction'
import IpAction from '../Lookup/IpAction'
import TimezoneAction from '../Lookup/TimezoneAction'
import DirectionsAction from '../Routing/DirectionsAction'
import ElevationAction from '../Routing/ElevationAction'
import IsochroneAction from '../Routing/IsochroneAction'

/**
 * `POST /v1/mcp` (#189): hosted Streamable HTTP Model Context Protocol endpoint.
 * Authenticated via `mapsKey:geocode` and metered against the caller's key.
 * Dispatches tool calls directly to the native v1 Actions in-process.
 */
export default new Action({
  name: 'McpAction',
  description: 'Hosted Model Context Protocol (MCP) JSON-RPC 2.0 endpoint for AI agents',
  method: 'POST',

  responses: {
    200: { description: 'MCP JSON-RPC 2.0 response' },
    ...problemResponses('missing_key', 'invalid_parameter', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      let rpc: JsonRpcRequest
      try {
        const parsed = await request.json()
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new ApiError('unprocessable', 'MCP request body must be a JSON-RPC 2.0 object')
        rpc = parsed as JsonRpcRequest
      }
      catch (err) {
        if (err instanceof ApiError) throw err
        throw new ApiError('invalid_parameter', 'MCP request body must be valid JSON')
      }

      // In-process Fetch adapter routing SDK tool calls directly to the native v1 Actions
      const inProcessFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        const url = new URL(urlStr)
        const syntheticReq = new Request(url.toString(), init) as Request & {
          _maps?: MapsKeyContext
          get: (k: string) => string | null
          getParam: (k: string) => string | undefined
        }
        syntheticReq._maps = maps
        syntheticReq.get = (k: string) => url.searchParams.get(k)
        syntheticReq.getParam = () => undefined

        if (url.pathname === '/v1/search')
          return await SearchAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/reverse')
          return await ReverseAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/suggest')
          return await SuggestAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/verify')
          return await VerifyAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/directions')
          return await DirectionsAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/isochrone')
          return await IsochroneAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/elevation')
          return await ElevationAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/timezone')
          return await TimezoneAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/boundaries')
          return await BoundariesAction.handle(syntheticReq as never) as Response
        if (url.pathname === '/v1/ip' || url.pathname.startsWith('/v1/ip/')) {
          const ipAddr = url.pathname.startsWith('/v1/ip/') ? decodeURIComponent(url.pathname.slice('/v1/ip/'.length)) : undefined
          syntheticReq.getParam = (k: string) => (k === 'address' ? ipAddr : undefined)
          return await IpAction.handle(syntheticReq as never) as Response
        }
        return new Response(JSON.stringify({ code: 'not_found', detail: `Unsupported MCP subroute ${url.pathname}` }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as typeof fetch

      const sdk = createClient({
        key: 'internal-mcp-proxy',
        baseUrl: 'https://internal.mapshq.local',
        fetch: inProcessFetch,
        maxRetries: 0,
      })

      const result = await handleMcpRequest(rpc, sdk)
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
