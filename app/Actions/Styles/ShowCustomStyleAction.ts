import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import Style from '../../Models/Style'
import StyleVersion from '../../Models/StyleVersion'
import { documentedParams } from '../../Search/paramDocs'
import { parseLanguage } from '../../Search/params'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'
import { personalizeStyleDocument, styleContentHash } from '../../Tiles/styles'

/**
 * `GET /v1/styles/{owner}/{spec}` (#169): serves a published team-owned custom
 * style (`{owner}/{slug}.json` or `{owner}/{slug}@{version}.json`).
 *
 * Private styles are readable ONLY by an API key belonging to the owning team;
 * other accounts receive 404 (avoiding existence leaks).
 */
export default new Action({
  name: 'ShowCustomStyleAction',
  description: 'Serve a published team-owned custom map style',
  method: 'GET',

  validations: documentedParams('language'),

  responses: {
    200: { description: 'Mapbox GL Style Spec v8 JSON document' },
    304: { description: 'Not Modified' },
    ...problemResponses('invalid_parameter', 'not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const owner = String(request.getParam?.('owner') ?? '').trim().toLowerCase()
      const rawSpec = String(request.getParam?.('spec') ?? '').trim()
      const match = /^([a-z0-9-]+)(?:@(\d+))?\.json$/i.exec(rawSpec)
      if (!owner || !match)
        throw new ApiError('not_found', 'Style not found')

      const slug = match[1]!.toLowerCase()
      const requestedVersion = match[2] ? Number(match[2]) : null
      const style = await Style.where('owner', owner).where('slug', slug).first()
      if (!style || style.status !== 'published' || !style.publishedDocument)
        throw new ApiError('not_found', 'Style not found')

      const maps = (request as { _maps?: MapsKeyContext })._maps
      if (style.visibility === 'private' && (!maps || Number(maps.teamId) !== Number(style.team_id)))
        throw new ApiError('not_found', 'Style not found')

      let rawDoc: Record<string, unknown>
      let version = Number(style.version)
      if (requestedVersion !== null) {
        const snap = await StyleVersion.where('style_id', style.id).where('version', requestedVersion).first()
        if (!snap)
          throw new ApiError('not_found', `Style version @${requestedVersion} not found`)
        rawDoc = JSON.parse(snap.document) as Record<string, unknown>
        version = Number(snap.version)
      }
      else {
        rawDoc = JSON.parse(style.publishedDocument) as Record<string, unknown>
      }

      const callerKey = request.headers.get('x-mapshq-key')
        ?? (request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() || undefined)
        ?? (request.get('key') as string | undefined)
      const embedKey = maps?.key?.kind === 'publishable' || callerKey?.startsWith('mapshq_pk_') ? callerKey : undefined
      const styleCfg = config.mapshq.styles
      const personalized = personalizeStyleDocument(rawDoc, {
        key: embedKey,
        glyphsUrl: styleCfg.glyphsUrl || undefined,
        spriteUrl: styleCfg.spriteUrl || undefined,
        language: parseLanguage(name => request.get(name) as string | null | undefined),
      })
      const body = JSON.stringify(personalized, null, 2)
      const etag = `"${styleContentHash(body).slice(0, 16)}"`
      const isPrivate = style.visibility === 'private' || Boolean(embedKey)
      const cacheControl = requestedVersion !== null
        ? `${isPrivate ? 'private' : 'public'}, max-age=31536000, immutable`
        : `${isPrivate ? 'private' : 'public'}, max-age=300, must-revalidate`

      if (request.headers.get('if-none-match') === etag) {
        return new Response(null, {
          status: 304,
          headers: { 'ETag': etag, 'Cache-Control': cacheControl, 'X-MapsHQ-Style-Version': String(version) },
        })
      }

      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'ETag': etag,
          'Cache-Control': cacheControl,
          'X-MapsHQ-Style-Version': String(version),
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
