import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import Style from '../../Models/Style'
import { BUILTIN_STYLE_IDS, buildBuiltinStyle, installedTsMapsVersion } from '../../Tiles/styles'
import { problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/styles` (#162): lists available built-in MapsHQ map styles with
 * their current versions and URLs. Hybrid is reported as unavailable until
 * imagery is decided (#167).
 */
export default new Action({
  name: 'ListStylesAction',
  description: 'List built-in hosted map styles',
  method: 'GET',

  responses: {
    200: { description: '`{ styles: [{ id, name, version, url, versioned_url, available, ts_maps_version }] }`' },
    ...problemResponses('internal_error'),
  },

  async handle() {
    try {
      const origin = String(config.app.url || 'https://api.mapshq.org').replace(/\/$/, '')
      const stored = await Style.where('owner', 'builtin').get()
      const bySlug = new Map(stored.map(s => [s.slug, s]))
      const fallbackTsMaps = installedTsMapsVersion()

      const items = BUILTIN_STYLE_IDS.map((id) => {
        const row = bySlug.get(id)
        const version = row ? Number(row.version) : 1
        const hash = row?.contentHash ?? buildBuiltinStyle(id).contentHash
        return {
          id,
          name: row?.name ?? `MapsHQ ${id[0]!.toUpperCase()}${id.slice(1)}`,
          version,
          available: true,
          url: `${origin}/v1/styles/${id}.json`,
          versioned_url: `${origin}/v1/styles/${id}@${version}.json`,
          etag: `"${hash.slice(0, 16)}"`,
          ts_maps_version: row?.tsMapsVersion ?? fallbackTsMaps,
        }
      })

      items.push({
        id: 'hybrid' as never,
        name: 'MapsHQ Hybrid',
        version: 0,
        available: config.mapshq.styles.hybridAvailable,
        url: `${origin}/v1/styles/hybrid.json`,
        versioned_url: `${origin}/v1/styles/hybrid@0.json`,
        etag: '',
        ts_maps_version: fallbackTsMaps,
      })

      return new Response(JSON.stringify({ styles: items }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=300',
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
