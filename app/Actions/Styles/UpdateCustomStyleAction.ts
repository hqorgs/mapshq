import type { TeamAuthRequest } from '@stacksjs/auth'
import type { StylePalette } from '../../Tiles/styles'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import Style from '../../Models/Style'
import { ApiError, invalidParameter, problemResponse } from '../../Support/ApiError'
import { requireTeamId } from '../../Support/projects'
import { applyPaletteToStyle, styleContentHash, validateStyleDocument } from '../../Tiles/styles'

/** `PATCH /api/styles/{id}` (#169): edit draft style document, palette, name or visibility. */
export default new Action({
  name: 'UpdateCustomStyleAction',
  description: 'Update a custom map style draft',
  method: 'PATCH',

  async handle(request) {
    try {
      const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
      const id = Number(request.getParam?.('id'))
      if (!Number.isInteger(id) || id <= 0)
        throw new ApiError('not_found', 'Style not found')

      const style = await Style.where('id', id).where('team_id', teamId).first()
      if (!style)
        throw new ApiError('not_found', 'Style not found')

      const raw = await request.json().catch(() => null)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw invalidParameter('body', 'Request body must be a JSON object')
      const body = raw as Record<string, unknown>

      let doc = (body.document && typeof body.document === 'object' && !Array.isArray(body.document))
        ? body.document as Record<string, unknown>
        : JSON.parse(style.document) as Record<string, unknown>

      if (body.palette && typeof body.palette === 'object' && !Array.isArray(body.palette))
        doc = applyPaletteToStyle(doc, body.palette as StylePalette)

      const allowedHosts = Array.isArray(body.allowedHosts)
        ? body.allowedHosts.filter((h): h is string => typeof h === 'string')
        : []
      const validation = validateStyleDocument(doc, { allowedHosts })
      if (!validation.valid) {
        const first = validation.errors[0]!
        throw new ApiError('invalid_parameter', `Invalid style at ${first.path}: ${first.message}`, {
          param: first.path,
        })
      }

      const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : style.name
      const nextVis = body.visibility === 'public' || body.visibility === 'private' ? body.visibility : style.visibility
      const json = JSON.stringify(doc, null, 2)
      const hash = styleContentHash(json)

      await Style.where('id', style.id).update({
        name: nextName,
        visibility: nextVis,
        document: json,
        contentHash: hash,
      })

      return new Response(JSON.stringify({
        data: {
          id: Number(style.id),
          owner: style.owner,
          slug: style.slug,
          name: nextName,
          visibility: nextVis,
          version: Number(style.version),
          status: style.status,
          document: doc,
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
