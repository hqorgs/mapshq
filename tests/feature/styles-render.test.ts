import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { normalizeVectorStyleLayers } from 'ts-maps'
import { compileExpression, validateStyle } from 'ts-maps/style-spec'
import { flushUsage } from '../../app/Billing/meter'
import { buildAndPersistBuiltinStyles, validateStyleDocument } from '../../app/Tiles/styles'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let pubKey: string
let secretKey: string

beforeAll(async () => {
  await freshBillingState()
  const { projectId } = await testProject('Hosted Styles Test')
  const pk = await createApiKey({
    owner: { type: 'Project', id: projectId },
    name: 'styles-pk',
    kind: 'publishable',
    scopes: ['tiles'],
    allowedOrigins: ['https://example.test'],
  })
  const sk = await createApiKey({
    owner: { type: 'Project', id: projectId },
    name: 'styles-sk',
    kind: 'secret',
    scopes: ['tiles'],
  })
  pubKey = pk.plaintext
  secretKey = sk.plaintext
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  resetThrottle()
  await flushUsage()
})

describe('hosted map styles (#162)', () => {
  it('builds built-in styles from ts-maps, lists them, serves versioned/latest JSON with ETag and validates layers in ts-maps', async () => {
    const built = await buildAndPersistBuiltinStyles()
    expect(built.map(b => b.id)).toEqual(['light', 'dark'])
    expect(built.every(b => b.version >= 1)).toBe(true)

    const listRes = await http.get('/v1/styles', { headers: { 'X-MapsHQ-Key': secretKey } })
    expect(listRes.status).toBe(200)
    const listBody = await listRes.json() as { styles: Array<{ id: string, available: boolean, version: number }> }
    expect(listBody.styles.find(s => s.id === 'light')?.available).toBe(true)
    expect(listBody.styles.find(s => s.id === 'dark')?.available).toBe(true)
    expect(listBody.styles.find(s => s.id === 'hybrid')?.available).toBe(false)

    for (const id of ['light', 'dark'] as const) {
      const res = await http.get(`/v1/styles/${id}.json`, {
        headers: { 'X-MapsHQ-Key': pubKey, 'Origin': 'https://example.test' },
      })
      expect(res.status).toBe(200)
      const etag = res.headers.get('etag')
      expect(etag).toBeTruthy()
      expect(res.headers.get('cache-control')).toContain('must-revalidate')

      const doc = await res.json() as { version: number, sources: Record<string, { url?: string }>, layers: Array<{ id: string }> }
      expect(validateStyleDocument(doc)).toEqual({ valid: true, errors: [] })
      // Every source points to tiles.mapshq.org with the publishable key attached.
      for (const src of Object.values(doc.sources)) {
        expect(src.url).toBeTruthy()
        const u = new URL(src.url!)
        expect(u.hostname).toBe('tiles.mapshq.org')
        expect(u.searchParams.get('key')).toBe(pubKey)
      }
      // ts-maps normalizes all vector layers cleanly with zero missing-layer errors.
      const normalized = normalizeVectorStyleLayers(doc.layers as never)
      expect(normalized.length).toBeGreaterThan(0)

      // ETag revalidation answers 304 Not Modified.
      const notMod = await http.get(`/v1/styles/${id}.json`, {
        headers: { 'X-MapsHQ-Key': pubKey, 'Origin': 'https://example.test', 'If-None-Match': etag! },
      })
      expect(notMod.status).toBe(304)

      // Versioned URL carries immutable caching.
      const verRes = await http.get(`/v1/styles/${id}@1.json`, {
        headers: { 'X-MapsHQ-Key': secretKey },
      })
      expect(verRes.status).toBe(200)
      expect(verRes.headers.get('cache-control')).toContain('immutable')
    }

    // Hybrid is gated and answers 404 until imagery is decided (#167).
    const hybridRes = await http.get('/v1/styles/hybrid.json', { headers: { 'X-MapsHQ-Key': secretKey } })
    expect(hybridRes.status).toBe(404)
  })

  it('splits semicolon-separated names in built-in styles and localizes labels with ?language= (#404)', async () => {
    for (const id of ['light', 'dark'] as const) {
      const baseRes = await http.get(`/v1/styles/${id}.json`, {
        headers: { 'X-MapsHQ-Key': pubKey, 'Origin': 'https://example.test' },
      })
      expect(baseRes.status).toBe(200)
      const baseDoc = await baseRes.json() as { layers: Array<{ id: string, type: string, layout?: Record<string, unknown> }> }
      const basePlace = baseDoc.layers.find(l => l.id === 'place-label')!
      const baseEval = compileExpression(basePlace.layout!['text-field'] as never, 'string')
      expect(validateStyle(baseDoc as never)).toEqual([])
      expect(baseEval.evaluate({ zoom: 3, feature: { type: 1, properties: { name: 'América do Sul;América del Sur' } } })).toBe('América do Sul')
      expect(baseEval.evaluate({ zoom: 3, feature: { type: 1, properties: { name: 'Deutschland', 'name:en': 'Germany' } } })).toBe('Deutschland')

      const deRes = await http.get(`/v1/styles/${id}.json?language=de`, {
        headers: { 'X-MapsHQ-Key': pubKey, 'Origin': 'https://example.test' },
      })
      expect(deRes.status).toBe(200)
      expect(deRes.headers.get('etag')).not.toBe(baseRes.headers.get('etag'))
      const deDoc = await deRes.json() as { metadata?: Record<string, unknown>, layers: Array<{ id: string, type: string, layout?: Record<string, unknown> }> }
      expect(validateStyleDocument(deDoc)).toEqual({ valid: true, errors: [] })
      expect(validateStyle(deDoc as never)).toEqual([])
      expect(normalizeVectorStyleLayers(deDoc.layers as never).length).toBeGreaterThan(0)
      expect(deDoc.metadata?.['mapshq:language']).toBe('de')

      const dePlace = deDoc.layers.find(l => l.id === 'place-label')!
      const deEval = compileExpression(dePlace.layout!['text-field'] as never, 'string')
      expect(deEval.evaluate({ zoom: 4, feature: { type: 1, properties: { name: 'Ελλάδα', 'name:de': 'Griechenland' } } })).toBe('Griechenland')
      expect(deEval.evaluate({ zoom: 4, feature: { type: 1, properties: { name: 'Ελλάδα', name_de: 'Griechenland' } } })).toBe('Griechenland')
      expect(deEval.evaluate({ zoom: 4, feature: { type: 1, properties: { name: 'América do Sul;América del Sur', 'name:de': 'Südamerika;Lateinamerika' } } })).toBe('Südamerika')
      expect(deEval.evaluate({ zoom: 4, feature: { type: 1, properties: { name: 'Ελλάδα', 'name:latin': 'Ellada' } } })).toBe('Ellada')
      expect(deEval.evaluate({ zoom: 4, feature: { type: 1, properties: { name: 'América do Sul;América del Sur' } } })).toBe('América do Sul')
    }

    // Invalid BCP 47 language tag is rejected with 400 invalid_parameter.
    const badRes = await http.get('/v1/styles/light.json?language=not_a_tag!', {
      headers: { 'X-MapsHQ-Key': secretKey },
    })
    expect(badRes.status).toBe(400)
    const badBody = await badRes.json() as { code: string, param?: string }
    expect(badBody.code).toBe('invalid_parameter')
    expect(badBody.param).toBe('language')
  })
})
