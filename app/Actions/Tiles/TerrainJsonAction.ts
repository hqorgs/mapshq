import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/terrain.json` (#166, ADR 0007): TileJSON 3.0.0 descriptor for
 * MapsHQ's `raster-dem` terrain source (Copernicus DEM GLO-30 in Terrarium
 * encoding), keyed with the caller's publishable key just like `/v1/tiles.json`.
 */
export default new Action({
  name: 'TerrainJsonAction',
  description: 'TileJSON 3.0.0 descriptor for MapsHQ raster-dem terrain tiles',
  method: 'GET',

  responses: {
    200: { description: 'TileJSON 3.0.0 descriptor for the raster-dem terrain source' },
    304: { description: 'Not Modified (ETag matched)' },
    ...problemResponses('scope_not_allowed', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (maps?.key.kind !== 'publishable')
        throw new ApiError('scope_not_allowed', 'Terrain TileJSON takes a publishable key (mapshq_pk_…): its tile URLs carry the key')

      const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'
      const key = request.headers.get(header) || new URL(request.url).searchParams.get('key') || ''
      const cfg = config.mapshq.terrain
      const sep = cfg.tileUrlTemplate.includes('?') ? '&' : '?'
      const tileUrl = key ? `${cfg.tileUrlTemplate}${sep}key=${encodeURIComponent(key)}` : cfg.tileUrlTemplate

      const doc = {
        tilejson: '3.0.0',
        name: 'MapsHQ Terrain (Copernicus GLO-30)',
        description: 'Surface elevation model (DSM) encoded as Terrarium raster-dem PNG tiles',
        scheme: 'xyz',
        format: 'png',
        encoding: cfg.encoding,
        tileSize: cfg.tileSize,
        minzoom: cfg.minzoom,
        maxzoom: cfg.maxzoom,
        bounds: cfg.bounds,
        attribution: cfg.attribution,
        tiles: [tileUrl],
      }

      const body = JSON.stringify(doc)
      const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
      const headers = new Headers({
        'Content-Type': 'application/json',
        'Cache-Control': 'private, max-age=300',
        'ETag': etag,
        'Vary': 'Accept-Encoding',
      })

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
