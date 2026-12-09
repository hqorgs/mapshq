import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { problemResponse, problemResponses } from '../../Support/ApiError'

let cachedSpec: { body: string, etag: string } | null = null

function loadOpenApiSpec(): { body: string, etag: string } {
  if (cachedSpec) return cachedSpec
  const specPath = join(process.cwd(), 'docs/openapi/v1.skeleton.json')
  const body = readFileSync(specPath, 'utf8')
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
  cachedSpec = { body, etag }
  return cachedSpec
}

/**
 * `GET /v1/openapi.json`: serves the public OpenAPI 3.1 contract document for
 * code generators, Swagger/Scalar viewers, Postman imports, and AI agents.
 */
export default new Action({
  name: 'OpenApiSpecAction',
  description: 'Public OpenAPI 3.1 specification for the MapsHQ v1 API',
  method: 'GET',

  responses: {
    200: { description: 'OpenAPI 3.1 JSON specification' },
    304: { description: 'Unchanged since the ETag sent in If-None-Match' },
    ...problemResponses('internal_error'),
  },

  async handle(request) {
    try {
      const { body, etag } = loadOpenApiSpec()
      const headers = new Headers({
        'Content-Type': 'application/openapi+json; charset=utf-8',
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
