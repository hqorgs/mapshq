import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { postcodeLevel } from '../../Data/Postcodes'
import type { MapsKeyContext } from '../../Support/mapsKeyContext'
import { findPostcode, findPostcodeAddresses, readPostcode } from '../../Search/postcodes'
import { suggestDeps } from '../../Search/runtime'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/postcodes/{country}/{code}` (#156): one postcode, written with or
 * without its space and in any case, with its canonical form, centre, extent,
 * the localities it covers and the region above it. A full unit postcode
 * (UK, Canada, Netherlands, Ireland, Portugal) comes from Tier 2; an area
 * (`SW1A`, `75008`) from its Tier 1 document. Coverage per country:
 * docs/api/postcodes.md.
 *
 * `include=addresses` adds the addresses on a unit postcode, a page at a
 * time (`limit`, at most the plan's `postcodeAddresses`; `offset`).
 */

/** The page size when `limit` is not given, capped by the plan. */
const DEFAULT_ADDRESS_PAGE = 25

function pageNumber(raw: unknown, name: string, min: number, max: number): number | undefined {
  const text = String(raw ?? '').trim()
  if (!text) return undefined
  if (!/^\d{1,7}$/.test(text) || Number(text) < min || Number(text) > max)
    throw invalidParameter(name, `${name} must be an integer from ${min} to ${max}`)
  return Number(text)
}
export default new Action({
  name: 'PostcodeAction',
  description: 'Look up one postcode: canonical form, centre, extent, localities and region',
  method: 'GET',

  responses: {
    200: { description: '`{ postcode: { id, code, country_code, level, area, center, bbox, addresses, localities, hierarchy, source }, addresses?: { total, offset, limit, results }, attribution }`' },
    ...problemResponses('invalid_parameter', 'not_found', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const country = String(request.getParam('country') ?? '').toUpperCase()
      let raw: string
      try {
        raw = decodeURIComponent(String(request.getParam('code') ?? ''))
      }
      catch {
        throw invalidParameter('code', 'code contains malformed percent-encoding')
      }
      if (!/^[A-Z]{2}$/.test(country) || !(config.mapshq.countries as readonly string[]).includes(country))
        throw new ApiError('invalid_parameter', `country must be the ISO code of a covered country, got ${JSON.stringify(country.slice(0, 8))}`, { param: 'country' })
      if (postcodeLevel(country) === 'none')
        throw new ApiError('not_found', `MapsHQ has no postcode data for ${country}`)
      const includes = String(request.get('include') ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
      for (const name of includes) {
        if (name !== 'addresses') throw invalidParameter('include', 'include must be `addresses`')
      }
      const withAddresses = includes.includes('addresses')
      const maxPage = (request as { _maps?: MapsKeyContext })._maps?.entitlements.postcodeAddresses ?? DEFAULT_ADDRESS_PAGE
      const limit = pageNumber(request.get('limit'), 'limit', 1, maxPage) ?? Math.min(DEFAULT_ADDRESS_PAGE, maxPage)
      const offset = pageNumber(request.get('offset'), 'offset', 0, 1_000_000) ?? 0
      if (!withAddresses && (request.get('limit') || request.get('offset')))
        throw invalidParameter(request.get('limit') ? 'limit' : 'offset', 'limit and offset page the address list: they need include=addresses')
      const input = readPostcode(country, raw)
      if (!input)
        throw new ApiError('invalid_parameter', `${JSON.stringify(raw.slice(0, 20))} is not a postcode of ${country}`, { param: 'code' })
      const deps = await suggestDeps()
      const record = await findPostcode(input, deps)
      if (!record)
        throw new ApiError('not_found', `No postcode ${raw.slice(0, 20)} in ${country} in the current data`)
      const hierarchy = [
        ...(record.localities[0] ? [{ type: 'locality', name: record.localities[0] }] : []),
        ...(record.region ? [{ type: 'region', name: record.region }] : []),
        { type: 'country', code: record.country.toLowerCase() },
      ]
      let addresses: Awaited<ReturnType<typeof findPostcodeAddresses>> = null
      if (withAddresses) {
        if (record.level !== 'unit')
          throw invalidParameter('include', `include=addresses lists the addresses on a full unit postcode; ${record.postcode} is an area`)
        addresses = await findPostcodeAddresses(record, deps, { limit, offset })
        if (!addresses)
          throw invalidParameter('include', `The current data keeps no address lists for ${country} postcodes`)
      }
      const sources = new Set([record.source, ...(addresses?.results.map(r => String(r.properties?.source ?? '')).filter(Boolean) ?? [])])
      const body = {
        postcode: {
          id: record.id,
          code: record.postcode,
          country_code: record.country.toLowerCase(),
          level: record.level,
          area: record.area,
          center: record.center,
          bbox: record.bbox,
          addresses: record.addresses,
          localities: record.localities,
          hierarchy,
          source: record.source,
        },
        ...(addresses ? { addresses } : {}),
        attribution: deps.attribution([...sources]),
      }
      const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=300' })
      if (deps.release) headers.set('X-MapsHQ-Release', deps.release)
      return new Response(JSON.stringify(body), { status: 200, headers })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
