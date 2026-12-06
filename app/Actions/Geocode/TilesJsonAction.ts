import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { creditLine, groupByCountry } from '../../Search/attribution'
import { activeRelease, sourceCredits } from '../../Search/runtime'
import { problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/tiles.json` (ADR 0004): TileJSON 3.0.0 descriptor pointing clients
 * at the existing MapsHQ vector tile service (`tiles.mapshq.org`).
 *
 * MapsHQ never copies tiles into the API app; this endpoint authenticates keys
 * with the `tiles` scope and hands out the canonical TileJSON metadata and
 * attribution for the active release.
 */
export default new Action({
  name: 'TilesJsonAction',
  description: 'TileJSON 3.0.0 metadata for MapsHQ vector tiles',
  method: 'GET',

  responses: {
    200: { description: 'TileJSON 3.0.0 descriptor' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
    ...problemResponses('unavailable', 'internal_error'),
  },
  responseHeaders: {
    'ETag': { description: 'Validator over the TileJSON document' },
    'X-MapsHQ-Release': { description: 'The active data release' },
  },

  async handle(request) {
    try {
      const baseUrl = String(config.mapshq.tiles.baseUrl || 'https://tiles.mapshq.org').replace(/\/+$/, '')
      const release = activeRelease()
      const credits = await sourceCredits()
      const present = release?.sources ?? new Set<string>()
      const grouped = groupByCountry(credits.values(), { present, ...(release?.dates ? { dates: release.dates } : {}) })
      const attribution = creditLine(grouped.flatMap(c => c.sources.map(s => s.slug)), credits, release?.dates) || '© OpenStreetMap contributors'

      const tilejson = {
        tilejson: '3.0.0',
        name: 'MapsHQ',
        description: 'MapsHQ global vector tiles',
        scheme: 'xyz',
        tiles: [`${baseUrl}/{z}/{x}/{y}.mvt`],
        minzoom: 0,
        maxzoom: 14,
        bounds: [-180, -85.05112878, 180, 85.05112878],
        center: [0, 20, 2],
        attribution,
        vector_layers: [
          { id: 'water', fields: { class: 'String' }, minzoom: 0, maxzoom: 14 },
          { id: 'landuse', fields: { class: 'String' }, minzoom: 4, maxzoom: 14 },
          { id: 'building', fields: { render_height: 'Number' }, minzoom: 12, maxzoom: 14 },
          { id: 'transportation', fields: { class: 'String' }, minzoom: 4, maxzoom: 14 },
          { id: 'boundary', fields: { admin_level: 'Number' }, minzoom: 0, maxzoom: 14 },
          { id: 'place', fields: { name: 'String', class: 'String' }, minzoom: 0, maxzoom: 14 },
        ],
      }

      const body = JSON.stringify(tilejson)
      const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
      const headers = new Headers({
        'Content-Type': 'application/json',
        'Cache-Control': 'private, max-age=3600',
        'ETag': etag,
        'Vary': 'Accept-Encoding',
      })
      if (release)
        headers.set('X-MapsHQ-Release', release.id)
      const inm = request.headers.get('if-none-match')
      if (inm) {
        const matched = inm.trim() === '*' || inm.split(',').some(tag => tag.trim().replace(/^W\//i, '') === etag)
        if (matched)
          return new Response(null, { status: 304, headers })
      }
      return new Response(body, { status: 200, headers })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
