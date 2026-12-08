import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import Style from '../../Models/Style'
import StyleVersion from '../../Models/StyleVersion'
import { ApiError, invalidParameter, problemResponse } from '../../Support/ApiError'
import { requireTeamId } from '../../Support/projects'
import { installedTsMapsVersion, styleContentHash } from '../../Tiles/styles'

/** `POST /api/styles/{id}/restore` (#169): restore an earlier version and republish it. */
export default new Action({
  name: 'RestoreStyleVersionAction',
  description: 'Restore and republish an earlier custom style version',
  method: 'POST',

  async handle(request) {
    try {
      const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
      const id = Number(request.getParam?.('id'))
      const style = await Style.where('id', id).where('team_id', teamId).first()
      if (!style)
        throw new ApiError('not_found', 'Style not found')

      const raw = await request.json().catch(() => null)
      const targetVersion = raw && typeof raw === 'object' ? Number((raw as Record<string, unknown>).version) : Number.NaN
      if (!Number.isInteger(targetVersion) || targetVersion < 1)
        throw invalidParameter('version', 'version must be a positive integer')

      const snap = await StyleVersion.where('style_id', style.id).where('version', targetVersion).first()
      if (!snap)
        throw new ApiError('not_found', `Version ${targetVersion} not found`)

      const allVersions = await StyleVersion.where('style_id', style.id).get()
      const nextVersion = Math.max(...allVersions.map(v => Number(v.version))) + 1
      const hash = styleContentHash(snap.document)
      const tsMapsVersion = installedTsMapsVersion()

      await Style.where('id', style.id).update({
        version: nextVersion,
        status: 'published',
        document: snap.document,
        publishedDocument: snap.document,
        contentHash: hash,
        tsMapsVersion,
      })

      await StyleVersion.create({
        styleId: Number(style.id),
        version: nextVersion,
        document: snap.document,
        contentHash: hash,
        tsMapsVersion,
        note: `Restored from v${targetVersion}`,
      })

      return new Response(JSON.stringify({
        data: {
          id: Number(style.id),
          version: nextVersion,
          restoredFrom: targetVersion,
          status: 'published',
          document: JSON.parse(snap.document) as Record<string, unknown>,
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
