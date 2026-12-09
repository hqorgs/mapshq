import process from 'node:process'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { bootAppListeners } from '@stacksjs/events'
import { resetRateLimiters } from '@stacksjs/router'
import { actingAs, http } from '@stacksjs/testing'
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

describe('signing up agrees to the terms (#87)', () => {
  beforeAll(async () => {
    await bootAppListeners({ base: process.cwd() })
  })

  beforeEach(() => {
    resetRateLimiters()
  })

  /**
   * What the register form posts, as long after rendering as a person takes,
   * with the CSRF cookie and the header the page copies it into.
   */
  const csrf = 'a'.repeat(64)
  const signup = (email: string, extra: Record<string, unknown>) => http.post('/register', {
    body: JSON.stringify({ name: 'Signup Person', email, password: 'correct horse battery staple', password_confirmation: 'correct horse battery staple', _hp: '', _renderedMs: 10_000, ...extra }),
    headers: { 'Content-Type': 'application/json', 'Cookie': `X-CSRF-Token=${csrf}`, 'X-CSRF-Token': csrf },
  })

  async function personalTeamOf(email: string): Promise<any> {
    const user = await User.where('email', email).first()
    if (!user)
      return null
    const membership = await TeamMember.where('user_id', user.id).where('role', 'owner').first()
    return membership ? await Team.find(membership.team_id) : null
  }

  it('refuses a sign-up that did not agree, and creates no account', async () => {
    const res = await signup('unticked@signup.test', {})
    expect(res.status).toBe(422)
    expect(await User.where('email', 'unticked@signup.test').first()).toBeFalsy()
  })

  it('records the agreed version on the new personal team, so the dashboard does not ask again', async () => {
    const before = Date.now()
    const res = await signup('ticked@signup.test', { terms_accepted: true, terms_version: config.mapshq.legal.termsVersion })
    expect(res.status).toBe(200)

    // `user:registered` is fire-and-forget; its listener lands just after the response.
    let team: any = null
    for (let i = 0; i < 50 && !(team?.terms_version ?? team?.termsVersion); i++) {
      await Bun.sleep(20)
      team = await personalTeamOf('ticked@signup.test')
    }
    expect(team.terms_version ?? team.termsVersion).toBe(config.mapshq.legal.termsVersion)
    expect(new Date(team.terms_accepted_at ?? team.termsAcceptedAt).getTime()).toBeGreaterThanOrEqual(before - 1000)

    const user = await User.where('email', 'ticked@signup.test').first()
    expect((await actingAs(user).post('/api/projects', { name: 'Day One' })).status).toBe(201)
  })

  it('links to terms, privacy, DPA, and acceptable use from billing checkout, signup, and site footer', async () => {
    const billingSource = await Bun.file('resources/views/dashboard/billing.stx').text()
    expect(billingSource).toContain('/legal/terms')
    expect(billingSource).toContain('/legal/privacy')
    expect(billingSource).toContain('/legal/dpa')
    expect(billingSource).toContain('/legal/acceptable-use')

    const registerSource = await Bun.file('resources/views/register.stx').text()
    expect(registerSource).toContain('terms-url')
    expect(registerSource).toContain('privacy-url')

    const { footerGroups } = await import('../../../resources/data/navigation')
    const footerHrefs = footerGroups.flatMap(g => g.links.map(l => l.href))
    expect(footerHrefs).toContain('/legal/terms')
    expect(footerHrefs).toContain('/legal/privacy')
    expect(footerHrefs).toContain('/legal/dpa')
    expect(footerHrefs).toContain('/legal/acceptable-use')
  })
})
