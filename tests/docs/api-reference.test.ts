import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { loadPublicV1OpenApi, TRY_IT_PRESETS } from '../../app/Support/v1OpenApi'

const ROOT = join(import.meta.dir, '..', '..')

describe('generated /v1 API reference (#119)', () => {
  it('loads every /v1 route from the generated OpenAPI spec with auth, rate-limit headers, and shared schemas', () => {
    const generated = JSON.parse(readFileSync(join(ROOT, 'storage/framework/api/openapi.json'), 'utf8')) as {
      paths: Record<string, unknown>
    }
    const expectedV1Paths = Object.keys(generated.paths)
      .filter(p => p === '/v1' || p.startsWith('/v1/'))
      .sort()

    const doc = loadPublicV1OpenApi(ROOT)

    expect(doc.openapi).toMatch(/^3\.1\./)
    expect(Object.keys(doc.paths).sort()).toEqual(expectedV1Paths)
    expect(Object.keys(doc.paths).length).toBeGreaterThanOrEqual(70)

    // Non-/v1 internal/dashboard routes stay out of the public reference.
    expect(Object.keys(doc.paths).every(p => p === '/v1' || p.startsWith('/v1/'))).toBe(true)

    // Public authentication schemes & shared result/problem schemas are present.
    expect(doc.components?.securitySchemes).toHaveProperty('mapsHqKey')
    expect(doc.components?.schemas).toHaveProperty('GeocodingResult')
    expect(doc.components?.schemas).toHaveProperty('Problem')

    // Rate-limit headers are documented on 2xx and 429 responses.
    const suggest = doc.paths['/v1/suggest']?.get as {
      parameters?: Array<{ name: string }>
      responses?: Record<string, { headers?: Record<string, unknown> }>
    }
    expect(suggest?.parameters?.some(p => p.name === 'q')).toBe(true)
    expect(suggest?.responses?.['200']?.headers).toHaveProperty('X-RateLimit-Limit')
    expect(suggest?.responses?.['429']?.headers).toHaveProperty('X-RateLimit-Remaining')
  })

  it('ships resources/views/api-reference.stx wired to <ApiReference>, version selector, raw spec URL, and safe Try it panel', () => {
    const view = readFileSync(join(ROOT, 'resources/views/api-reference.stx'), 'utf8')
    expect(view).toContain('<ApiReference :spec="v1Spec" :baseUrl="apiUrl" :headingLevel="2" />')
    expect(view).toContain('/v1/openapi.json')
    expect(view).toContain('#schema-geocodingresult')
    expect(view).toContain('X-MapsHQ-Key')
    expect(view).toContain('data-api-try-it="1"')
    expect(view).toContain('id="api-version-select"')
    // Secret keys are explicitly blocked from page source and browser Try-it requests.
    expect(view).toContain("startsWith('mapshq_sk_')")
    // No raw hex colors (#114).
    expect(view).not.toMatch(/#[0-9a-fA-F]{6}\b/)
  })

  it('exposes curated Try it presets without secret credentials', () => {
    expect(TRY_IT_PRESETS.length).toBeGreaterThanOrEqual(4)
    expect(TRY_IT_PRESETS.some(p => p.path === '/v1/suggest')).toBe(true)
    expect(TRY_IT_PRESETS.some(p => p.path === '/v1/search')).toBe(true)
    expect(TRY_IT_PRESETS.some(p => p.path === '/v1/reverse')).toBe(true)
    expect(TRY_IT_PRESETS.some(p => p.path === '/v1/openapi.json')).toBe(true)
  })

  it('server-renders resources/views/api-reference.stx with all /v1 endpoints and zero secret keys in HTML', async () => {
    const html = await renderTemplate(join(ROOT, 'resources/views/api-reference.stx'), {
      options: await loadStxConfig(),
      context: { params: {}, query: {}, __stx_strict_hydration: true },
    })

    expect(html).toContain('/v1/suggest')
    expect(html).toContain('/v1/search')
    expect(html).toContain('/v1/reverse')
    expect(html).toContain('/v1/directions')
    expect(html).toContain('/v1/tiles.json')
    expect(html).toContain('GeocodingResult')
    expect(html).toContain('X-MapsHQ-Key')
    expect(html).toContain('data-api-try-it="1"')
    expect(html).toContain('data-api-reference="1"')
    expect(html).not.toMatch(/mapshq_sk_[a-zA-Z0-9_-]{8,}/)

    // The page has one title: the reference's own sits a level below it (#229).
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1)
    expect(html).toContain('<h2 class="stx-api-h1">')
  }, 15_000)
})
