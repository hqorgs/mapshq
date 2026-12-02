import { describe, expect, it } from 'bun:test'
import { IndexUnavailableError } from '../../../app/Search/StreetIndex'
import { API_ERRORS, ApiError, problemResponse, toApiError } from '../../../app/Support/ApiError'

describe('API error model (#63)', () => {
  for (const [code, { status, title }] of Object.entries(API_ERRORS)) {
    it(`renders ${code} as ${status} problem+json`, async () => {
      const res = problemResponse(new ApiError(code as keyof typeof API_ERRORS), 'req_abc12345')
      expect(res.status).toBe(status)
      expect(res.headers.get('content-type')).toBe('application/problem+json')
      expect(await res.json()).toEqual({ type: `https://mapshq.org/errors/${code}`, title, status, code, detail: title, request_id: 'req_abc12345' })
    })
  }

  it('names the parameter, the upgrade URL and Retry-After when given', async () => {
    const bad = await problemResponse(new ApiError('invalid_parameter', 'limit must be 1 to 10', { param: 'limit' })).json() as Record<string, unknown>
    expect(bad.param).toBe('limit')
    const quota = problemResponse(new ApiError('quota_exceeded', undefined, { upgradeUrl: 'https://mapshq.org/pricing', retryAfter: 3600 }))
    expect(quota.headers.get('retry-after')).toBe('3600')
    expect((await quota.json() as Record<string, unknown>).upgrade_url).toBe('https://mapshq.org/pricing')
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

describe('the OpenAPI skeleton matches the code', () => {
  it('lists exactly the error catalogue', async () => {
    const spec = await Bun.file(new URL('../../../docs/openapi/v1.skeleton.json', import.meta.url)).json() as { components: { schemas: { Problem: { properties: { code: { enum: string[] } } } } } }
    expect([...spec.components.schemas.Problem.properties.code.enum].sort()).toEqual(Object.keys(API_ERRORS).sort())
  })
})
