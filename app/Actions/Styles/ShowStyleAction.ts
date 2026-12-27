import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import Style from '../../Models/Style'
import StyleVersion from '../../Models/StyleVersion'
import { BUILTIN_STYLE_IDS, buildBuiltinStyle, personalizeStyleDocument, styleContentHash } from '../../Tiles/styles'
import { documentedParams } from '../../Search/paramDocs'
import { parseLanguage } from '../../Search/params'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/styles/{spec}` (#162): serves a built-in hosted style document
 * (`light.json`, `dark.json`, `light@1.json`, `dark@1.json`).
 *
 * - Versioned URLs carry immutable cache lifetimes (`max-age=31536000, immutable`).
 * - Latest aliases carry short cache lifetimes with ETag revalidation (`304`).
 * - Source URLs pointing at `tiles.mapshq.org` carry the caller's key when present.
 */
export default new Action({
  name: 'ShowStyleAction',
  description: 'Serve a built-in hosted Mapbox Style Spec document',
  method: 'GET',

  validations: documentedParams('language'),

  responses: {
    200: { description: 'Mapbox GL Style Spec v8 JSON document' },
    304: { description: 'Not Modified (ETag matched)' },
    ...problemResponses('invalid_parameter', 'not_found', 'internal_error'),
  },

  async handle(request) {
    try {
      const rawSpec = String(request.getParam?.('spec') ?? '').trim()
      const match = /^([a-z0-9-]+)(?:@(\d+))?\.json$/i.exec(rawSpec)
      if (!match)
        throw new ApiError('not_found', `Style "${rawSpec}" not found`)

      const slug = match[1]!.toLowerCase()
      const requestedVersion = match[2] ? Number(match[2]) : null
      if (slug === 'hybrid' && !config.mapshq.styles.hybridAvailable)
        throw new ApiError('not_found', 'Hybrid style is not yet available pending imagery source decision')
      if (!(BUILTIN_STYLE_IDS as readonly string[]).includes(slug))
        throw new ApiError('not_found', `Unknown built-in style "${slug}"`)

      // Extract caller's raw key so source URLs carry it per the tile access policy (#159/#162).
      const callerKey = request.headers.get('x-mapshq-key')
        ?? (request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() || undefined)
        ?? (request.get('key') as string | undefined)
      const maps = (request as { _maps?: MapsKeyContext })._maps
      const embedKey = maps?.key?.kind === 'publishable' || callerKey?.startsWith('mapshq_pk_') ? callerKey : undefined

      let baseDoc: Record<string, unknown>
      let version = 1
      const stored = await Style.where('owner', 'builtin').where('slug', slug).first()
      if (requestedVersion !== null) {
        if (stored) {
          const ver = await StyleVersion.where('style_id', stored.id).where('version', requestedVersion).first()
          if (!ver)
            throw new ApiError('not_found', `Style "${slug}@${requestedVersion}" not found`)
          baseDoc = JSON.parse(ver.document) as Record<string, unknown>
          version = Number(ver.version)
        }
        else if (requestedVersion === 1) {
          baseDoc = buildBuiltinStyle(slug as 'light' | 'dark').document
          version = 1
        }
        else {
          throw new ApiError('not_found', `Style "${slug}@${requestedVersion}" not found`)
        }
      }
      else if (stored?.publishedDocument) {
        baseDoc = JSON.parse(stored.publishedDocument) as Record<string, unknown>
        version = Number(stored.version)
      }
      else {
        baseDoc = buildBuiltinStyle(slug as 'light' | 'dark').document
        version = 1
      }

      const styleCfg = config.mapshq.styles
      const personalized = personalizeStyleDocument(baseDoc, {
        key: embedKey,
        glyphsUrl: styleCfg.glyphsUrl || undefined,
        spriteUrl: styleCfg.spriteUrl || undefined,
        language: parseLanguage(name => request.get(name) as string | null | undefined),
      })
      const includeTerrain = request.get('terrain') === 'true' || request.get('terrain') === '1'
      if (includeTerrain) {
        const terrainCfg = config.mapshq.terrain
        const rawOrigin = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
        const origin = /^https?:\/\//i.test(rawOrigin) ? rawOrigin : `https://${rawOrigin}`
        const terrainUrl = embedKey
          ? `${origin}/v1/terrain.json?key=${encodeURIComponent(embedKey)}`
          : `${origin}/v1/terrain.json`
        const sources = (personalized.sources && typeof personalized.sources === 'object')
          ? { ...(personalized.sources as Record<string, unknown>) }
          : {}
        sources['mapshq-terrain'] = {
          type: 'raster-dem',
          url: terrainUrl,
          tileSize: terrainCfg.tileSize,
          encoding: terrainCfg.encoding,
        }
        personalized.sources = sources
        personalized.terrain = { source: 'mapshq-terrain', exaggeration: 1.0 }
      }
      const body = JSON.stringify(personalized, null, 2)
      const etag = `"${styleContentHash(body).slice(0, 16)}"`
      const cacheControl = requestedVersion !== null
        ? (embedKey ? 'private, max-age=31536000, immutable' : 'public, max-age=31536000, immutable')
        : (embedKey ? 'private, max-age=300, must-revalidate' : 'public, max-age=300, must-revalidate')

      if (request.headers.get('if-none-match') === etag) {
        return new Response(null, {
          status: 304,
          headers: {
            'ETag': etag,
            'Cache-Control': cacheControl,
            'X-MapsHQ-Style-Version': String(version),
          },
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
