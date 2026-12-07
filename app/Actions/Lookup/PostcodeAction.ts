import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { postcodeLevel } from '../../Data/Postcodes'
import { findPostcode, readPostcode } from '../../Search/postcodes'
import { suggestDeps } from '../../Search/runtime'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/postcodes/{country}/{code}` (#156): one postcode, written with or
 * without its space and in any case, with its canonical form, centre, extent,
 * the localities it covers and the region above it. A full unit postcode
 * (UK, Canada, Netherlands, Ireland, Portugal) comes from Tier 2; an area
 * (`SW1A`, `75008`) from its Tier 1 document. Coverage per country:
 * docs/api/postcodes.md.
 */
export default new Action({
  name: 'PostcodeAction',
  description: 'Look up one postcode: canonical form, centre, extent, localities and region',
  method: 'GET',

  responses: {
    200: { description: '`{ postcode: { id, code, country_code, level, area, center, bbox, addresses, localities, hierarchy, source }, attribution }`' },
    ...problemResponses('invalid_parameter', 'not_found', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const country = String(request.getParam('country') ?? '').toUpperCase()
      const raw = decodeURIComponent(String(request.getParam('code') ?? ''))
      if (!/^[A-Z]{2}$/.test(country) || !(config.mapshq.countries as readonly string[]).includes(country))
        throw new ApiError('invalid_parameter', `country must be the ISO code of a covered country, got ${JSON.stringify(country.slice(0, 8))}`, { param: 'country' })
      if (postcodeLevel(country) === 'none')
        throw new ApiError('not_found', `MapsHQ has no postcode data for ${country}`)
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
        attribution: deps.attribution([record.source]),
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
