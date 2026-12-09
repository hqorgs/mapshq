import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { randomBytes } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { apiKeyHasScopes } from '@stacksjs/auth'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import Dataset from '../../Models/Dataset'
import DatasetFeature from '../../Models/DatasetFeature'
import Geofence from '../../Models/Geofence'
import GeofenceState from '../../Models/GeofenceState'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'
import { circleBbox, GeoValidationError, validateGeoJsonGeometry } from '../../Support/Geo/geojson'

function presentFence(row: Record<string, unknown>) {
  return {
    id: row.publicId,
    name: row.name,
    kind: row.kind,
    geometry: JSON.parse(String(row.geometry)),
    bbox: [Number(row.minLng), Number(row.minLat), Number(row.maxLng), Number(row.maxLat)],
    dwell_seconds: Number(row.dwellSeconds ?? 0),
    metadata: JSON.parse(String(row.metadata || '{}')),
    active: Boolean(row.active),
  }
}

function parseFenceGeometry(kind: string, body: Record<string, unknown>): { geometryJson: string, bbox: [number, number, number, number] } {
  if (kind === 'circle') {
    const center = body.center ?? (body.geometry as { center?: unknown } | undefined)?.center
    const radius = Number(body.radius_meters ?? body.radiusMeters ?? (body.geometry as { radiusMeters?: unknown } | undefined)?.radiusMeters)
    if (!Array.isArray(center) || center.length !== 2)
      throw invalidParameter('center', 'circle geofence requires center: [lng, lat]')
    const lng = Number(center[0])
    const lat = Number(center[1])
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90)
      throw invalidParameter('center', 'center must be valid [lng, lat]')
    if (!Number.isFinite(radius) || radius <= 0 || radius > 1_000_000)
      throw invalidParameter('radius_meters', 'radius_meters must be between 1 and 1,000,000')
    return {
      geometryJson: JSON.stringify({ type: 'Circle', center: [lng, lat], radiusMeters: radius }),
      bbox: circleBbox(lng, lat, radius),
    }
  }
  if (kind === 'polygon') {
    try {
      const validated = validateGeoJsonGeometry(body.geometry, 10_000, 'geometry')
      if (validated.geometry.type !== 'Polygon' && validated.geometry.type !== 'MultiPolygon')
        throw invalidParameter('geometry', 'polygon geofence geometry must be a GeoJSON Polygon or MultiPolygon')
      return {
        geometryJson: JSON.stringify(validated.geometry),
        bbox: validated.bbox,
      }
    }
    catch (err) {
      if (err instanceof GeoValidationError)
        throw invalidParameter(err.path, err.message)
      throw err
    }
  }
  throw invalidParameter('kind', 'kind must be "polygon" or "circle"')
}

/**
 * `GET/POST /v1/geofences` and `PATCH/DELETE /v1/geofences/{id}` (#183).
 */
export default new Action({
  name: 'GeofencesAction',
  description: 'List, create, update, and delete project-scoped polygon or circle geofences',
  method: 'GET',

  responses: {
    200: { description: 'Geofence list or updated geofence' },
    201: { description: 'Geofence created' },
    204: { description: 'Geofence deleted' },
    ...problemResponses('invalid_parameter', 'scope_not_allowed', 'quota_exceeded', 'not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const id = String(request.getParam?.('id') ?? '').trim()
      const method = request.method.toUpperCase()

      if (method !== 'GET' && !apiKeyHasScopes(maps.key, ['datasets:write']))
        throw new ApiError('scope_not_allowed', 'Managing geofences requires the datasets:write scope')

      if (method === 'GET' && !id) {
        const rows = await Geofence.where('project_id', maps.projectId).get()
        return new Response(JSON.stringify({
          data: rows.map(r => presentFence(r as unknown as Record<string, unknown>)),
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      if (method === 'POST' && !id) {
        let body: Record<string, unknown>
        try {
          body = await request.json() as Record<string, unknown>
        }
        catch {
          throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
        }

        const name = String(body.name ?? '').trim()
        if (!name || name.length > 120)
          throw invalidParameter('name', 'name must be between 1 and 120 characters')

        // Optional dataset_id import: pull a Polygon/MultiPolygon directly from a project dataset (#183)
        if (typeof body.dataset_id === 'string' && body.dataset_id.trim() && body.geometry === undefined) {
          const ds = await Dataset.where('public_id', body.dataset_id.trim()).first()
          if (!ds || Number((ds as { project_id?: number }).project_id) !== maps.projectId)
            throw new ApiError('not_found', `Dataset ${body.dataset_id} not found`)
          const featId = typeof body.feature_id === 'string' && body.feature_id.trim() ? body.feature_id.trim() : null
          const feat = featId
            ? await DatasetFeature.where('dataset_id', ds.id).where('feature_id', featId).first()
            : (await DatasetFeature.where('dataset_id', ds.id).get()).find(f => f.geometryType === 'Polygon' || f.geometryType === 'MultiPolygon')
          if (!feat)
            throw invalidParameter('dataset_id', 'Dataset does not contain a Polygon or MultiPolygon feature to import')
          body.geometry = JSON.parse(String(feat.geometry))
          if (!body.kind) body.kind = 'polygon'
        }

        const kind = String(body.kind ?? (body.center ? 'circle' : 'polygon')).trim().toLowerCase()
        const { geometryJson, bbox } = parseFenceGeometry(kind, body)
        const dwellSeconds = body.dwell_seconds !== undefined ? Math.max(0, Math.min(3600, Number(body.dwell_seconds) || 0)) : 0
        const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? body.metadata : {}
        const active = body.active !== undefined ? Boolean(body.active) : true

        const existing = await Geofence.where('team_id', maps.teamId).get()
        if (existing.length >= maps.entitlements.geofences) {
          throw new ApiError(
            'quota_exceeded',
            `The ${maps.entitlements.plan} plan allows at most ${maps.entitlements.geofences} geofences`,
            { upgradeUrl: upgradeUrl() },
          )
        }

        const publicId = `gf_${randomBytes(10).toString('hex')}`
        const created = await Geofence.create({
          publicId,
          teamId: maps.teamId,
          project_id: maps.projectId,
          name,
          kind: kind as 'polygon' | 'circle',
          geometry: geometryJson,
          minLng: bbox[0],
          minLat: bbox[1],
          maxLng: bbox[2],
          maxLat: bbox[3],
          dwellSeconds,
          metadata: JSON.stringify(metadata),
          active,
        })
        return await commitIdempotentResponse(request, new Response(JSON.stringify(presentFence(created as unknown as Record<string, unknown>)), {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        }))
      }

      const row = await Geofence.where('public_id', id).first()
      if (!row || Number((row as { project_id?: number }).project_id) !== maps.projectId)
        throw new ApiError('not_found', `Geofence ${id} not found`)

      const urlPath = new URL(request.url).pathname
      if (method === 'GET' && urlPath.endsWith('/states')) {
        const states = await GeofenceState.where('geofence_id', row.id).get()
        return new Response(JSON.stringify({
          geofence_id: row.publicId,
          data: states.map(s => ({
            subject_id: s.subjectId,
            inside: Boolean(s.inside),
            pending_inside: s.pendingInside === null || s.pendingInside === undefined ? null : Boolean(s.pendingInside),
            pending_since: s.pendingSince ?? null,
            last_seen_at: s.lastSeenAt ?? null,
          })),
        }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
      }

      if (method === 'GET') {
        return new Response(JSON.stringify(presentFence(row as unknown as Record<string, unknown>)), {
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
        if (body.name !== undefined) patch.name = String(body.name).trim().slice(0, 120)
        if (body.active !== undefined) patch.active = Boolean(body.active)
        if (body.dwell_seconds !== undefined) patch.dwellSeconds = Math.max(0, Math.min(3600, Number(body.dwell_seconds) || 0))
        if (body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata))
          patch.metadata = JSON.stringify(body.metadata)
        if (body.geometry !== undefined || body.center !== undefined) {
          const kind = String(body.kind ?? row.kind)
          const parsed = parseFenceGeometry(kind, body)
          patch.kind = kind
          patch.geometry = parsed.geometryJson
          patch.minLng = parsed.bbox[0]
          patch.minLat = parsed.bbox[1]
          patch.maxLng = parsed.bbox[2]
          patch.maxLat = parsed.bbox[3]
        }
        if (Object.keys(patch).length > 0)
          await Geofence.where('id', row.id).update(patch)
        const updated = await Geofence.where('id', row.id).first()
        return new Response(JSON.stringify(presentFence(updated as unknown as Record<string, unknown>)), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      }

      if (method === 'DELETE') {
        await GeofenceState.where('geofence_id', row.id).delete()
        await Geofence.where('id', row.id).delete()
        return new Response(null, { status: 204 })
      }

      throw new ApiError('invalid_parameter', `Unsupported method ${method}`)
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
