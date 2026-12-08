import { describe, expect, it } from 'bun:test'
import { operationSecurity } from '@stacksjs/api'
import auth from '../../../config/auth'
import security, { SECRET_ONLY_SCOPES } from '../../../config/security'
import { KEY_SCOPES, PUBLISHABLE_SCOPES } from '../../../app/Support/apiKeys'

const openapi = (security as { api: { openapi: { securitySchemes: Record<string, { name?: string, in?: string }>, middleware: Record<string, unknown> } } }).api.openapi

// #65: how the OpenAPI document says a /v1 route is authenticated.
describe('OpenAPI security for MapsHQ keys', () => {
  it('lists exactly the scopes a publishable key cannot hold as secret-only', () => {
    expect([...SECRET_ONLY_SCOPES].sort()).toEqual(KEY_SCOPES.filter(s => !PUBLISHABLE_SCOPES.includes(s)).sort())
  })

  it('names the header the key middleware reads', () => {
    expect(openapi.securitySchemes.mapsHqKey).toMatchObject({ in: 'header', name: auth.apiKeys!.header })
    expect(openapi.securitySchemes.mapsHqKeyQuery).toMatchObject({ in: 'query', name: 'key' })
  })

  it('offers the URL key on routes a publishable key may call', () => {
    for (const scope of PUBLISHABLE_SCOPES)
      expect(operationSecurity([`mapsKey:${scope}`], openapi as never).security).toEqual([{ mapsHqKey: [] }, { mapsHqKeyQuery: [] }])
  })

  it('maps every secret-only scope to the header alone', () => {
    for (const scope of SECRET_ONLY_SCOPES)
      expect(openapi.middleware[`mapsKey:${scope}`]).toBe('mapsHqKey')
  })

  it('documents the playground through its session middleware, not a key', () => {
    expect(operationSecurity(['auth', 'playgroundKey:geocode'], openapi as never).security).toEqual([{ bearerAuth: [] }, { cookieAuth: [] }])
  })
})
