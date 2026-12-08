import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { actingAs, http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { currentTermsVersion, recordTermsAcceptance } from '../../app/Legal/terms'
import User from '../../app/Models/User'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

let ownerUser: any
let teamId: number
let teamKey: string
let otherTeamKey: string

beforeAll(async () => {
  await freshBillingState()
  const t1 = await testProject('Style Editor Team 1')
  teamId = t1.teamId
  const t2 = await testProject('Style Editor Team 2')

  const k1 = await createApiKey({ owner: { type: 'Project', id: t1.projectId }, name: 't1-tiles', kind: 'secret', scopes: ['tiles'] })
  const k2 = await createApiKey({ owner: { type: 'Project', id: t2.projectId }, name: 't2-tiles', kind: 'secret', scopes: ['tiles'] })
  teamKey = k1.plaintext
  otherTeamKey = k2.plaintext

  ownerUser = await User.create({ name: 'Style Owner', email: 'style-owner@example.test', password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(ownerUser.id)).execute()
  await TeamMember.create({ team_id: teamId, user_id: ownerUser.id, role: 'owner', status: 'active' })
  await recordTermsAcceptance(teamId, currentTermsVersion())
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  resetThrottle()
  await flushUsage()
})

describe('custom map styles and style editor API (#169)', () => {
  it('creates, edits palette, rejects invalid JSON with failing path, publishes, restores versions, enforces privacy and plan limits', async () => {
    // 1. Create a private custom style from base light + palette override
    const createRes = await actingAs(ownerUser).post('/api/styles', {
      name: 'Brand Light',
      baseStyle: 'light',
      visibility: 'private',
      palette: { background: '#112233' },
      publish: true,
    })
    expect(createRes.status).toBe(201)
    const created = await createRes.json() as { data: { id: number, owner: string, slug: string, version: number, document: { layers: Array<{ type: string, paint?: Record<string, unknown> }> } } }
    expect(created.data.version).toBe(1)
    expect(created.data.document.layers.find(l => l.type === 'background')?.paint?.['background-color']).toBe('#112233')

    const stylePath = `/v1/styles/${created.data.owner}/${created.data.slug}.json`

    // 2. Private style readable by owning team's key, refused (404) for another team's key
    const ownFetch = await http.get(stylePath, { headers: { 'X-MapsHQ-Key': teamKey } })
    expect(ownFetch.status).toBe(200)
    const otherFetch = await http.get(stylePath, { headers: { 'X-MapsHQ-Key': otherTeamKey } })
    expect(otherFetch.status).toBe(404)

    // 3. Invalid style document rejected with exact failing path
    const badRes = await actingAs(ownerUser).patch(`/api/styles/${created.data.id}`, {
      document: { version: 8, sources: {}, layers: [{ id: 'bad-layer', type: 'fill', source: 'missing-src' }] },
    })
    expect(badRes.status).toBe(400)
    const badBody = await badRes.json() as { param: string, detail: string }
    expect(badBody.param).toBe('layers[0].source')

    // 4. Edit palette to v2 and publish, then restore v1 -> republishes v1's #112233 background!
    const editRes = await actingAs(ownerUser).patch(`/api/styles/${created.data.id}`, {
      palette: { background: '#445566' },
      visibility: 'public',
    })
    expect(editRes.status).toBe(200)
    const pubRes = await actingAs(ownerUser).post(`/api/styles/${created.data.id}/publish`, { note: 'Darker bg' })
    expect(pubRes.status).toBe(200)

    // Now public: readable by another team's key with v2 background #445566
    const pubFetch = await http.get(stylePath, { headers: { 'X-MapsHQ-Key': otherTeamKey } })
    expect(pubFetch.status).toBe(200)
    const pubDoc = await pubFetch.json() as { layers: Array<{ type: string, paint?: Record<string, unknown> }> }
    expect(pubDoc.layers.find(l => l.type === 'background')?.paint?.['background-color']).toBe('#445566')

    // Restore v1 -> republishes v1 (#112233) as v3
    const restoreRes = await actingAs(ownerUser).post(`/api/styles/${created.data.id}/restore`, { version: 1 })
    expect(restoreRes.status).toBe(200)
    const afterRestore = await http.get(stylePath, { headers: { 'X-MapsHQ-Key': otherTeamKey } })
    expect(afterRestore.status).toBe(200)
    const restoredDoc = await afterRestore.json() as { layers: Array<{ type: string, paint?: Record<string, unknown> }> }
    expect(restoredDoc.layers.find(l => l.type === 'background')?.paint?.['background-color']).toBe('#112233')

    // 5. Enforce Free plan customStyles limit (2): 2nd succeeds, 3rd returns 403 plan_not_entitled
    const second = await actingAs(ownerUser).post('/api/styles', { name: 'Second Style', baseStyle: 'dark' })
    expect(second.status).toBe(201)
    const third = await actingAs(ownerUser).post('/api/styles', { name: 'Third Style', baseStyle: 'light' })
    expect(third.status).toBe(403)
    const thirdBody = await third.json() as { code: string, upgrade_url?: string }
    expect(thirdBody.code).toBe('plan_not_entitled')
    expect(thirdBody.upgrade_url).toBeTruthy()
  })
})
