import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { randomBytes } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { Action } from '@stacksjs/actions/runtime'
import { apiKeyHasScopes } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { buildTilesetById } from '../../Jobs/BuildTilesetJob'
import Dataset from '../../Models/Dataset'
import Tileset from '../../Models/Tileset'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'

function originUrl(): string {
  const raw = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
}

function presentTileset(row: Record<string, unknown>) {
  const pubId = String(row.publicId)
  return {
    id: pubId,
    name: row.name,
    status: row.status,
    version: Number(row.version ?? 1),
    minzoom: Number(row.minZoom ?? 0),
    maxzoom: Number(row.maxZoom ?? 12),
    tile_count: Number(row.tileCount ?? 0),
    byte_size: Number(row.byteSize ?? 0),
    checksum: row.checksum ?? null,
    bounds: row.bounds ? JSON.parse(String(row.bounds)) : null,
    tilejson_url: `${originUrl()}/v1/tilesets/${pubId}/tiles.json`,
    error: row.errorMessage ?? null,
  }
}

/**
 * `POST /v1/tilesets`, `GET /v1/tilesets/{id}`, `DELETE /v1/tilesets/{id}` (#182):
 * publish a Dataset into a hosted versioned PMTiles vector tileset.
 */
export default new Action({
  name: 'TilesetsAction',
  description: 'Create, inspect, rebuild, or delete a customer vector tileset',
  method: 'POST',

  responses: {
    200: { description: 'Tileset status & TileJSON URL' },
    201: { description: 'Tileset built/queued' },
    204: { description: 'Tileset and PMTiles archive deleted' },
    ...problemResponses('invalid_parameter', 'scope_not_allowed', 'plan_not_entitled', 'quota_exceeded', 'not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const id = String(request.getParam?.('id') ?? '').trim()
      const method = request.method.toUpperCase()

      if (method === 'POST' && !id) {
        if (!apiKeyHasScopes(maps.key, ['datasets:write']))
          throw new ApiError('scope_not_allowed', 'Publishing a tileset requires the datasets:write scope')

        let body: Record<string, unknown>
        try {
          body = await request.json() as Record<string, unknown>
        }
        catch {
          throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
        }

        const datasetId = String(body.dataset_id ?? '').trim()
        if (!datasetId)
          throw invalidParameter('dataset_id', 'dataset_id is required')

        const dataset = await Dataset.where('public_id', datasetId).first()
        if (!dataset || Number((dataset as { project_id?: number }).project_id) !== maps.projectId)
          throw new ApiError('not_found', `Dataset ${datasetId} not found`)

        const minZoom = body.minzoom !== undefined ? Number(body.minzoom) : 0
        const maxZoom = body.maxzoom !== undefined ? Number(body.maxzoom) : Math.min(8, maps.entitlements.tilesetMaxZoom)
        if (!Number.isInteger(minZoom) || minZoom < 0 || minZoom > 16)
          throw invalidParameter('minzoom', 'minzoom must be an integer between 0 and 16')
        if (!Number.isInteger(maxZoom) || maxZoom < minZoom || maxZoom > 16)
          throw invalidParameter('maxzoom', 'maxzoom must be an integer between minzoom and 16')
        if (maxZoom > maps.entitlements.tilesetMaxZoom) {
          throw new ApiError(
            'plan_not_entitled',
            `Requested maxzoom ${maxZoom} exceeds the ${maps.entitlements.plan} plan tileset limit of z${maps.entitlements.tilesetMaxZoom}`,
            { param: 'maxzoom', upgradeUrl: upgradeUrl() },
          )
        }

        const today = new Date().toISOString().slice(0, 10)
        // Rebuild existing tileset if `tileset_id` supplied, bumping version so cached tiles never go stale.
        if (typeof body.tileset_id === 'string' && body.tileset_id.trim()) {
          const existing = await Tileset.where('public_id', body.tileset_id.trim()).first()
          if (!existing || Number((existing as { project_id?: number }).project_id) !== maps.projectId)
            throw new ApiError('not_found', `Tileset ${body.tileset_id} not found`)
          const rebuilds = existing.lastRebuildDay === today ? Number(existing.rebuildsToday ?? 0) : 0
          if (rebuilds >= maps.entitlements.tilesetRebuildsPerDay) {
            throw new ApiError(
              'quota_exceeded',
              `The ${maps.entitlements.plan} plan allows ${maps.entitlements.tilesetRebuildsPerDay} tileset rebuilds per day`,
              { upgradeUrl: upgradeUrl() },
            )
          }
          await Tileset.where('id', existing.id).update({
            version: Number(existing.version ?? 1) + 1,
            minZoom,
            maxZoom,
            rebuildsToday: rebuilds + 1,
            lastRebuildDay: today,
            status: 'queued',
          })
          await buildTilesetById({ tilesetId: Number(existing.id) })
          const rebuilt = await Tileset.where('id', existing.id).first()
          return await commitIdempotentResponse(request, new Response(JSON.stringify(presentTileset(rebuilt as unknown as Record<string, unknown>)), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          }))
        }

        const teamTilesets = await Tileset.where('team_id', maps.teamId).get()
        if (teamTilesets.length >= maps.entitlements.tilesets) {
          throw new ApiError(
            'quota_exceeded',
            `The ${maps.entitlements.plan} plan allows at most ${maps.entitlements.tilesets} hosted tilesets`,
            { upgradeUrl: upgradeUrl() },
          )
        }

        const name = String(body.name ?? dataset.name).trim().slice(0, 120)
        const publicId = `ts_${randomBytes(10).toString('hex')}`
        const created = await Tileset.create({
          publicId,
          teamId: maps.teamId,
          project_id: maps.projectId,
          dataset_id: dataset.id,
          name,
          status: 'queued',
          minZoom,
          maxZoom,
          version: 1,
          rebuildsToday: 1,
          lastRebuildDay: today,
        })

        await buildTilesetById({ tilesetId: Number(created.id) })
        const ready = await Tileset.where('id', created.id).first()
        return await commitIdempotentResponse(request, new Response(JSON.stringify(presentTileset(ready as unknown as Record<string, unknown>)), {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        }))
      }

      const row = await Tileset.where('public_id', id).first()
      if (!row || Number((row as { project_id?: number }).project_id) !== maps.projectId)
        throw new ApiError('not_found', `Tileset ${id} not found`)

      if (method === 'GET') {
        return new Response(JSON.stringify(presentTileset(row as unknown as Record<string, unknown>)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (method === 'DELETE') {
        if (!apiKeyHasScopes(maps.key, ['datasets:write']))
          throw new ApiError('scope_not_allowed', 'Deleting a tileset requires the datasets:write scope')
        if (row.storagePath && existsSync(row.storagePath))
          rmSync(row.storagePath, { force: true })
        await Tileset.where('id', row.id).delete()
        return new Response(null, { status: 204 })
      }

      throw new ApiError('invalid_parameter', `Unsupported method ${method}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
