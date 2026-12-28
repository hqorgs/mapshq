import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { composeFontstackRange, parseGlyphRange } from '../../Tiles/glyphs'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/fonts/{fontstack}/{range}` (#163): serves immutable SDF glyph PBF
 * ranges for single or comma-separated multi-font stacks with full CORS headers.
 */
export default new Action({
  name: 'ServeGlyphsAction',
  description: 'Serve Mapbox SDF glyph PBF ranges for a fontstack',
  method: 'GET',

  responses: {
    200: { description: 'application/x-protobuf Mapbox glyphs PBF' },
    ...problemResponses('invalid_parameter', 'not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      let rawFontstack: string
      let rawRange: string
      try {
        rawFontstack = decodeURIComponent(String(request.getParam?.('fontstack') ?? '')).trim()
      }
      catch {
        throw invalidParameter('fontstack', 'fontstack contains malformed percent-encoding')
      }
      try {
        rawRange = decodeURIComponent(String(request.getParam?.('range') ?? '')).trim()
      }
      catch {
        throw invalidParameter('range', 'range contains malformed percent-encoding')
      }
      if (!rawFontstack)
        throw invalidParameter('fontstack', 'fontstack is required')
      if (!rawRange.endsWith('.pbf'))
        throw new ApiError('not_found', `Glyph range "${rawRange}" not found`)

      const parsed = parseGlyphRange(rawRange)
      if (!parsed)
        throw invalidParameter('range', 'range must be a 256-codepoint block such as 0-255.pbf')

      const pbf = composeFontstackRange(rawFontstack, parsed.label, config.mapshq.styles.glyphsDir)
      if (!pbf)
        throw new ApiError('not_found', `Glyph range ${rawFontstack}/${parsed.label}.pbf not found`)

      const etag = `"${new Bun.CryptoHasher('sha256').update(pbf).digest('hex').slice(0, 16)}"`
      return new Response(new Uint8Array(pbf), {
        status: 200,
        headers: {
          'Content-Type': 'application/x-protobuf',
          'Content-Length': String(pbf.byteLength),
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
