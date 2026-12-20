import { beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { listRegisteredRoutes } from '@stacksjs/router'
import { actingAs, featureTest, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

/**
 * Every admin API route refuses anyone who is not staff (#126): read from the
 * router's own registry, so a route added to the admin group later is checked
 * without anyone listing it here. A signed-out request gets 401, and a
 * signed-in customer 403, before any handler runs.
 */
let customer: { id: number }

beforeAll(async () => {
  await refreshDatabase()
  const user = await User.create({ name: 'someone', email: 'someone@customer.test', password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  customer = user
  // The first request loads the route files into the registry.
  await http.get('/api/admin/builds')
}, 60_000)

function adminRoutes(): Array<{ method: string, path: string }> {
  const seen = new Set<string>()
  return listRegisteredRoutes()
    .map(r => ({ method: String(r.method || 'GET').toUpperCase(), path: String(r.path || '') }))
    .filter(r => r.path.startsWith('/api/admin/') && r.method !== 'HEAD' && r.method !== 'OPTIONS')
    .filter(r => !seen.has(`${r.method} ${r.path}`) && seen.add(`${r.method} ${r.path}`))
}

describe('admin API access (#126)', () => {
  it('finds the whole admin group in the registry', () => {
    const routes = adminRoutes()
    expect(routes.length).toBeGreaterThanOrEqual(35)
    expect(routes).toContainEqual({ method: 'POST', path: '/api/admin/release/rollback' })
    expect(routes).toContainEqual({ method: 'DELETE', path: '/api/admin/instances/{id}' })
  })

  it('refuses a signed-out request and a signed-in customer on every admin route', async () => {
    const wrong: string[] = []
    for (const { method, path } of adminRoutes()) {
      const url = path.replace(/\{[^}]+\}/g, '1')
      const anonymous = await featureTest().request(method, url, method === 'GET' ? {} : { body: { reason: 'access check' } })
      const signedIn = await actingAs(customer).request(method, url, method === 'GET' ? {} : { body: { reason: 'access check' } })
      if (anonymous.status !== 401) wrong.push(`${method} ${path}: signed out got ${anonymous.status}`)
      if (signedIn.status !== 403) wrong.push(`${method} ${path}: customer got ${signedIn.status}`)
    }
    expect(wrong).toEqual([])
  }, 60_000)
})
