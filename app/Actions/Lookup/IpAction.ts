import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { ipLookup, isPrivateOrReservedIp, parseIp, resolveCallerIp } from '../../Search/Lookup/IpLookup'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/ip` and `GET /v1/ip/{address}` (#157, ADR 0010): approximate
 * country, region, city and coordinate for a public IPv4 or IPv6 address.
 *
 * Private, loopback, link-local, multicast and reserved addresses are rejected
 * with 400 `invalid_parameter`. `accuracy_radius_km` comes strictly from the
 * source dataset (`null` for DB-IP Lite, which publishes no per-record radius).
 */
export default new Action({
  name: 'IpAction',
  description: 'Approximate geographic location for a public IPv4 or IPv6 address',
  method: 'GET',

  responses: {
    200: { description: '`{ ip, country, region, city, location, accuracy_radius_km, source, attribution }`' },
    ...problemResponses('invalid_parameter', 'not_found', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-Ip-Release': { description: 'The IP geolocation database release that answered, such as 2026-12' },
  },

  async handle(request) {
    try {
      const paramAddr = request.getParam?.('address')
      const raw = typeof paramAddr === 'string' && paramAddr.trim()
        ? decodeURIComponent(paramAddr.trim())
        : resolveCallerIp(request.headers)
      if (!raw)
        throw invalidParameter('address', 'No IP address supplied and caller IP could not be determined from request headers')

      const parsed = parseIp(raw)
      if (!parsed)
        throw invalidParameter('address', `"${raw}" is not a valid IPv4 or IPv6 address`)
      if (isPrivateOrReservedIp(parsed))
        throw invalidParameter('address', `IP address ${parsed.normalized} is in a private or reserved range and cannot be geolocated`)

      const reader = ipLookup()
      if (!reader)
        throw new ApiError('unavailable', 'IP geolocation database is not loaded on this server', { retryAfter: 300 })

      const hit = reader.lookupParsed(parsed)
      if (!hit)
        throw new ApiError('not_found', `No geographic range found for ${parsed.normalized}`)

      return new Response(JSON.stringify(hit), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': paramAddr ? 'private, max-age=3600' : 'private, no-store',
          'X-MapsHQ-Ip-Release': reader.version,
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
