import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { actingAs } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { config } from '@stacksjs/config'
import Team from '../../../app/Models/Team'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

const originalVersion = config.mapshq.legal.termsVersion
let carol: { id: number }
let carolTeam: { id: number }

describe('terms of service acceptance (#87)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    carol = await User.create({ name: 'Carol', email: 'carol@example.test', password: 'correct horse battery staple' })
    carolTeam = await Team.create({ name: 'Carol Co' })
    await TeamMember.create({ team_id: carolTeam.id, user_id: carol.id, role: 'owner', status: 'active' })
  }, 60_000)

  afterEach(() => {
    config.mapshq.legal.termsVersion = originalVersion
  })

  it('reports that a new team must accept the current terms', async () => {
    const res = await actingAs(carol).get('/api/legal/terms')
    expect(res.status).toBe(200)
    const body = await res.json() as { data: { current: string, accepted: string | null, required: boolean } }
    expect(body.data).toMatchObject({ current: originalVersion, accepted: null, required: true })
  })

  it('holds the dashboard API until the terms are accepted', async () => {
    const res = await actingAs(carol).post('/api/projects', { name: 'Checkout' })
    expect(res.status).toBe(403)
    expect(await res.text()).toContain('terms_not_accepted')
  })

  it('refuses a version other than the one in force', async () => {
    const res = await actingAs(carol).post('/api/legal/terms/accept', { version: 'not-the-current-one' })
    expect(res.status).toBe(409)
    const team = await Team.find(carolTeam.id) as any
    expect(team.terms_version ?? team.termsVersion ?? null).toBeNull()
  })

  it('records the accepted version and time on the team', async () => {
    const before = Date.now()
    const res = await actingAs(carol).post('/api/legal/terms/accept', { version: originalVersion })
    expect(res.status).toBe(200)
    const team = await Team.find(carolTeam.id) as any
    expect(team.terms_version ?? team.termsVersion).toBe(originalVersion)
    const at = new Date(team.terms_accepted_at ?? team.termsAcceptedAt).getTime()
    expect(at).toBeGreaterThanOrEqual(before - 1000)
    expect((await actingAs(carol).post('/api/projects', { name: 'Checkout' })).status).toBe(201)
  })

  it('asks again when legal.termsVersion is raised', async () => {
    config.mapshq.legal.termsVersion = `${originalVersion}.next`
    const res = await actingAs(carol).post('/api/projects', { name: 'Signup' })
    expect(res.status).toBe(403)
    const status = await (await actingAs(carol).get('/api/legal/terms')).json() as { data: { required: boolean, accepted: string } }
    expect(status.data).toMatchObject({ required: true, accepted: originalVersion })
  })

  it('cannot be set through the teams API', async () => {
    await expect((async () => Team.update(carolTeam.id, { termsVersion: 'forged' } as never))()).rejects.toThrow('fillable')
  })
})
