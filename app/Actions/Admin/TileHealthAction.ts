import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import TileHealthCheck from '../../Models/TileHealthCheck'
import { problemResponse } from '../../Support/ApiError'

/**
 * `GET /api/admin/tile-health` (#170): return recent planet tile freshness and
 * validity probe history for the admin Tiles & Instances dashboard.
 */
export default new Action({
  name: 'TileHealthAction',
  description: 'List recent tile freshness and validity health checks for staff',
  method: 'GET',

  async handle() {
    try {
      const rows = await TileHealthCheck.all()
      const sorted = [...rows]
        .sort((a, b) => Number(b.id) - Number(a.id))
        .slice(0, 50)

      const latest = sorted[0] ?? null
      const failures = sorted.filter(r => r.status !== 'ok').length

      return new Response(JSON.stringify({
        summary: {
          status: latest?.status ?? 'unknown',
          latest_release: latest?.planetDate ?? null,
          latest_age_days: latest?.ageDays !== undefined && latest?.ageDays !== null ? Number(latest.ageDays) : null,
          latest_checked_at: (latest as { created_at?: string | null } | null)?.created_at ?? null,
          recent_failures: failures,
          total_checks: sorted.length,
        },
        checks: sorted.map(r => ({
          id: Number(r.id),
          status: r.status,
          planet_date: r.planetDate ?? null,
          age_days: r.ageDays !== undefined && r.ageDays !== null ? Number(r.ageDays) : null,
          tilejson_ok: Boolean(r.tilejsonOk),
          layers_ok: Boolean(r.layersOk),
          low_zoom_bytes: Number(r.lowZoomBytes ?? 0),
          high_zoom_bytes: Number(r.highZoomBytes ?? 0),
          build_status: r.buildStatus ?? null,
          reason: r.reason ?? null,
          alert_state: r.alertState ?? 'none',
          checked_at: (r as { created_at?: string | null }).created_at ?? null,
        })),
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
