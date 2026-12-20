import type { RouteManifest } from '@stacksjs/hq'
import { beforeAll, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'

/**
 * The route manifest `buddy hq:sync` sends StatusHQ (#106): the probes it
 * lists are the only routes StatusHQ asks for, so a route that must not be
 * probed has to be left out of it, with the reason.
 */

let manifest: RouteManifest

describe('StatusHQ route manifest (#106)', () => {
  beforeAll(async () => {
    // A request boots the app as a deploy does, so its routes are registered.
    await http.get('/api/health/data')
    const { collectRouteManifest } = await import('@stacksjs/buddy/hq-routes' as string) as { collectRouteManifest: () => Promise<RouteManifest> }
    manifest = await collectRouteManifest()
  }, 60_000)

  it('lists the public routes, the guarded ones and the pages', () => {
    const kinds = new Set(manifest.checks.map(c => c.kind))
    for (const kind of ['page', 'public', 'guard'])
      expect(kinds.has(kind as never)).toBe(true)
    expect(manifest.checks.length).toBeGreaterThan(100)
    expect(manifest.checks).toContainEqual(expect.objectContaining({ method: 'GET', path: '/api/health/data', expect: ['200'] }))
  })

  it('probes no route it would have to fill in, sign or run', () => {
    for (const check of manifest.checks) {
      expect(check.path).not.toMatch(/[{:*]/)
      expect(check.path).not.toMatch(/webhook/i)
      // A write is only ever asked without credentials or with an empty body, so it is refused, never run.
      if (check.method !== 'GET' && check.method !== 'HEAD') {
        expect(['guard', 'validation']).toContain(check.kind)
        expect(check.send).toBe('empty-json')
      }
    }
  })

  it('leaves out the payment webhook and the retrieve that names an address, saying why', () => {
    const skipped = (path: string) => manifest.skipped.find(s => s.path === path)
    expect(skipped('/webhooks/payments')?.reason).toMatch(/webhook/)
    expect(manifest.skipped.find(s => /^\/v1\/retrieve\/[{:]/.test(s.path))?.reason).toMatch(/path parameters/)
    for (const left of manifest.skipped)
      expect(manifest.checks.some(c => c.method === left.method && c.path === left.path)).toBe(false)
  })
})
