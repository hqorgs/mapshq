import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { existsSync } from 'node:fs'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { FileSource, PMTiles } from 'ts-maps/server'
import Tileset from '../../Models/Tileset'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

function originUrl(): string {
  const raw = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
}

/**
 * `GET /v1/tilesets/{id}/tiles.json` and `GET /v1/tilesets/{id}/v{version}/{z}/{x}/{y}` (#182):
 * serve versioned TileJSON and immutable MVT vector tiles from a customer PMTiles archive.
 */
export default new Action({
  name: 'TilesetTileJsonAction',
  description: 'Serve TileJSON or versioned MVT tiles for a customer tileset',
  method: 'GET',

  responses: {
    200: { description: 'TileJSON 3.0.0 descriptor or binary MVT tile' },
    204: { description: 'Empty tile (no features in requested z/x/y)' },
    ...problemResponses('not_found', 'conflict', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const id = String(request.getParam?.('id') ?? '').trim()
      const row = await Tileset.where('public_id', id).first()
      if (!row || Number((row as { project_id?: number }).project_id) !== maps.projectId)
        throw new ApiError('not_found', `Tileset ${id} not found`)
      if (row.status !== 'ready' || !row.storagePath || !existsSync(row.storagePath))
        throw new ApiError('conflict', `Tileset ${id} is ${row.status}, not ready`)

      const rawZ = request.getParam?.('z')
      const rawX = request.getParam?.('x')
      const rawY = request.getParam?.('y')

      // Serve individual MVT tile when z/x/y params are present
      if (rawZ !== undefined && rawX !== undefined && rawY !== undefined) {
        const z = Number(rawZ)
        const x = Number(rawX)
        const y = Number(String(rawY).replace(/\.mvt$|\.pbf$/i, ''))
        const source = new FileSource(row.storagePath)
        const tile = await (async () => {
          try {
            const reader = new PMTiles(source)
            return await reader.getTile(z, x, y)
          }
          finally {
            await source.close()
          }
        })()
        if (!tile || tile.data.byteLength === 0)
          return new Response(null, { status: 204 })
        return new Response(new Uint8Array(tile.data), {
          status: 200,
          headers: {
            'Content-Type': 'application/vnd.mapbox-vector-tile',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'ETag': `"${row.checksum?.slice(0, 16) ?? row.version}-${z}-${x}-${y}"`,
          },
        })
      }

      // TileJSON 3.0.0 descriptor pointing at versioned tile URLs
      const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'
      const rawKey = request.headers.get(header) || new URL(request.url).searchParams.get('key') || ''
      const suffix = maps.key.kind === 'publishable' && rawKey ? `?key=${encodeURIComponent(rawKey)}` : ''
      const layerName = row.publicId.replace(/[^a-z0-9_]/gi, '_')
      const bounds = row.bounds ? JSON.parse(row.bounds) as [number, number, number, number] : [-180, -85, 180, 85]

      const doc = {
        tilejson: '3.0.0',
        name: row.name,
        version: String(row.version),
        scheme: 'xyz',
        minzoom: Number(row.minZoom),
        maxzoom: Number(row.maxZoom),
        bounds,
        tiles: [`${originUrl()}/v1/tilesets/${row.publicId}/v${row.version}/{z}/{x}/{y}.mvt${suffix}`],
        vector_layers: [{
          id: layerName,
          minzoom: Number(row.minZoom),
          maxzoom: Number(row.maxZoom),
          fields: {},
        }],
      }

      return new Response(JSON.stringify(doc), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, max-age=60',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
