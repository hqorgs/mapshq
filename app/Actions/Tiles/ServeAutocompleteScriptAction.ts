import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/autocomplete.js` and `GET /v1/autocomplete@{version}.js` (#131):
 * serve the zero-build hosted drop-in autocomplete bundle with long-lived
 * immutable caching on pinned versions and ETag/304 revalidation on latest.
 */
export default new Action({
  name: 'ServeAutocompleteScriptAction',
  description: 'Serve the hosted drop-in MapsHQ address autocomplete browser bundle',
  method: 'GET',

  responses: {
    200: { description: 'Minified browser JavaScript bundle' },
    304: { description: 'Not Modified (ETag matched)' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const rawVer = String(request.getParam?.('version') ?? '').trim()
      const cleanVer = rawVer.replace(/^v/i, '').replace(/\.js$/i, '')
      const fileName = cleanVer ? `autocomplete@${cleanVer}.js` : 'autocomplete.js'
      const filePath = join(process.cwd(), 'public/assets', fileName)
      if (!existsSync(filePath))
        throw new ApiError('not_found', `Autocomplete bundle "${fileName}" not found`)

      const bytes = new Uint8Array(readFileSync(filePath))
      const etag = `"${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}"`
      const cacheControl = cleanVer
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=300, must-revalidate'

      if (request.headers.get('if-none-match') === etag) {
        return new Response(null, {
          status: 304,
          headers: { 'ETag': etag, 'Cache-Control': cacheControl },
        })
      }

      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Content-Length': String(bytes.byteLength),
          'ETag': etag,
          'Cache-Control': cacheControl,
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
