import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let key: string

beforeAll(async () => {
  await freshBillingState()
  const { projectId } = await testProject('Categories Test')
  const created = await createApiKey({
    owner: { type: 'Project', id: projectId },
    name: 'cat-key',
    kind: 'secret',
    scopes: ['geocode'],
  })
  key = created.plaintext
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  resetThrottle()
  await flushUsage()
})

describe('GET /v1/categories (#151)', () => {
  it('returns the public taxonomy matching resources/search/categories.json with localized labels', async () => {
    const raw = JSON.parse(readFileSync(join(import.meta.dir, '../../resources/search/categories.json'), 'utf8')) as Array<{ id: string, labels: Record<string, string> }>

    const en = await http.get('/v1/categories', { headers: { 'X-MapsHQ-Key': key } })
    expect(en.status).toBe(200)
    const enBody = await en.json() as { categories: Array<{ id: string, label: string }> }
    expect(enBody.categories.map(c => c.id)).toEqual(raw.map(c => c.id))
    expect(enBody.categories.find(c => c.id === 'coffee')?.label).toBe('Coffee & Cafe')

    const fr = await http.get('/v1/categories?language=fr', { headers: { 'X-MapsHQ-Key': key } })
    expect(fr.status).toBe(200)
    const frBody = await fr.json() as { categories: Array<{ id: string, label: string }> }
    expect(frBody.categories.find(c => c.id === 'pharmacy')?.label).toBe('Pharmacie')
  })
})
