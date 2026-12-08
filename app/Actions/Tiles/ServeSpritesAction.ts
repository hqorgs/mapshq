import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

const ALLOWED_FILES = new Set(['sprite.json', 'sprite.png', 'sprite@2x.json', 'sprite@2x.png'])

/**
 * `GET /v1/sprites/{version}/{file}` (#164): serves immutable 1x & 2x sprite
 * sheets (`sprite.json`, `sprite.png`, `sprite@2x.json`, `sprite@2x.png`)
 * with CORS headers for Mapbox/MapLibre/ts-maps clients.
 */
export default new Action({
  name: 'ServeSpritesAction',
  description: 'Serve versioned 1x/2x map icon sprite sheets and JSON indexes',
  method: 'GET',

  responses: {
    200: { description: 'PNG sprite image or JSON sprite index' },
    ...problemResponses('not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const version = String(request.getParam?.('version') ?? '').trim()
      const file = String(request.getParam?.('file') ?? '').trim()
      if (!/^[a-z0-9._-]{1,32}$/i.test(version) || !ALLOWED_FILES.has(file))
        throw new ApiError('not_found', `Sprite asset ${version}/${file} not found`)

      const fullPath = join(config.mapshq.styles.spritesDir, version, file)
      if (!existsSync(fullPath))
        throw new ApiError('not_found', `Sprite asset ${version}/${file} not found`)

      const data = new Uint8Array(readFileSync(fullPath))
      const etag = `"${new Bun.CryptoHasher('sha256').update(data).digest('hex').slice(0, 16)}"`
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': file.endsWith('.png') ? 'image/png' : 'application/json',
          'Content-Length': String(data.byteLength),
          'Cache-Control': 'public, max-age=31536000, immutable',
          'ETag': etag,
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Content-Length, ETag',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
