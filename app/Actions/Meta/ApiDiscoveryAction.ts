import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1`: public, unauthenticated discovery index for the MapsHQ v1 API.
 * Points developers, SDKs, and AI agents directly at the live OpenAPI spec,
 * keyless public endpoints, authentication schemes, and signup URL.
 */
export default new Action({
  name: 'ApiDiscoveryAction',
  description: 'Public discovery document for the MapsHQ v1 API',
  method: 'GET',

  responses: {
    200: { description: 'MapsHQ v1 API discovery metadata' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
    ...problemResponses('internal_error'),
  },

  async handle(request) {
    try {
      const origin = new URL(request.url).origin
      const pub = config.mapshq.suggest.public
      const payload = {
        name: 'MapsHQ API',
        version: 'v1',
        openapi_url: `${origin}/v1/openapi.json`,
        docs_url: 'https://mapshq.org/docs',
        signup_url: pub.signupUrl,
        upgrade_url: upgradeUrl(),
        authentication: {
          header: 'X-MapsHQ-Key',
          bearer: 'Authorization: Bearer <api_key_or_client_token>',
          query: 'key',
          client_tokens: '/v1/tokens',
        },
        public_access: {
          enabled: pub.enabled,
          endpoints: ['/v1/suggest', '/v1/retrieve/{id}'],
          rate_limit_per_hour: pub.perHour,
        },
        capabilities: {
          formats: ['json', 'geojson'],
          field_projection: true,
          idempotency_key: true,
          bulk_max_items: config.mapshq.bulk.maxItems,
        },
        endpoints: {
          openapi: '/v1/openapi.json',
          suggest: '/v1/suggest',
          retrieve: '/v1/retrieve/{id}',
          search: '/v1/search',
          reverse: '/v1/reverse',
          verify: '/v1/verify',
          bulk_geocode: '/v1/geocode/bulk',
          bulk_verify: '/v1/verify/bulk',
          batch: '/v1/batch',
          tokens: '/v1/tokens',
          mcp: '/v1/mcp',
          autocomplete_script: '/v1/autocomplete.js',
          directions: '/v1/directions',
          matrix: '/v1/matrix',
          isochrone: '/v1/isochrone',
          elevation: '/v1/elevation',
          timezone: '/v1/timezone',
          boundaries: '/v1/boundaries',
          ip: '/v1/ip',
          usage: '/v1/usage',
        },
      }
      const body = JSON.stringify(payload)
      const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
      const headers = new Headers({
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=300',
        'ETag': etag,
        'Vary': 'Accept-Encoding',
      })
      const inm = request.headers.get('if-none-match')
      if (inm) {
        const matched = inm.trim() === '*' || inm.split(',').some(tag => tag.trim().replace(/^W\//i, '') === etag)
        if (matched)
          return new Response(null, { status: 304, headers })
      }
      return new Response(body, { status: 200, headers })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
