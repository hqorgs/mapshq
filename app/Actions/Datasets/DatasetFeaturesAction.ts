import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { randomBytes } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { apiKeyHasScopes } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import Dataset from '../../Models/Dataset'
import DatasetFeature from '../../Models/DatasetFeature'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { GeoValidationError, validateGeoJsonGeometry } from '../../Support/Geo/geojson'

function presentFeature(row: Record<string, unknown>) {
  return {
    type: 'Feature',
    id: row.featureId,
    geometry: JSON.parse(String(row.geometry)),
    properties: JSON.parse(String(row.properties || '{}')),
    bbox: [Number(row.minLng), Number(row.minLat), Number(row.maxLng), Number(row.maxLat)],
  }
}

/**
 * `/v1/datasets/{id}/features` and `/v1/datasets/{id}/features/{featureId}` (#181):
 * GeoJSON Feature CRUD with strict validation, vertex/byte caps, bbox query & pagination.
 */
export default new Action({
  name: 'DatasetFeaturesAction',
  description: 'List, bbox-query, create, read, update, and delete GeoJSON features in a dataset',
  method: 'GET',

  responses: {
    200: { description: 'GeoJSON FeatureCollection or single GeoJSON Feature' },
    201: { description: 'Feature created' },
    204: { description: 'Feature deleted' },
    ...problemResponses('invalid_parameter', 'scope_not_allowed', 'quota_exceeded', 'not_found', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const datasetPublicId = String(request.getParam?.('id') ?? '').trim()
      const featureIdParam = String(request.getParam?.('featureId') ?? '').trim()
      const method = request.method.toUpperCase()

      if (method !== 'GET' && !apiKeyHasScopes(maps.key, ['datasets:write']))
        throw new ApiError('scope_not_allowed', 'Mutating dataset features requires the datasets:write scope')

      const dataset = await Dataset.where('public_id', datasetPublicId).first()
      if (!dataset || Number((dataset as { project_id?: number }).project_id) !== maps.projectId)
        throw new ApiError('not_found', `Dataset ${datasetPublicId} not found`)

      // LIST / BBOX QUERY
      if (method === 'GET' && !featureIdParam) {
        const maxLimit = Number(config.mapshq.datasets.maxPageLimit || 500)
        const limit = Math.min(maxLimit, Math.max(1, Number(request.get('limit') ?? 100) || 100))
        const offset = Math.max(0, Number(request.get('offset') ?? 0) || 0)

        let bboxFilter: [number, number, number, number] | null = null
        const rawBbox = request.get('bbox')
        if (typeof rawBbox === 'string' && rawBbox.trim()) {
          const parts = rawBbox.split(',').map(s => Number(s.trim()))
          if (parts.length !== 4 || parts.some(n => !Number.isFinite(n)))
            throw invalidParameter('bbox', 'bbox must be west,south,east,north')
          bboxFilter = parts as [number, number, number, number]
        }

        let rows = await DatasetFeature.where('dataset_id', dataset.id).get()
        if (bboxFilter) {
          const [w, s, e, n] = bboxFilter
          rows = rows.filter(r =>
            Number(r.maxLng) >= w && Number(r.minLng) <= e
            && Number(r.maxLat) >= s && Number(r.minLat) <= n)
        }
        const total = rows.length
        const page = rows.slice(offset, offset + limit)
        return new Response(JSON.stringify({
          type: 'FeatureCollection',
          features: page.map(r => presentFeature(r as unknown as Record<string, unknown>)),
          pagination: { total, limit, offset, has_more: offset + page.length < total },
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      // GET SINGLE FEATURE
      if (method === 'GET' && featureIdParam) {
        const feat = await DatasetFeature.where('dataset_id', dataset.id).where('feature_id', featureIdParam).first()
        if (!feat)
          throw new ApiError('not_found', `Feature ${featureIdParam} not found`)
        return new Response(JSON.stringify(presentFeature(feat as unknown as Record<string, unknown>)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      // CREATE / UPSERT FEATURE
      if (method === 'POST' || method === 'PUT') {
        let body: Record<string, unknown>
        try {
          const parsed = await request.json()
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            throw new ApiError('unprocessable', 'Request body must be a GeoJSON Feature object')
          body = parsed as Record<string, unknown>
        }
        catch (err) {
          if (err instanceof ApiError) throw err
          throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
        }

        if (body.type !== undefined && body.type !== 'Feature')
          throw invalidParameter('type', 'Feature type must be "Feature"')

        const maxVertices = Number(config.mapshq.datasets.maxFeatureVertices || 10_000)
        let validated
        try {
          validated = validateGeoJsonGeometry(body.geometry, maxVertices, 'geometry')
        }
        catch (err) {
          if (err instanceof GeoValidationError)
            throw invalidParameter(err.path, err.message)
          throw err
        }

        const props = body.properties && typeof body.properties === 'object' && !Array.isArray(body.properties)
          ? body.properties as Record<string, unknown>
          : {}
        const geomJson = JSON.stringify(validated.geometry)
        const propsJson = JSON.stringify(props)
        const bytes = Buffer.byteLength(geomJson, 'utf8') + Buffer.byteLength(propsJson, 'utf8')
        const maxFeatBytes = Number(config.mapshq.datasets.maxFeatureBytes || 262_144)
        if (bytes > maxFeatBytes)
          throw new ApiError('unprocessable', `Feature size (${bytes} bytes) exceeds maximum of ${maxFeatBytes} bytes`, { param: 'geometry' })

        const fid = featureIdParam
          || (body.id !== undefined && body.id !== null && String(body.id).trim() ? String(body.id).trim().slice(0, 120) : `feat_${randomBytes(8).toString('hex')}`)

        const existing = await DatasetFeature.where('dataset_id', dataset.id).where('feature_id', fid).first()
        const teamDatasets = await Dataset.where('team_id', maps.teamId).get()
        const teamTotalBytes = teamDatasets.reduce((s, d) => s + Number(d.byteSize ?? 0), 0)
        const deltaBytes = bytes - Number(existing?.byteSize ?? 0)

        if (!existing && Number(dataset.featureCount ?? 0) >= maps.entitlements.datasetFeatures) {
          throw new ApiError(
            'quota_exceeded',
            `The ${maps.entitlements.plan} plan allows at most ${maps.entitlements.datasetFeatures} features per dataset`,
            { upgradeUrl: upgradeUrl() },
          )
        }
        if (teamTotalBytes + deltaBytes > maps.entitlements.datasetBytes) {
          throw new ApiError(
            'quota_exceeded',
            `Dataset storage exceeds the ${maps.entitlements.plan} plan limit of ${maps.entitlements.datasetBytes} bytes`,
            { upgradeUrl: upgradeUrl() },
          )
        }

        if (existing) {
          await DatasetFeature.where('id', existing.id).update({
            geometryType: validated.geometry.type,
            geometry: geomJson,
            properties: propsJson,
            minLng: validated.bbox[0],
            minLat: validated.bbox[1],
            maxLng: validated.bbox[2],
            maxLat: validated.bbox[3],
            byteSize: bytes,
          })
          await Dataset.where('id', dataset.id).update({
            byteSize: Math.max(0, Number(dataset.byteSize ?? 0) + deltaBytes),
          })
          const updated = await DatasetFeature.where('id', existing.id).first()
          return new Response(JSON.stringify(presentFeature(updated as unknown as Record<string, unknown>)), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          })
        }

        const created = await DatasetFeature.create({
          dataset_id: dataset.id,
          teamId: maps.teamId,
          featureId: fid,
          geometryType: validated.geometry.type,
          geometry: geomJson,
          properties: propsJson,
          minLng: validated.bbox[0],
          minLat: validated.bbox[1],
          maxLng: validated.bbox[2],
          maxLat: validated.bbox[3],
          byteSize: bytes,
        })
        await Dataset.where('id', dataset.id).update({
          featureCount: Number(dataset.featureCount ?? 0) + 1,
          byteSize: Number(dataset.byteSize ?? 0) + bytes,
        })
        return new Response(JSON.stringify(presentFeature(created as unknown as Record<string, unknown>)), {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      // DELETE FEATURE
      if (method === 'DELETE' && featureIdParam) {
        const existing = await DatasetFeature.where('dataset_id', dataset.id).where('feature_id', featureIdParam).first()
        if (!existing)
          throw new ApiError('not_found', `Feature ${featureIdParam} not found`)
        await DatasetFeature.where('id', existing.id).delete()
        await Dataset.where('id', dataset.id).update({
          featureCount: Math.max(0, Number(dataset.featureCount ?? 0) - 1),
          byteSize: Math.max(0, Number(dataset.byteSize ?? 0) - Number(existing.byteSize ?? 0)),
        })
        return new Response(null, { status: 204 })
      }

      throw new ApiError('invalid_parameter', `Unsupported method ${method}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
