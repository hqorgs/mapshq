import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { randomBytes } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { apiKeyHasScopes } from '@stacksjs/auth'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import Dataset from '../../Models/Dataset'
import DatasetFeature from '../../Models/DatasetFeature'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'

function presentDataset(row: Record<string, unknown>) {
  return {
    id: row.publicId,
    name: row.name,
    description: row.description ?? null,
    feature_count: Number(row.featureCount ?? 0),
    byte_size: Number(row.byteSize ?? 0),
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  }
}

/**
 * `/v1/datasets` and `/v1/datasets/{id}` (#181): CRUD for project-scoped GeoJSON datasets.
 * Mutations require the `datasets:write` scope; every query is strictly isolated to the key's project.
 */
export default new Action({
  name: 'DatasetsAction',
  description: 'List, create, read, update, and delete project-scoped GeoJSON datasets',
  method: 'GET',

  responses: {
    200: { description: 'Dataset list or single dataset' },
    201: { description: 'Dataset created' },
    204: { description: 'Dataset deleted' },
    ...problemResponses('invalid_parameter', 'scope_not_allowed', 'plan_not_entitled', 'quota_exceeded', 'not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const id = String(request.getParam?.('id') ?? '').trim()
      const method = request.method.toUpperCase()

      if (method !== 'GET' && !apiKeyHasScopes(maps.key, ['datasets:write']))
        throw new ApiError('scope_not_allowed', 'Mutating datasets requires the datasets:write scope')

      // LIST
      if (method === 'GET' && !id) {
        const rows = await Dataset.where('project_id', maps.projectId).get()
        return new Response(JSON.stringify({
          data: rows.map(r => presentDataset(r as unknown as Record<string, unknown>)),
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // CREATE
      if (method === 'POST' && !id) {
        let body: Record<string, unknown>
        try {
          const parsed = await request.json()
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            throw new ApiError('unprocessable', 'Request body must be a JSON object')
          body = parsed as Record<string, unknown>
        }
        catch (err) {
          if (err instanceof ApiError) throw err
          throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
        }

        const name = String(body.name ?? '').trim()
        if (!name || name.length > 120)
          throw invalidParameter('name', 'name must be between 1 and 120 characters')
        const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : undefined

        const existing = await Dataset.where('team_id', maps.teamId).get()
        if (existing.length >= maps.entitlements.datasets) {
          throw new ApiError(
            'quota_exceeded',
            `The ${maps.entitlements.plan} plan allows at most ${maps.entitlements.datasets} datasets`,
            { upgradeUrl: upgradeUrl() },
          )
        }

        const publicId = `ds_${randomBytes(10).toString('hex')}`
        const created = await Dataset.create({
          publicId,
          teamId: maps.teamId,
          project_id: maps.projectId,
          name,
          description,
          featureCount: 0,
          byteSize: 0,
        })
        return await commitIdempotentResponse(request, new Response(JSON.stringify(presentDataset(created as unknown as Record<string, unknown>)), {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        }))
      }

      // Project-isolated lookup for GET/PATCH/DELETE/EXPORT
      const row = await Dataset.where('public_id', id).first()
      if (!row || Number((row as { project_id?: number }).project_id) !== maps.projectId)
        throw new ApiError('not_found', `Dataset ${id} not found`)

      const urlPath = new URL(request.url).pathname
      if (method === 'GET' && urlPath.endsWith('/export')) {
        const feats = await DatasetFeature.where('dataset_id', row.id).get()
        const safeName = String(row.name || row.publicId).replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || row.publicId
        const collection = {
          type: 'FeatureCollection',
          name: row.name,
          features: feats.map(f => ({
            type: 'Feature',
            id: f.featureId,
            geometry: JSON.parse(String(f.geometry)),
            properties: JSON.parse(String(f.properties || '{}')),
            bbox: [Number(f.minLng), Number(f.minLat), Number(f.maxLng), Number(f.maxLat)],
          })),
        }
        return new Response(JSON.stringify(collection), {
          status: 200,
          headers: {
            'Content-Type': 'application/geo+json; charset=utf-8',
            'Content-Disposition': `attachment; filename="${safeName}.geojson"`,
            'Cache-Control': 'no-store',
          },
        })
      }

      if (method === 'GET') {
        return new Response(JSON.stringify(presentDataset(row as unknown as Record<string, unknown>)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (method === 'PATCH') {
        let body: Record<string, unknown>
        try {
          body = await request.json() as Record<string, unknown>
        }
        catch {
          throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
        }
        const patch: Record<string, unknown> = {}
        if (body.name !== undefined) {
          const name = String(body.name).trim()
          if (!name || name.length > 120)
            throw invalidParameter('name', 'name must be between 1 and 120 characters')
          patch.name = name
        }
        if (body.description !== undefined)
          patch.description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : undefined

        if (Object.keys(patch).length > 0)
          await Dataset.where('id', row.id).update(patch)
        const updated = await Dataset.where('id', row.id).first()
        return new Response(JSON.stringify(presentDataset(updated as unknown as Record<string, unknown>)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (method === 'DELETE') {
        await DatasetFeature.where('dataset_id', row.id).delete()
        await Dataset.where('id', row.id).delete()
        return new Response(null, { status: 204 })
      }

      throw new ApiError('invalid_parameter', `Unsupported method ${method}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
