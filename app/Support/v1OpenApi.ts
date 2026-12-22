import { readFileSync } from 'node:fs'
import { join } from 'node:path'

interface OpenApiDocument {
  openapi: string
  info: Record<string, unknown>
  servers?: Array<Record<string, unknown>>
  tags?: Array<{ name: string, description?: string }>
  paths: Record<string, Record<string, Record<string, unknown>>>
  components?: {
    schemas?: Record<string, unknown>
    securitySchemes?: Record<string, unknown>
    headers?: Record<string, unknown>
  }
}

const PUBLIC_SECURITY_SCHEMES = new Set([
  'mapsHqKey',
  'mapsHqKeyQuery',
  'mapboxAccessToken',
])

const RATE_LIMIT_HEADERS: Record<string, Record<string, unknown>> = {
  'X-RateLimit-Limit': {
    description: 'Maximum requests allowed in the current window for this key.',
    schema: { type: 'integer', example: 300 },
  },
  'X-RateLimit-Remaining': {
    description: 'Requests remaining in the current window before HTTP 429.',
    schema: { type: 'integer', example: 299 },
  },
  'X-RateLimit-Reset': {
    description: 'Unix timestamp (seconds) when the current rate-limit window resets.',
    schema: { type: 'integer', example: 1796836800 },
  },
}

let cachedV1Doc: OpenApiDocument | null = null

/**
 * Build the public MapsHQ `/v1` OpenAPI 3.1 document consumed by `<ApiReference>` (#119).
 *
 * Every `/v1` path, parameter, validation constraint, default, security scheme
 * and error response is read straight from the route-generated
 * `storage/framework/api/openapi.json` (kept fresh by `buddy generate:openapi-spec --check`
 * in CI), then paired with the canonical public response schemas (`GeocodingResult`,
 * `Problem`, `LatLng`, `BatchJob`, `VerifiedAddress`, `WebhookEvent`) and
 * `X-RateLimit-*` response header definitions.
 */
export function loadPublicV1OpenApi(root = process.cwd()): OpenApiDocument {
  if (root === process.cwd() && cachedV1Doc)
    return cachedV1Doc

  const generatedPath = join(root, 'storage/framework/api/openapi.json')
  const skeletonPath = join(root, 'docs/openapi/v1.skeleton.json')

  const generated = JSON.parse(readFileSync(generatedPath, 'utf8')) as OpenApiDocument
  const skeleton = JSON.parse(readFileSync(skeletonPath, 'utf8')) as OpenApiDocument

  const problem = skeleton.components?.schemas?.Problem ? { $ref: '#/components/schemas/Problem' } : undefined

  const v1Paths: OpenApiDocument['paths'] = {}
  const usedTags = new Set<string>()

  for (const [pathKey, pathItem] of Object.entries(generated.paths ?? {})) {
    if (pathKey !== '/v1' && !pathKey.startsWith('/v1/'))
      continue

    const nextPathItem: Record<string, Record<string, unknown>> = {}
    for (const [method, operation] of Object.entries(pathItem ?? {})) {
      if (!operation || typeof operation !== 'object')
        continue
      const tags = Array.isArray(operation.tags) ? operation.tags : []
      for (const tag of tags) {
        if (typeof tag === 'string')
          usedTags.add(tag)
      }

      const responses = (operation.responses && typeof operation.responses === 'object')
        ? { ...(operation.responses as Record<string, Record<string, unknown>>) }
        : {}

      for (const [code, resp] of Object.entries(responses)) {
        if (!resp || typeof resp !== 'object')
          continue
        // Every error has one shape. Named once, the reference links to it; the
        // generated document writes it out in full on each of 380 responses.
        const content = resp.content as Record<string, unknown> | undefined
        if (problem && content?.['application/problem+json'])
          responses[code] = { ...resp, content: { ...content, 'application/problem+json': { schema: problem } } }
        if (code.startsWith('2') || code === '429') {
          const existingHeaders = (resp.headers && typeof resp.headers === 'object')
            ? resp.headers as Record<string, unknown>
            : {}
          responses[code] = {
            ...responses[code],
            headers: {
              ...RATE_LIMIT_HEADERS,
              ...existingHeaders,
            },
          }
        }
      }

      nextPathItem[method] = {
        ...operation,
        responses,
      }
    }
    v1Paths[pathKey] = nextPathItem
  }

  const securitySchemes: Record<string, unknown> = {}
  for (const [name, scheme] of Object.entries(generated.components?.securitySchemes ?? {})) {
    if (PUBLIC_SECURITY_SCHEMES.has(name))
      securitySchemes[name] = scheme
  }

  const tags = (generated.tags ?? []).filter(tag => usedTags.has(tag.name))

  const doc: OpenApiDocument = {
    openapi: generated.openapi || '3.1.0',
    info: {
      title: 'MapsHQ API',
      version: '1.0.0',
      description: 'Generated from MapsHQ routes and action validations (`buddy generate:openapi-spec`). Authenticate with a publishable or secret key in the `X-MapsHQ-Key` header.',
      ...(generated.info ?? {}),
    },
    servers: generated.servers?.length
      ? generated.servers
      : [{ url: 'https://api.mapshq.org', description: 'Production API' }],
    tags,
    paths: v1Paths,
    components: {
      securitySchemes,
      schemas: {
        ...(skeleton.components?.schemas ?? {}),
      },
      headers: RATE_LIMIT_HEADERS,
    },
  }

  if (root === process.cwd())
    cachedV1Doc = doc

  return doc
}

/** Curated endpoints available in the interactive `Try it` panel on `/api-reference`. */
export interface TryItPreset {
  id: string
  method: 'GET'
  path: string
  label: string
  defaultQuery: string
  hint: string
}

export const TRY_IT_PRESETS: TryItPreset[] = [
  {
    id: 'suggest',
    method: 'GET',
    path: '/v1/suggest',
    label: 'GET /v1/suggest',
    defaultQuery: 'q=Unter den Linden 1&country=DE&limit=5',
    hint: 'Address autocomplete (session-billed on retrieve)',
  },
  {
    id: 'search',
    method: 'GET',
    path: '/v1/search',
    label: 'GET /v1/search',
    defaultQuery: 'q=1600 Amphitheatre Parkway&country=US&limit=3',
    hint: 'Forward geocoding returning GeocodingResult objects',
  },
  {
    id: 'reverse',
    method: 'GET',
    path: '/v1/reverse',
    label: 'GET /v1/reverse',
    defaultQuery: 'lat=52.517036&lng=13.38886',
    hint: 'Reverse geocoding from coordinates to nearest address',
  },
  {
    id: 'timezone',
    method: 'GET',
    path: '/v1/timezone',
    label: 'GET /v1/timezone',
    defaultQuery: 'lat=52.517036&lng=13.38886',
    hint: 'IANA timezone lookup from coordinates',
  },
  {
    id: 'openapi',
    method: 'GET',
    path: '/v1/openapi.json',
    label: 'GET /v1/openapi.json',
    defaultQuery: '',
    hint: 'Public OpenAPI 3.1 contract document (no key required)',
  },
]
