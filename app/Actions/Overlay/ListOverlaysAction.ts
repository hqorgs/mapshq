import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { listOverlays } from '../../Search/Overlay/OverlayLookup'
import { resolveOverlayScope } from '../../Search/Overlay/scope'
import { problemResponse, problemResponses } from '../../Support/ApiError'

/** `GET /v1/overlays` and `GET /api/overlays` (#153): list the project's private overlay places. */
export default new Action({
  name: 'ListOverlaysAction',
  description: 'List private overlay places for the current project',
  method: 'GET',

  responses: {
    200: { description: 'Overlay places: `{ places, total, limit }`' },
    ...problemResponses('invalid_parameter', 'missing_key', 'scope_not_allowed', 'internal_error'),
  },

  async handle(request) {
    try {
      const scope = await resolveOverlayScope(request)
      const q = String(request.get('q') ?? '').trim() || undefined
      const limitRaw = request.get('limit')
      const offsetRaw = request.get('offset')
      const limit = limitRaw !== undefined && limitRaw !== null && limitRaw !== '' ? Number(limitRaw) : 50
      const offset = offsetRaw !== undefined && offsetRaw !== null && offsetRaw !== '' ? Number(offsetRaw) : 0
      const data = await listOverlays(scope.projectId, { ...(q ? { q } : {}), limit, offset })
      return new Response(JSON.stringify({ ...data, limit: scope.limit }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
