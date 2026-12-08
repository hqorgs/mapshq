import type { TeamAuthRequest } from '@stacksjs/auth'
import type { BuiltinStyleId, StylePalette } from '../../Tiles/styles'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { entitlementsFor } from '../../Billing/entitlements'
import Style from '../../Models/Style'
import StyleVersion from '../../Models/StyleVersion'
import { ApiError, invalidParameter, problemResponse } from '../../Support/ApiError'
import { requireTeamId } from '../../Support/projects'
import { applyPaletteToStyle, buildBuiltinStyle, installedTsMapsVersion, styleContentHash, validateStyleDocument } from '../../Tiles/styles'

function slugifyStyle(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return s || `style-${Date.now()}`
}

/** `POST /api/styles` (#169): create a custom style from a base style or JSON document. */
export default new Action({
  name: 'CreateCustomStyleAction',
  description: 'Create a team-owned custom map style',
  method: 'POST',

  async handle(request) {
    try {
      const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
      const ent = await entitlementsFor(teamId)
      const existing = await Style.where('team_id', teamId).get()
      if (ent.customStyles !== null && existing.length >= ent.customStyles) {
        throw new ApiError('plan_not_entitled', `Your ${ent.plan} plan includes at most ${ent.customStyles} custom styles`, {
          upgradeUrl: config.mapshq.quota.upgradeUrl,
        })
      }

      const raw = await request.json().catch(() => null)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw invalidParameter('body', 'Request body must be a JSON object')
      const body = raw as Record<string, unknown>

      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : ''
      if (!name)
        throw invalidParameter('name', 'Style name is required')

      const baseStyle = (body.baseStyle === 'dark' || body.baseStyle === 'custom') ? body.baseStyle : 'light'
      const visibility = body.visibility === 'public' ? 'public' : 'private'
      const slug = typeof body.slug === 'string' && /^[a-z0-9-]{2,60}$/.test(body.slug.trim())
        ? body.slug.trim()
        : slugifyStyle(name)
      const owner = `team-${teamId}`

      const conflict = await Style.where('owner', owner).where('slug', slug).first()
      if (conflict)
        throw invalidParameter('slug', `Style slug "${slug}" already exists in this team`)

      let doc: Record<string, unknown>
      if (body.document && typeof body.document === 'object' && !Array.isArray(body.document)) {
        doc = body.document as Record<string, unknown>
      }
      else {
        const builtin: BuiltinStyleId = baseStyle === 'dark' ? 'dark' : 'light'
        doc = buildBuiltinStyle(builtin).document
        doc.name = name
      }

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

      const json = JSON.stringify(doc, null, 2)
      const hash = styleContentHash(json)
      const publishNow = body.publish === true
      const tsMapsVersion = installedTsMapsVersion()

      const created = await Style.create({
        teamId,
        owner,
        slug,
        name,
        baseStyle,
        version: 1,
        visibility,
        status: publishNow ? 'published' : 'draft',
        document: json,
        publishedDocument: publishNow ? json : undefined,
        contentHash: hash,
        tsMapsVersion,
      })

      if (publishNow) {
        await StyleVersion.create({
          styleId: Number(created.id),
          version: 1,
          document: json,
          contentHash: hash,
          tsMapsVersion,
          note: 'Initial publish',
        })
      }

      const origin = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
      return new Response(JSON.stringify({
        data: {
          id: Number(created.id),
          uuid: created.uuid,
          owner,
          slug,
          name,
          baseStyle,
          version: 1,
          visibility,
          status: publishNow ? 'published' : 'draft',
          url: `${origin}/v1/styles/${owner}/${slug}.json`,
          document: doc,
        },
      }), { status: 201, headers: { 'Content-Type': 'application/json' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
