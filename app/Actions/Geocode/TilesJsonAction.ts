import type { MapsKeyContext } from '../../Support/mapsKeyContext'
import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import { edgeTileJson } from '../../Tiles/tilejson'

/**
 * `GET /v1/tiles.json` (ADR 0004): the TileJSON for `tiles.mapshq.org` with
 * the caller's key on its tile URLs.
 *
 * The document is the tiles Worker's own (app/Tiles/tilejson.ts, #161): its
 * current archive, vector layers, and the MapsHQ name and attribution it
 * presents on that host pass through unchanged. Tiles are served to
 * publishable keys only, so a secret key is refused here as it is at the
 * edge: a TileJSON's tile URLs carry the key.
 */
export default new Action({
  name: 'TilesJsonAction',
  description: 'TileJSON 3.0.0 metadata for MapsHQ vector tiles',
  method: 'GET',

  responses: {
    200: { description: 'TileJSON 3.0.0 descriptor, as the tile service presents it, with the key on its tile URLs' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
    ...problemResponses('scope_not_allowed', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    ETag: { description: 'Validator over the TileJSON document' },
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (maps?.key.kind !== 'publishable')
        throw new ApiError('scope_not_allowed', 'TileJSON takes a publishable key (mapshq_pk_…): its tile URLs carry the key, and tiles are served to publishable keys only')
      const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'
      const key = request.headers.get(header) || new URL(request.url).searchParams.get('key') || ''

      const body = JSON.stringify(await edgeTileJson(key))
      const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
      const headers = new Headers({
        'Content-Type': 'application/json',
        // The document carries the caller's key, so no shared cache keeps it.
        'Cache-Control': 'private, max-age=60',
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
