import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import Style from '../../Models/Style'
import StyleVersion from '../../Models/StyleVersion'
import { ApiError, problemResponse } from '../../Support/ApiError'
import { requireTeamId } from '../../Support/projects'
import { installedTsMapsVersion, styleContentHash } from '../../Tiles/styles'

/** `POST /api/styles/{id}/publish` (#169): publish the current draft as a new immutable version. */
export default new Action({
  name: 'PublishCustomStyleAction',
  description: 'Publish a custom map style draft',
  method: 'POST',

  async handle(request) {
    try {
      const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
      const id = Number(request.getParam?.('id'))
      const style = await Style.where('id', id).where('team_id', teamId).first()
      if (!style)
        throw new ApiError('not_found', 'Style not found')

      const raw = await request.json().catch(() => null)
      const note = raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>).note === 'string'
        ? String((raw as Record<string, unknown>).note).slice(0, 255)
        : undefined

      const existingVersions = await StyleVersion.where('style_id', style.id).get()
      const nextVersion = existingVersions.length
        ? Math.max(...existingVersions.map(v => Number(v.version))) + 1
        : 1
      const hash = styleContentHash(style.document)
      const tsMapsVersion = installedTsMapsVersion()

      await Style.where('id', style.id).update({
        version: nextVersion,
        status: 'published',
        publishedDocument: style.document,
        contentHash: hash,
        tsMapsVersion,
      })

      await StyleVersion.create({
        styleId: Number(style.id),
        version: nextVersion,
        document: style.document,
        contentHash: hash,
        tsMapsVersion,
        note: note ?? `Published v${nextVersion}`,
      })

      const origin = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
      return new Response(JSON.stringify({
        data: {
          id: Number(style.id),
          owner: style.owner,
          slug: style.slug,
          version: nextVersion,
          status: 'published',
          url: `${origin}/v1/styles/${style.owner}/${style.slug}.json`,
          versioned_url: `${origin}/v1/styles/${style.owner}/${style.slug}@${nextVersion}.json`,
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
