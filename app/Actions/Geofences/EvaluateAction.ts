import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { dispatch } from '@stacksjs/events'
import { getTraceId } from '@stacksjs/router'
import Geofence from '../../Models/Geofence'
import GeofenceState from '../../Models/GeofenceState'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { pointInGeofence } from '../../Support/Geo/geojson'

/**
 * `POST /v1/geofences/evaluate` (#183): evaluate a tracked subject's reported
 * `(lat, lng, timestamp)` against all active geofences in the project, updating
 * server-side state with configurable dwell debouncing and emitting signed
 * `geofence.entered` / `geofence.exited` webhooks on confirmed crossings.
 */
export default new Action({
  name: 'EvaluateAction',
  description: 'Evaluate a subject position against active project geofences and emit crossing events',
  method: 'POST',

  responses: {
    200: { description: 'Matched geofences and emitted enter/exit events' },
    ...problemResponses('invalid_parameter', 'unprocessable', 'internal_error'),
  },

  async handle(request) {
    try {
      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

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

      const subject = String(body.subject ?? '').trim()
      if (!subject || subject.length > 120)
        throw invalidParameter('subject', 'subject must be a non-empty string up to 120 characters')

      const lat = Number(body.lat)
      const lng = Number(body.lng)
      if (!Number.isFinite(lat) || lat < -90 || lat > 90)
        throw invalidParameter('lat', 'lat must be between -90 and 90')
      if (!Number.isFinite(lng) || lng < -180 || lng > 180)
        throw invalidParameter('lng', 'lng must be between -180 and 180')

      const nowMs = body.timestamp !== undefined
        ? (typeof body.timestamp === 'number' ? (body.timestamp < 1e12 ? body.timestamp * 1000 : body.timestamp) : Date.parse(String(body.timestamp)))
        : Date.now()
      if (!Number.isFinite(nowMs))
        throw invalidParameter('timestamp', 'timestamp must be a valid ISO string or Unix timestamp')
      const tsIso = new Date(nowMs).toISOString()

      const fences = (await Geofence.where('project_id', maps.projectId).get()).filter(f => Boolean(f.active))
      const insideIds: string[] = []
      const events: Array<{ type: 'geofence.entered' | 'geofence.exited', geofence_id: string, geofence_name: string, timestamp: string }> = []

      for (const fence of fences) {
        const nowInside = pointInGeofence(lat, lng, {
          kind: String(fence.kind),
          geometry: String(fence.geometry),
          minLng: Number(fence.minLng),
          minLat: Number(fence.minLat),
          maxLng: Number(fence.maxLng),
          maxLat: Number(fence.maxLat),
        })
        if (nowInside) insideIds.push(fence.publicId)

        const dwellMs = Math.max(0, Number(fence.dwellSeconds ?? 0)) * 1000
        const state = await GeofenceState.where('geofence_id', fence.id).where('subject_id', subject).first()

        if (!state) {
          if (nowInside && dwellMs === 0) {
            await GeofenceState.create({
              geofence_id: fence.id,
              teamId: maps.teamId,
              subjectId: subject,
              inside: true,
              lastSeenAt: tsIso,
            })
            events.push({ type: 'geofence.entered', geofence_id: fence.publicId, geofence_name: fence.name, timestamp: tsIso })
            await dispatch('geofence:entered', {
              teamId: maps.teamId,
              geofenceId: fence.publicId,
              geofenceName: fence.name,
              subject,
              lat,
              lng,
              timestamp: tsIso,
              metadata: JSON.parse(fence.metadata || '{}') as Record<string, unknown>,
            })
          }
          else if (nowInside && dwellMs > 0) {
            await GeofenceState.create({
              geofence_id: fence.id,
              teamId: maps.teamId,
              subjectId: subject,
              inside: false,
              pendingInside: true,
              pendingSince: tsIso,
              lastSeenAt: tsIso,
            })
          }
          else {
            await GeofenceState.create({
              geofence_id: fence.id,
              teamId: maps.teamId,
              subjectId: subject,
              inside: false,
              lastSeenAt: tsIso,
            })
          }
          continue
        }

        const wasInside = Boolean(state.inside)
        if (nowInside === wasInside) {
          // Stable in current state -> clear any pending flap
          await GeofenceState.where('id', state.id).update({
            pendingInside: undefined,
            pendingSince: undefined,
            lastSeenAt: tsIso,
          })
          continue
        }

        // State differs from confirmed state: apply dwell debounce
        if (dwellMs === 0) {
          await GeofenceState.where('id', state.id).update({
            inside: nowInside,
            pendingInside: undefined,
            pendingSince: undefined,
            lastSeenAt: tsIso,
          })
          const evType = nowInside ? 'geofence.entered' : 'geofence.exited'
          events.push({ type: evType, geofence_id: fence.publicId, geofence_name: fence.name, timestamp: tsIso })
          await dispatch(nowInside ? 'geofence:entered' : 'geofence:exited', {
            teamId: maps.teamId,
            geofenceId: fence.publicId,
            geofenceName: fence.name,
            subject,
            lat,
            lng,
            timestamp: tsIso,
            metadata: JSON.parse(fence.metadata || '{}') as Record<string, unknown>,
          })
        }
        else if (state.pendingInside !== null && state.pendingInside !== undefined && Boolean(state.pendingInside) === nowInside && state.pendingSince) {
          const elapsed = nowMs - Date.parse(state.pendingSince)
          if (elapsed >= dwellMs) {
            await GeofenceState.where('id', state.id).update({
              inside: nowInside,
              pendingInside: undefined,
              pendingSince: undefined,
              lastSeenAt: tsIso,
            })
            const evType = nowInside ? 'geofence.entered' : 'geofence.exited'
            events.push({ type: evType, geofence_id: fence.publicId, geofence_name: fence.name, timestamp: tsIso })
            await dispatch(nowInside ? 'geofence:entered' : 'geofence:exited', {
              teamId: maps.teamId,
              geofenceId: fence.publicId,
              geofenceName: fence.name,
              subject,
              lat,
              lng,
              timestamp: tsIso,
              metadata: JSON.parse(fence.metadata || '{}') as Record<string, unknown>,
            })
          }
          else {
            await GeofenceState.where('id', state.id).update({ lastSeenAt: tsIso })
          }
        }
        else {
          await GeofenceState.where('id', state.id).update({
            pendingInside: nowInside,
            pendingSince: tsIso,
            lastSeenAt: tsIso,
          })
        }
      }

      return new Response(JSON.stringify({
        subject,
        lat,
        lng,
        timestamp: tsIso,
        inside: insideIds,
        events,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
