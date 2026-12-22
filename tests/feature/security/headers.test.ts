import { beforeAll, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'

/**
 * Every kind of answer carries the security headers (#97): an
 * Action's JSON, the API, and the ones no code here writes. The framework's
 * own health answers and its 404 and 405 went out without them until
 * stacksjs/stacks#3724.
 */
const ANSWERS: Array<[what: string, path: string, statuses: number[]]> = [
  ['an API answer', '/v1/suggest', [200]],
  ['an API refusal', '/v1/retrieve/not-an-id', [400, 404]],
  // With no engine or release beside the test, both say so.
  ['the health check', '/api/health', [200, 503]],
  ['an Action\'s JSON', '/api/health/data', [200, 503]],
  ['a path no route matches', '/no-such-page-anywhere', [404]],
  ['a method a route does not take', '/login', [405]],
]

describe('security headers (#97)', () => {
  beforeAll(async () => {
    await refreshDatabase()
  }, 60_000)

  for (const [what, path, statuses] of ANSWERS) {
    it(`are on ${what}`, async () => {
      const res = await http.get(path)
      expect(statuses).toContain(res.status)
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
      expect(res.headers.get('x-frame-options')).toBeTruthy()
      expect(res.headers.get('referrer-policy')).toBeTruthy()
    })
  }
})
