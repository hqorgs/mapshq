import { describe, expect, it } from 'bun:test'
import { IndexUnavailableError } from '../../../app/Search/StreetIndex'
import { API_ERRORS, ApiError, problemResponse, problemResponses, toApiError, validationProblem } from '../../../app/Support/ApiError'

describe('API error model (#63)', () => {
  for (const [code, { status, title }] of Object.entries(API_ERRORS)) {
    it(`renders ${code} as ${status} problem+json`, async () => {
      const res = problemResponse(new ApiError(code as keyof typeof API_ERRORS), 'req_abc12345')
      expect(res.status).toBe(status)
      expect(res.headers.get('content-type')).toBe('application/problem+json')
      const statusUrl = status >= 500 ? { status_url: 'https://status.mapshq.org' } : {}
      expect(await res.json()).toEqual({ type: `https://mapshq.org/errors/${code}`, title, status, code, detail: title, request_id: 'req_abc12345', ...statusUrl })
    })
  }

  it('names the parameter, signup URL, upgrade URL and Retry-After when given', async () => {
    const bad = await problemResponse(new ApiError('invalid_parameter', 'limit must be 1 to 10', { param: 'limit' })).json() as Record<string, unknown>
    expect(bad.param).toBe('limit')
    const quota = problemResponse(new ApiError('quota_exceeded', undefined, { signupUrl: 'https://mapshq.org/register', upgradeUrl: 'https://mapshq.org/pricing', retryAfter: 3600 }))
    expect(quota.headers.get('retry-after')).toBe('3600')
    expect(await quota.json() as Record<string, unknown>).toMatchObject({
      signup_url: 'https://mapshq.org/register',
      upgrade_url: 'https://mapshq.org/pricing',
    })
  })

  it('maps engine unavailability to 503 and hides everything else', async () => {
    expect(toApiError(new IndexUnavailableError()).code).toBe('unavailable')
    const res = problemResponse(new Error('SQLITE_IOERR at /srv/maps/addr-eu.sqlite, key sk_live_123'))
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(text).not.toContain('SQLITE')
    expect(text).not.toContain('/srv')
    expect(text).not.toContain('sk_live')
  })
})

describe('framework validation and OpenAPI (#63)', () => {
  it('renders a validation failure as invalid_parameter naming the first parameter', async () => {
    const res = validationProblem({ q: ['q must be at most 200 characters.'], limit: ['bad'] }, 'req-1')
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toBe('application/problem+json')
    expect(await res.json()).toMatchObject({ code: 'invalid_parameter', param: 'q', detail: 'q must be at most 200 characters.', request_id: 'req-1' })
  })

  it('documents each status once, as a problem body, naming every code it can carry', () => {
    const r = problemResponses('missing_key', 'invalid_key', 'unavailable')
    expect(Object.keys(r)).toEqual(['401', '503'])
    expect(r[401]!.description).toBe('API key required (missing_key); invalid_key')
    expect(r[503]!.contentType).toBe('application/problem+json')
    expect((r[503]!.schema.properties as any).code.enum).toEqual(Object.keys(API_ERRORS))
  })
})

describe('the OpenAPI skeleton matches the code', () => {
  it('lists exactly the error catalogue', async () => {
    const spec = await Bun.file(new URL('../../../docs/openapi/v1.skeleton.json', import.meta.url)).json() as { components: { schemas: { Problem: { properties: { code: { enum: string[] } } } } } }
    expect([...spec.components.schemas.Problem.properties.code.enum].sort()).toEqual(Object.keys(API_ERRORS).sort())
  })
})
