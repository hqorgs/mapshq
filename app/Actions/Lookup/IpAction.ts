import type { IpDatasetSlug } from '../../Data/Ip/datasets'
import type { IpHit } from '../../Search/Lookup/IpLookup'
import type { IpAddress } from '../../Support/ipAddress'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { clientAddress, getTraceId } from '@stacksjs/router'
import { IP_DATASETS, ipAttribution } from '../../Data/Ip/datasets'
import { ipLookup } from '../../Search/Lookup/IpLookup'
import { timezoneLookup } from '../../Search/Lookup/TimezoneLookup'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { formatIp, locatable, parseIp, specialPurpose } from '../../Support/ipAddress'

let regionNames: Intl.DisplayNames | undefined

/** The English name of an ISO 3166-1 alpha-2 code, or the code when it has none. */
function countryName(code: string): string {
  regionNames ??= new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' })
  try {
    return regionNames.of(code) ?? code
  }
  catch {
    return code
  }
}

/** The address a request asks about: the path's, or the caller's own. */
function requestedAddress(raw: string | null, caller: string | null): IpAddress {
  if (raw !== null) {
    let text = raw
    try {
      text = decodeURIComponent(raw)
    }
    catch {
      throw invalidParameter('address', 'address is not a valid IPv4 or IPv6 address')
    }
    const ip = parseIp(text)
    if (!ip)
      throw invalidParameter('address', 'address is not a valid IPv4 or IPv6 address')
    return ip
  }
  const ip = caller ? parseIp(caller) : null
  if (!ip)
    throw new ApiError('unprocessable', 'The address this request came from could not be determined; ask about an address with GET /v1/ip/{address}')
  return ip
}

/** The JSON answer for an address (docs/api/ip.md). */
export function ipAnswer(ip: IpAddress, target: IpAddress, hit: IpHit, release: string): Record<string, unknown> {
  const { location, network } = hit
  const city = location?.city ? 'city' : null
  const point = location && location.lat !== null && location.lng !== null ? { lat: location.lat, lng: location.lng } : null
  // A zone only for a city: a country-level point is the capital's, which can be zones away.
  const timezone = city && point ? (timezoneLookup()?.lookup(point.lat, point.lng)?.timezone ?? null) : null
  const datasets: Array<{ dataset: IpDatasetSlug, layer: 'location' | 'network' }> = []
  if (location)
    datasets.push({ dataset: location.dataset, layer: 'location' })
  if (network)
    datasets.push({ dataset: network.dataset, layer: 'network' })
  return {
    ip: formatIp(ip),
    version: ip.family,
    // An IPv6 address carrying an IPv4 one (mapped, NAT64, 6to4) is located as the IPv4 address.
    ...(target.family !== ip.family ? { located_as: formatIp(target) } : {}),
    country: location ? { code: location.country, name: countryName(location.country) } : null,
    region: location?.region ?? null,
    city: location?.city ?? null,
    postcode: location?.postcode ?? null,
    location: point,
    precision: city ?? (location ? 'country' : null),
    timezone,
    asn: network ? { number: network.asn, name: network.name } : null,
    sources: datasets.map(({ dataset, layer }) => ({ dataset, layer, license: IP_DATASETS[dataset].licenseSpdx })),
    attribution: ipAttribution(datasets.map(d => d.dataset)),
    release,
  }
}

/**
 * `GET /v1/ip` and `GET /v1/ip/{address}` (#157): where an IPv4 or IPv6
 * address is (country, region, city, postcode, an approximate point, the
 * timezone there) and the network that announces it (its AS number and
 * name). Without an address, the address the request came from.
 *
 * Answers come from the IP database (`RefreshIpDatabaseJob`): IP2Location
 * LITE DB11 and ASN LITE, with DB-IP Lite filling what they leave out, each
 * answer crediting the datasets it was read from. Addresses that are not on
 * the public internet (private, loopback, documentation, multicast…) are
 * refused with `reserved_address` and cost nothing. Available on plans with
 * the `ipGeolocation` feature (docs/api/ip.md).
 */
export default new Action({
  name: 'IpAction',
  description: 'Where an IP address is, and the network that announces it',
  method: 'GET',

  responses: {
    200: { description: '`{ ip, version, country, region, city, postcode, location, precision, timezone, asn, sources, attribution, release }`' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'not_found', 'reserved_address', 'unprocessable', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-IP-Release': { description: 'The IP database release that answered, such as 202612-20261201' },
  },

  async handle(request) {
    try {
      const raw = request.getParam('address')
      const explicit = raw !== undefined && raw !== null && String(raw) !== ''
      const ip = requestedAddress(explicit ? String(raw) : null, clientAddress(request as unknown as Request))
      const target = locatable(ip)
      const reserved = specialPurpose(target)
      if (reserved)
        throw new ApiError('reserved_address', `${formatIp(ip)} is not on the public internet (${reserved}), so it has no location`)

      const lookup = ipLookup()
      if (!lookup)
        throw new ApiError('unavailable', 'No IP database is installed yet', { retryAfter: 300 })
      const hit = lookup.lookup(target)
      if (!hit.location && !hit.network)
        throw new ApiError('not_found', `There is no location or network data for ${formatIp(ip)}`)

      return new Response(JSON.stringify(ipAnswer(ip, target, hit, lookup.info.release)), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          // The caller's own answer follows its address, which can change at any moment.
          'Cache-Control': explicit ? `private, max-age=${Number(config.mapshq.ip.maxAgeSeconds)}` : 'private, no-store',
          'X-MapsHQ-IP-Release': lookup.info.release,
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
