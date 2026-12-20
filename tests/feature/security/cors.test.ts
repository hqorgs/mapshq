import { describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'

/**
 * CORS stays where it belongs (#97). The public API answers any origin, as a
 * browser key is meant to be used from customers' sites, and never with
 * credentials, so a session cookie is not sent with it. Anything the router
 * did not match answers no origin at all: bun-router 0.1.25 put a wildcard
 * policy on every 404, 405 and uncaught 500 whatever `config/cors.ts` said.
 */
const FROM = { headers: { Origin: 'https://elsewhere.example' } }

describe('CORS (#97)', () => {
  it('lets any origin read the public API, without credentials', async () => {
    const res = await http.get('/v1/suggest', { query: { q: 'pennsy' }, ...FROM })
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
  })

  it('answers no origin on a path no route matches', async () => {
    const res = await http.get('/no-such-page-anywhere', FROM)
    expect(res.status).toBe(404)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    expect(res.headers.get('access-control-allow-methods')).toBeNull()
  })

  it('answers no origin on a method a route does not take', async () => {
    const res = await http.get('/login', FROM)
    expect(res.status).toBe(405)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })
})
