import { afterAll, describe, expect, it } from 'bun:test'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'

afterAll(() => {
  resetThrottle()
})

describe('hosted drop-in autocomplete script (#131)', () => {
  it('serves /v1/autocomplete.js and immutable /v1/autocomplete@1.js with ETag/304 and custom element registration', async () => {
    const pinned = await http.get('/v1/autocomplete/v1.js')
    expect(pinned.status).toBe(200)
    expect(pinned.headers.get('content-type')).toContain('application/javascript')
    expect(pinned.headers.get('cache-control')).toContain('immutable')
    const etag = pinned.headers.get('etag')
    expect(etag).toBeTruthy()
    const body = await pinned.text()
    expect(body).toContain('mapshq-autocomplete')
    expect(body).toContain('mapshq:select')
    expect(body).toContain('mapshq:ratelimit')
    expect(body).toContain('Get a free API key')
    expect(Bun.gzipSync(Buffer.from(body)).byteLength).toBeLessThan(80_000)

    const notMod = await http.get('/v1/autocomplete/v1.js', { headers: { 'If-None-Match': etag! } })
    expect(notMod.status).toBe(304)

    const latest = await http.get('/v1/autocomplete.js')
    expect(latest.status).toBe(200)
    expect(latest.headers.get('cache-control')).toContain('must-revalidate')
  })
})
