import { beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { refreshDatabase } from '@stacksjs/testing/database'
import RequireMapsKey from '../../../app/Middleware/RequireMapsKey'
import { featureProject } from '../../fixtures/keys'

/**
 * The key middleware's cost on every `/v1` request (#74): with its caches warm
 * (the key lookup, the project's team, the team's suspension and plan), it
 * must add under 1 ms at p95. Measured on the middleware alone, so routing,
 * the action and the network are not in the number.
 */
describe('key middleware overhead (#74)', () => {
  let plaintext = ''

  beforeAll(async () => {
    await refreshDatabase()
    const { projectId } = await featureProject()
    plaintext = (await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'Overhead', kind: 'secret', scopes: ['geocode'] })).plaintext
  }, 60_000)

  function request(): Request {
    const req = new Request('http://localhost/v1/suggest?q=pennsy', { headers: { 'X-MapsHQ-Key': plaintext } })
    Object.assign(req, { _middlewareParams: { mapsKey: 'geocode' } })
    return req
  }

  it('adds under 1 ms at p95 with a warm cache', async () => {
    for (let i = 0; i < 200; i++)
      await RequireMapsKey.handle(request() as never)

    const samples: number[] = []
    for (let i = 0; i < 2000; i++) {
      const req = request()
      const start = performance.now()
      await RequireMapsKey.handle(req as never)
      samples.push(performance.now() - start)
      expect((req as unknown as { _maps?: unknown })._maps).toBeDefined()
    }
    samples.sort((a, b) => a - b)
    const p95 = samples[Math.floor(samples.length * 0.95)]!
    const p50 = samples[Math.floor(samples.length * 0.5)]!
    console.log(`RequireMapsKey warm: p50 ${p50.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms`)
    expect(p95).toBeLessThan(1)
  })
})
