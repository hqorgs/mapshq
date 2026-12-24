import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import { BUILTIN_STYLE_IDS, buildBuiltinStyle } from '../../Tiles/styles'

/**
 * `GET /api/playground/map` (#135): what a native map needs to draw MapsHQ's
 * own vector tiles, for a signed-in member. A native screen cannot run
 * ts-maps, and `/v1/styles` refuses a publishable key without a website's
 * origin, so Studio asks here with its session instead of holding a key.
 *
 * The key is the site's public one (`config.mapshq.demo`), the same the home
 * page shows, so nothing is given away and no team's key pays for the map.
 */
export default new Action({
  name: 'PlaygroundMapAction',
  description: 'The tiles, key and layers of the playground\'s native map',
  method: 'GET',

  responses: {
    200: { description: '`{ url, key, layers: { light, dark } }`: the TileJSON, the key its host wants, and each appearance\'s style layers' },
    ...problemResponses('unavailable', 'internal_error'),
  },

  handle() {
    try {
      const key = String(config.mapshq.demo.key ?? '').trim()
      if (!key)
        throw new ApiError('unavailable', 'The map\'s key is not set up on this server')
      // A native map has one source, so its layers name none.
      const layers = Object.fromEntries(BUILTIN_STYLE_IDS.map((id) => {
        const document = buildBuiltinStyle(id).document as { layers: Array<Record<string, unknown>> }
        return [id, document.layers.map(layer => Object.fromEntries(Object.entries(layer).filter(([name]) => name !== 'source')))]
      }))
      return new Response(JSON.stringify({ url: `${config.mapshq.tiles.baseUrl}/tiles.json`, key, layers }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=3600' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
