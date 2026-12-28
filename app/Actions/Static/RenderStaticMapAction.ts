import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { staticMap } from '../../Static/cache'
import { parseMarkers, parsePaths, parsePositionSpec, parseSizeSpec } from '../../Static/Renderer'
import { invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/static/{style}/{position}/{size}` (#165): server-side static map
 * images as PNG, drawn from the planet tiles in the light or dark style, with
 * markers, paths, auto-fit, `@2x` and the data's credit. Answers 503, which
 * bills nothing, when the tiles cannot be read.
 */
export default new Action({
  name: 'RenderStaticMapAction',
  description: 'Render a static PNG map image with optional markers and paths',
  method: 'GET',

  responses: {
    200: { description: 'PNG map image (`image/png`)' },
    ...problemResponses('invalid_parameter', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const styleRaw = String(request.getParam?.('style') ?? '').trim().toLowerCase()
      if (styleRaw !== 'light' && styleRaw !== 'dark')
        throw invalidParameter('style', 'style must be "light" or "dark"')

      let posRaw: string
      try {
        posRaw = decodeURIComponent(String(request.getParam?.('position') ?? ''))
      }
      catch {
        throw invalidParameter('position', 'position contains malformed percent-encoding')
      }
      const pos = parsePositionSpec(posRaw)
      if (!pos)
        throw invalidParameter('position', 'position must be "lng,lat,zoom" or "auto"')

      // The SDK escapes the `@` of `@2x`, and leaves `.png` off.
      let sizeRaw: string
      try {
        sizeRaw = decodeURIComponent(String(request.getParam?.('size') ?? ''))
      }
      catch {
        throw invalidParameter('size', 'size contains malformed percent-encoding')
      }
      const staticCfg = config.mapshq.static
      const size = parseSizeSpec(sizeRaw, staticCfg.maxWidth, staticCfg.maxHeight)
      if (!size)
        throw invalidParameter('size', `size must be {width}x{height}[@2x][.png] within 64..${staticCfg.maxWidth}x${staticCfg.maxHeight}`)

      const url = new URL(request.url, 'http://localhost')
      const markerParams = url.searchParams.getAll('marker').flatMap(v => v.split('|'))
      const pathParams = url.searchParams.getAll('path')
      const markers = parseMarkers(markerParams)
      const paths = parsePaths(pathParams)

      if (markers.length + paths.length > staticCfg.maxOverlays)
        throw invalidParameter('marker', `At most ${staticCfg.maxOverlays} overlays allowed per static map`)
      if (pos.auto && markers.length === 0 && paths.length === 0)
        throw invalidParameter('position', 'position=auto requires at least one marker or path')

      const started = performance.now()
      const { map: rendered, cache } = await staticMap({
        style: styleRaw,
        ...(pos.auto ? {} : { center: { lng: pos.lng, lat: pos.lat }, zoom: pos.zoom }),
        width: size.width,
        height: size.height,
        pixelRatio: size.pixelRatio,
        markers,
        paths,
      })
      const timing = `static;desc=${cache};dur=${(performance.now() - started).toFixed(1)}`

      if (request.headers.get('if-none-match') === rendered.etag) {
        return new Response(null, {
          status: 304,
          headers: {
            'ETag': rendered.etag,
            'Cache-Control': 'public, max-age=86400',
            'Server-Timing': timing,
          },
        })
      }

      return new Response(new Uint8Array(rendered.png), {
        status: 200,
        headers: {
          'Content-Type': 'image/png',
          'Content-Length': String(rendered.png.byteLength),
          'Cache-Control': 'public, max-age=86400',
          'ETag': rendered.etag,
          'Server-Timing': timing,
          'X-MapsHQ-Attribution': 'MapsHQ, OpenMapTiles, OpenStreetMap contributors',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
