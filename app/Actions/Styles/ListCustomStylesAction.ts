import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { entitlementsFor } from '../../Billing/entitlements'
import Style from '../../Models/Style'
import StyleVersion from '../../Models/StyleVersion'
import { requireTeamId } from '../../Support/projects'
import { problemResponse } from '../../Support/ApiError'

/** `GET /api/styles` (#169): list the team's custom styles, versions and quota. */
export default new Action({
  name: 'ListCustomStylesAction',
  description: 'List custom map styles belonging to the current team',
  method: 'GET',

  async handle(request) {
    try {
      const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
      const [rows, ent] = await Promise.all([
        Style.where('team_id', teamId).get(),
        entitlementsFor(teamId),
      ])
      const origin = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
      const styles = await Promise.all(rows.map(async (row) => {
        const versions = await StyleVersion.where('style_id', row.id).get()
        return {
          id: Number(row.id),
          uuid: row.uuid,
          owner: row.owner,
          slug: row.slug,
          name: row.name,
          baseStyle: row.baseStyle,
          version: Number(row.version),
          visibility: row.visibility,
          status: row.status,
          url: `${origin}/v1/styles/${row.owner}/${row.slug}.json`,
          document: JSON.parse(row.document) as Record<string, unknown>,
          versions: versions
            .map(v => ({ version: Number(v.version), contentHash: v.contentHash, note: v.note ?? null, createdAt: v.created_at }))
            .sort((a, b) => b.version - a.version),
        }
      }))
      return new Response(JSON.stringify({
        data: styles,
        quota: { used: rows.length, limit: ent.customStyles },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
