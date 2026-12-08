import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { problemResponse, problemResponses } from '../../Support/ApiError'
import { tilesetOf } from '../../Tiles/tilejson'
import { parseTilequery, tilequery } from '../../Tiles/tilequery'

/**
 * `GET /v1/tilequery/{lng},{lat}` (#168): the map features at, or within
 * `radius` metres of, a point, read from the planet's vector tiles (the
 * OpenMapTiles schema: `water`, `transportation`, `building`, `landuse`,
 * `park`, `place`, `poi` and the rest; docs/api/tilequery.md).
 *
 * The answer is a GeoJSON FeatureCollection, nearest first. Each feature is
 * the point of the map feature nearest the query (the query point itself
 * inside a polygon) with the feature's tile properties and
 * `properties.tilequery: { distance, geometry, layer }`, and the collection
 * carries the data's credit as `attribution` (S43). Results reflect the
 * tiles' generalization at the zoom read, which the `X-MapsHQ-Tile-Zoom`
 * header states.
 */
export default new Action({
  name: 'TilequeryAction',
  description: 'The map features at or near a point, from the planet vector tiles',
  method: 'GET',

  responses: {
    200: { description: 'GeoJSON FeatureCollection of the nearest point of each feature, with `properties.tilequery` `{ distance, geometry, layer }`, nearest first, and `attribution`' },
    ...problemResponses('invalid_parameter', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-Tileset': { description: 'The planet build the tiles came from, such as planet/20261006' },
    'X-MapsHQ-Tile-Zoom': { description: 'The zoom the tiles were read at' },
  },

  async handle(request) {
    try {
      const parsed = parseTilequery(String(request.getParam('coordinates') ?? ''), name => request.get(name) as string | null | undefined)
      const { zoom, template, ...collection } = await tilequery(parsed)
      return new Response(JSON.stringify(collection), {
        status: 200,
        headers: {
          'Content-Type': 'application/geo+json',
          // Tiles change only with a planet build, at most weekly.
          'Cache-Control': 'private, max-age=300',
          'X-MapsHQ-Tileset': tilesetOf(template),
          'X-MapsHQ-Tile-Zoom': String(zoom),
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})

