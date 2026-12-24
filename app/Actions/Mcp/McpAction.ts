import type { EndpointMeter } from '../../Billing/meter'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import type { BillableUnit } from '../../Search/Session'
import type { JsonRpcRequest } from '../../../packages/mcp/src/server'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { handleMcpRequest } from '../../../packages/mcp/src/server'
import { createClient } from '../../../packages/sdk/src/index'
import { hasFeature } from '../../Billing/entitlements'
import { upgradeUrl } from '../../Billing/policy'
import { asksForPois, poiEntitled } from '../../Search/poiAccess'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import BulkGeocodeAction from '../Geocode/BulkGeocodeAction'
import BulkVerifyAction from '../Geocode/BulkVerifyAction'
import RetrieveAction from '../Geocode/RetrieveAction'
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

interface McpToolPolicy {
  scope: string
  secretOnly?: boolean
  feature?: 'ipGeolocation'
  meter: EndpointMeter
}

const TOOL_POLICIES: Record<string, McpToolPolicy> = {
  geocode: { scope: 'geocode', meter: 'geocode_requests' },
  retrieve_place: { scope: 'geocode', meter: 'geocode_requests' },
  reverse_geocode: { scope: 'geocode', meter: 'reverse_requests' },
  suggest_addresses: { scope: 'geocode', meter: 'geocode_requests' },
  bulk_geocode: { scope: 'geocode', meter: 'geocode_requests' },
  verify_address: { scope: 'verify', secretOnly: true, meter: 'verify_requests' },
  bulk_verify: { scope: 'verify', secretOnly: true, meter: 'verify_requests' },
  directions: { scope: 'routing', meter: 'directions' },
  isochrone: { scope: 'routing', meter: 'isochrone_contours' },
  elevation: { scope: 'routing', meter: 'elevation' },
  lookup_timezone: { scope: 'geocode', meter: 'timezone_requests' },
  lookup_boundaries: { scope: 'geocode', meter: 'boundary_requests' },
  ip_geolocate: { scope: 'geocode', feature: 'ipGeolocation', meter: 'ip_requests' },
}

const NON_BILLABLE_RPC_METHODS = new Set([
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'resources/list',
  'prompts/list',
])

function keyHasScope(maps: MapsKeyContext, scope: string): boolean {
  return maps.key.scopes.includes('*') || maps.key.scopes.includes(scope)
}

/**
 * `POST /v1/mcp` (#189): hosted Streamable HTTP Model Context Protocol endpoint.
 * Authenticated via `mapsKey:geocode`, enforces per-tool scopes, plan
 * entitlements (POIs, IP geolocation, permanent geocoding), and accurate
 * per-endpoint metering; discovery RPC methods (`initialize`, `tools/list`,
 * `ping`) are never billed.
 */
export default new Action({
  name: 'McpAction',
  description: 'Hosted Model Context Protocol (MCP) JSON-RPC 2.0 endpoint for AI agents',
  method: 'POST',

  responses: {
    200: { description: 'MCP JSON-RPC 2.0 response' },
    202: { description: 'MCP notification accepted; no body' },
    ...problemResponses('missing_key', 'scope_not_allowed', 'plan_not_entitled', 'invalid_parameter', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const req = request as unknown as Request & {
        _maps?: MapsKeyContext
        _billable?: BillableUnit
        _billableMeter?: EndpointMeter
        _billableQuantity?: number
      }
      const maps = req._maps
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

      // Protocol handshake and tool discovery never consume billable quota.
      if (NON_BILLABLE_RPC_METHODS.has(rpc.method)) {
        req._billable = 'none'
      }
      else if (rpc.method === 'tools/call') {
        const toolName = String(rpc.params?.name ?? '')
        const toolArgs = (rpc.params?.arguments ?? {}) as Record<string, unknown>
        const policy = TOOL_POLICIES[toolName]
        if (policy) {
          if (policy.secretOnly && maps.key.kind !== 'secret') {
            req._billable = 'none'
            throw new ApiError('scope_not_allowed', `The "${toolName}" MCP tool requires a secret API key with the "${policy.scope}" scope`)
          }
          if (!keyHasScope(maps, policy.scope)) {
            req._billable = 'none'
            throw new ApiError('scope_not_allowed', `API key lacks the "${policy.scope}" scope required by the "${toolName}" MCP tool`)
          }
          if (policy.feature && !hasFeature(maps.entitlements, policy.feature)) {
            req._billable = 'none'
            throw new ApiError('plan_not_entitled', `The ${maps.entitlements.plan} plan does not include ${policy.feature}; upgrade for access`, { upgradeUrl: upgradeUrl() })
          }
          if (toolArgs.permanent === true || toolArgs.permanent === 'true') {
            if (!maps.entitlements.permanentGeocoding) {
              req._billable = 'none'
              throw new ApiError('plan_not_entitled', `The ${maps.entitlements.plan} plan does not include permanent geocoding; upgrade to store results indefinitely`, { upgradeUrl: upgradeUrl() })
            }
            req._billableMeter = 'geocode_permanent'
          }
          else {
            req._billableMeter = policy.meter
          }
          const requestsPoi = asksForPois(toolArgs.types, toolArgs.categories)
            || (toolName === 'retrieve_place' && String(toolArgs.id ?? '').trim().startsWith('mhq:poi:'))
            || (toolName === 'bulk_geocode' && Array.isArray(toolArgs.items) && toolArgs.items.some((item) => {
              if (!item || typeof item !== 'object') return false
              const rec = item as Record<string, unknown>
              return asksForPois(rec.types, rec.categories)
            }))
          if (config.mapshq.poi.enabled && requestsPoi && !poiEntitled(maps.entitlements)) {
            req._billable = 'none'
            throw new ApiError('plan_not_entitled', `The ${maps.entitlements.plan} plan does not include points of interest; they are available on paid plans`, { upgradeUrl: upgradeUrl() })
          }
        }
        else {
          // Unknown tool returns JSON-RPC -32601 without billing.
          req._billable = 'none'
        }
      }
      else {
        // Unknown JSON-RPC method returns -32601 without billing.
        req._billable = 'none'
      }

      // In-process Fetch adapter routing SDK tool calls directly to the native v1 Actions
      const inProcessFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        const url = new URL(urlStr)
        const syntheticReq = new Request(url.toString(), init) as Request & {
          _maps?: MapsKeyContext
          _billable?: BillableUnit
          _billableQuantity?: number
          get: (k: string) => string | null
          getParam: (k: string) => string | undefined
        }
        syntheticReq._maps = maps
        syntheticReq.get = (k: string) => url.searchParams.get(k)
        syntheticReq.getParam = () => undefined

        const forwardBilling = (res: Response): Response => {
          if (syntheticReq._billable === 'none') req._billable = 'none'
          if (typeof syntheticReq._billableQuantity === 'number')
            req._billableQuantity = syntheticReq._billableQuantity
          return res
        }

        if (url.pathname === '/v1/search')
          return forwardBilling(await SearchAction.handle(syntheticReq as never) as Response)
        if (url.pathname.startsWith('/v1/retrieve/')) {
          const placeId = decodeURIComponent(url.pathname.slice('/v1/retrieve/'.length))
          syntheticReq.getParam = (k: string) => (k === 'id' ? placeId : undefined)
          return forwardBilling(await RetrieveAction.handle(syntheticReq as never) as Response)
        }
        if (url.pathname === '/v1/reverse')
          return forwardBilling(await ReverseAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/suggest')
          return forwardBilling(await SuggestAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/verify')
          return forwardBilling(await VerifyAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/geocode/bulk')
          return forwardBilling(await BulkGeocodeAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/verify/bulk')
          return forwardBilling(await BulkVerifyAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/directions')
          return forwardBilling(await DirectionsAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/isochrone')
          return forwardBilling(await IsochroneAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/elevation')
          return forwardBilling(await ElevationAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/timezone')
          return forwardBilling(await TimezoneAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/boundaries')
          return forwardBilling(await BoundariesAction.handle(syntheticReq as never) as Response)
        if (url.pathname === '/v1/ip' || url.pathname.startsWith('/v1/ip/')) {
          const ipAddr = url.pathname.startsWith('/v1/ip/') ? decodeURIComponent(url.pathname.slice('/v1/ip/'.length)) : undefined
          syntheticReq.getParam = (k: string) => (k === 'address' ? ipAddr : undefined)
          return forwardBilling(await IpAction.handle(syntheticReq as never) as Response)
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
      // A notification has no answer: Streamable HTTP acknowledges it with an empty 202.
      if (!result) {
        req._billable = 'none'
        return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } })
      }
      // Failed JSON-RPC calls or tool errors are never billed.
      if (result.error || (result.result && typeof result.result === 'object' && (result.result as { isError?: boolean }).isError))
        req._billable = 'none'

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
