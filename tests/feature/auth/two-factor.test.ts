import process from 'node:process'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { generateTwoFactorToken } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { resetRateLimiters } from '@stacksjs/router'
import { actingAs, emailsTo, http, mailFake, restoreMail, virtualAuthenticator } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import Team from '../../../app/Models/Team'
import { teamHeaders } from '../../fixtures/team'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * Two-factor authentication and passkeys (#72): enrolling an authenticator
 * app and signing in with its code, recovery codes that work once, passkeys
 * that are added, named and used to sign in, the team setting that requires a
 * second factor before key management, and the email every change sends.
 */

const PASSWORD = 'correct horse battery staple'
const ORIGIN = 'https://mapshq.test'
const csrf = 'b'.repeat(64)
const CSRF = { 'Cookie': `X-CSRF-Token=${csrf}`, 'X-CSRF-Token': csrf }
const savedPasskeys = config.auth.passkeys

let seq = 0
async function person(name: string): Promise<any> {
  seq += 1
  const user = await User.create({ name, email: `${name.toLowerCase()}${seq}@security.test`, password: PASSWORD })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return user
}

async function teamOf(members: Record<string, any>): Promise<number> {
  const team = await Team.create({ name: `Security Co ${++seq}` })
  for (const [role, user] of Object.entries(members))
    await TeamMember.create({ team_id: team.id, user_id: user.id, role, status: 'active' })
  await recordTermsAcceptance(Number(team.id), currentTermsVersion())
  return Number(team.id)
}

const login = async (email: string) => await (await http.post('/login', {
  body: JSON.stringify({ email, password: PASSWORD }),
  headers: { 'Content-Type': 'application/json', ...CSRF },
})).json() as Record<string, any>

const verifyLogin = (challenge: string, code: string) => http.post('/verify-two-factor-login', {
  body: JSON.stringify({ challenge_token: challenge, code }),
  headers: { 'Content-Type': 'application/json', ...CSRF },
})

/** Listener effects are fire-and-forget: wait for the mail rather than racing it. */
async function mailTo(email: string, subject: string): Promise<boolean> {
  for (let i = 0; i < 50; i++) {
    if (emailsTo(email).some(message => String(message.subject).includes(subject)))
      return true
    await Bun.sleep(20)
  }
  return false
}

/** Enrol an authenticator app for `user`; answers its secret and recovery codes. */
async function enrolTotp(user: any): Promise<{ secret: string, recoveryCodes: string[] }> {
  const { secret } = await (await actingAs(user).post('/generate-two-factor-secret', {})).json() as { secret: string }
  const enabled = await actingAs(user).post('/enable-two-factor', { code: await generateTwoFactorToken(secret) })
  expect(enabled.status).toBe(200)
  return { secret, recoveryCodes: ((await enabled.json()) as { recoveryCodes: string[] }).recoveryCodes }
}

/** Add a passkey for `user` with a software authenticator. */
async function addPasskey(user: any, name?: string) {
  const device = await virtualAuthenticator({ origin: ORIGIN })
  const me = actingAs(user).withHeaders({ Origin: ORIGIN })
  const begun = await (await me.post('/auth/passkeys/registration/options', {})).json() as { ceremony: string, options: any }
  const added = await me.post('/auth/passkeys/registration', { ceremony: begun.ceremony, credential: device.register(begun.options), ...(name ? { name } : {}) })
  expect(added.status).toBe(200)
  return device
}

beforeAll(async () => {
  await refreshDatabase()
  await bootAppListeners({ base: process.cwd() })
  config.auth.passkeys = { enabled: true, origin: ORIGIN, name: 'MapsHQ' }
}, 60_000)

afterAll(() => {
  config.auth.passkeys = savedPasskeys
  setSystemTime()
})

beforeEach(() => {
  resetRateLimiters()
  mailFake()
})

afterEach(() => {
  restoreMail()
})

describe('an authenticator app (#72)', () => {
  let olive: any
  let codes: string[]

  beforeAll(async () => {
    olive = await person('Olive')
    await teamOf({ owner: olive })
  })

  it('enrols with a QR code, shows ten recovery codes once, and emails the account holder', async () => {
    const setup = await (await actingAs(olive).post('/generate-two-factor-secret', {})).json() as { secret: string, qr: string }
    expect(setup.qr).toContain('<svg')
    const wrong = await actingAs(olive).post('/enable-two-factor', { code: '000000' })
    expect(wrong.status).toBe(422)

    const enabled = await actingAs(olive).post('/enable-two-factor', { code: await generateTwoFactorToken(setup.secret) })
    expect(enabled.status).toBe(200)
    codes = ((await enabled.json()) as { recoveryCodes: string[] }).recoveryCodes
    expect(codes).toHaveLength(10)
    expect(await (await actingAs(olive).get('/two-factor')).json()).toEqual({ enabled: true, recovery_codes_remaining: 10 })
    expect(await mailTo(olive.email, 'Two-factor authentication is on')).toBe(true)

    // The next sign-in asks for a code, and takes one from the app.
    const first = await login(olive.email)
    expect(first.requires_two_factor).toBe(true)
    expect(first.token).toBeUndefined()
    // One time-step on: the code that confirmed setup cannot be replayed.
    setSystemTime(new Date(Date.now() + 31_000))
    try {
      const verified = await verifyLogin(first.challenge_token, await generateTwoFactorToken(setup.secret))
      expect(verified.status).toBe(200)
      expect(((await verified.json()) as { token?: string }).token).toBeTruthy()
    }
    finally {
      setSystemTime()
    }
  })

  it('takes a recovery code in place of the app\'s code, once', async () => {
    const first = await login(olive.email)
    expect((await verifyLogin(first.challenge_token, codes[0]!)).status).toBe(200)
    const again = await login(olive.email)
    expect((await verifyLogin(again.challenge_token, codes[0]!)).status).not.toBe(200)
    expect(((await (await actingAs(olive).get('/two-factor')).json()) as { recovery_codes_remaining: number }).recovery_codes_remaining).toBe(9)
  })

  it('makes new recovery codes only behind a current code, and the old ones stop working', async () => {
    expect((await actingAs(olive).post('/two-factor/recovery-codes', { code: 'not-a-code' })).status).toBe(422)
    const fresh = await actingAs(olive).post('/two-factor/recovery-codes', { code: codes[1] })
    expect(fresh.status).toBe(200)
    const replaced = ((await fresh.json()) as { recoveryCodes: string[] }).recoveryCodes
    expect(replaced).toHaveLength(10)
    expect(replaced).not.toContain(codes[2])
    const attempt = await login(olive.email)
    expect((await verifyLogin(attempt.challenge_token, codes[2]!)).status).not.toBe(200)
    expect(await mailTo(olive.email, 'New recovery codes were made')).toBe(true)
  })

  it('turns off only with the password', async () => {
    expect((await actingAs(olive).post('/disable-two-factor', { password: 'not it' })).status).toBe(401)
    expect(((await (await actingAs(olive).get('/two-factor')).json()) as { enabled: boolean }).enabled).toBe(true)
    expect((await actingAs(olive).post('/disable-two-factor', { password: PASSWORD })).status).toBe(200)
    expect(((await (await actingAs(olive).get('/two-factor')).json()) as { enabled: boolean }).enabled).toBe(false)
    expect(await mailTo(olive.email, 'Two-factor authentication is off')).toBe(true)
    expect((await login(olive.email)).token).toBeTruthy()
  })
})

describe('passkeys (#72)', () => {
  let max: any

  beforeAll(async () => {
    max = await person('Max')
    await teamOf({ owner: max })
  })

  it('adds a named passkey, renames it, and signs in with it', async () => {
    const device = await addPasskey(max, 'Work laptop')
    expect(await mailTo(max.email, 'A passkey was added')).toBe(true)

    const listed = await (await actingAs(max).get('/auth/passkeys')).json() as { passkeys: Array<{ id: string, name: string }> }
    expect(listed.passkeys).toHaveLength(1)
    expect(listed.passkeys[0]).toMatchObject({ id: device.id, name: 'Work laptop' })
    expect((await actingAs(max).patch(`/auth/passkeys/${device.id}`, { name: 'Laptop' })).status).toBe(200)
    expect(((await (await actingAs(max).get('/auth/passkeys')).json()) as { passkeys: Array<{ name: string }> }).passkeys[0]!.name).toBe('Laptop')

    const challenge = await (await http.post('/auth/passkeys/authentication/options', { headers: { Origin: ORIGIN } })).json() as { ceremony: string, options: any }
    const signedIn = await http.post('/auth/passkeys/authentication', {
      headers: { Origin: ORIGIN },
      body: { ceremony: challenge.ceremony, credential: device.authenticate(challenge.options) },
    })
    expect(signedIn.status).toBe(200)
    expect(((await signedIn.json()) as { user: { id: number } }).user.id).toBe(Number(max.id))

    // A passkey made for another site does not sign anyone in here.
    const stranger = await virtualAuthenticator({ origin: 'https://phish.test' })
    const other = await (await http.post('/auth/passkeys/authentication/options', { headers: { Origin: ORIGIN } })).json() as { ceremony: string, options: any }
    const refused = await http.post('/auth/passkeys/authentication', { headers: { Origin: ORIGIN }, body: { ceremony: other.ceremony, credential: stranger.authenticate(other.options) } })
    expect(refused.status).not.toBe(200)
  })

  it('removes the last passkey only with the password, and says so by email', async () => {
    const [key] = ((await (await actingAs(max).get('/auth/passkeys')).json()) as { passkeys: Array<{ id: string }> }).passkeys
    expect((await actingAs(max).delete(`/auth/passkeys/${key!.id}`, { password: 'not it' })).status).toBe(422)
    expect((await actingAs(max).delete(`/auth/passkeys/${key!.id}`, { password: PASSWORD })).status).toBe(200)
    expect(((await (await actingAs(max).get('/auth/passkeys')).json()) as { passkeys: unknown[] }).passkeys).toHaveLength(0)
    expect(await mailTo(max.email, 'A passkey was removed')).toBe(true)
  })
})

describe('a team that requires two-factor authentication (#72)', () => {
  let ada: any
  let ben: any
  let vic: any
  let teamId: number
  let project: any

  beforeAll(async () => {
    ada = await person('Ada')
    ben = await person('Ben')
    vic = await person('Vic')
    teamId = await teamOf({ owner: ada, member: ben, viewer: vic })
    project = await Project.create({ team_id: teamId, name: 'Storefront', slug: 'storefront' } as never)
  })

  it('is set by owners and admins, and only by one who has a second factor', async () => {
    expect((await actingAs(vic).patch('/api/team/security', { require_two_factor: true })).status).toBe(403)
    expect((await actingAs(ben).patch('/api/team/security', { require_two_factor: true })).status).toBe(403)

    const unprotected = await actingAs(ada).patch('/api/team/security', { require_two_factor: true })
    expect(unprotected.status).toBe(409)
    expect(((await unprotected.json()) as { code: string }).code).toBe('two_factor_required')

    await addPasskey(ada)
    expect((await actingAs(ada).patch('/api/team/security', { require_two_factor: 'yes' })).status).toBe(422)
    expect((await actingAs(ada).patch('/api/team/security', { require_two_factor: true })).status).toBe(200)
    const audit = await db.selectFrom('activities').select(['type']).where('team_id', '=', teamId).where('type', '=', 'team.two_factor_required').execute()
    expect(audit).toHaveLength(1)
  })

  it('sends a member without a second factor to enrol before key management', async () => {
    const keys = `/api/projects/${project.uuid}/keys`
    const refused = await actingAs(ben).get(keys)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ code: 'two_factor_required', enrol_url: '/dashboard/settings/security' })

    const page = await actingAs(ben).withHeaders({ Accept: 'text/html' }).get(keys)
    expect(page.status).toBe(303)
    expect(page.headers.get('location')).toBe(`/dashboard/settings/security?required=1&return=${encodeURIComponent(keys)}`)

    expect(await (await actingAs(ben).get('/api/team/security')).json()).toEqual({ data: { require_two_factor: true, has_second_factor: false, can_manage: false } })

    await enrolTotp(ben)
    expect((await actingAs(ben).get(keys)).status).toBe(200)
    expect(((await (await actingAs(ben).get('/api/team/security')).json()) as { data: { has_second_factor: boolean } }).data.has_second_factor).toBe(true)
  })

  it('also holds back approving an app connection, which hands out keys', async () => {
    const cid = await person('Cid')
    await TeamMember.create({ team_id: teamId, user_id: cid.id, role: 'member', status: 'active' })
    const started = await (await http.post('/api/cli/connect', { body: JSON.stringify({ app: 'Guarded' }), headers: { 'Content-Type': 'application/json' } })).json() as { code: string, confirmCode: string }
    const refused = await actingAs(cid).post(`/api/cli/connect/${started.code}/approve`, { confirm: started.confirmCode, team: teamId })
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { error: string }).error).toContain('two-factor')
  })

  it('holds back the whole dashboard and the team\'s APIs, but not the page to enrol on (#125)', async () => {
    const eve = await person('Eve')
    await TeamMember.create({ team_id: teamId, user_id: eve.id, role: 'admin', status: 'active' })

    // Every dashboard page but security declares it; Stacks runs page middleware like route middleware.
    const pages = [...new Bun.Glob('resources/views/dashboard/**/*.stx').scanSync('.')]
    expect(pages.length).toBeGreaterThan(10)
    for (const page of pages) {
      const source = await Bun.file(page).text()
      if (!source.includes('definePageMeta('))
        continue
      expect(source).toContain(page.endsWith('settings/security.stx') ? 'definePageMeta({ middleware: [\'auth\'] })' : 'definePageMeta({ middleware: [\'auth\', \'twoFactor\'] })')
    }

    // The overview's usage, and the framework's people routes for this team.
    const inTeam = () => actingAs(eve).withHeaders(teamHeaders(teamId))
    for (const path of ['/api/usage', '/api/team/settings', `/api/teams/${teamId}/people`]) {
      const refused = await inTeam().get(path)
      expect(refused.status).toBe(403)
      expect(await refused.json()).toMatchObject({ code: 'two_factor_required' })
    }
    const invite = await inTeam().post(`/api/teams/${teamId}/invitations`, { email: 'zed@example.com', role: 'member' })
    expect(invite.status).toBe(403)
    expect(await invite.json()).toMatchObject({ code: 'two_factor_required' })
    // Nor rename or delete it.
    for (const refused of [await inTeam().patch(`/api/teams/${teamId}`, { name: 'Renamed' }), await inTeam().delete(`/api/teams/${teamId}`, { name: 'x', password: 'x' })]) {
      expect(refused.status).toBe(403)
      expect(await refused.json()).toMatchObject({ code: 'two_factor_required' })
    }

    // Switching to another team that does not require it changes nothing for this one.
    const other = await teamOf({ owner: eve })
    const inOther = () => actingAs(eve).withHeaders(teamHeaders(other))
    expect((await inOther().get(`/api/teams/${teamId}/people`)).status).toBe(403)
    // ...while the other team's own people, and its usage, are hers to see.
    expect((await inOther().get(`/api/teams/${other}/people`)).status).toBe(200)
    expect((await inOther().get('/api/usage')).status).toBe(200)
    // A team she is not in answers as the framework does, saying nothing of its policy.
    const stranger = await teamOf({ owner: await person('Fay') })
    await db.updateTable('teams').set({ require_two_factor: true } as never).where('id', '=', stranger).execute()
    expect((await actingAs(eve).get(`/api/teams/${stranger}/people`)).status).toBe(404)

    // What she needs to enrol stays open.
    expect((await inTeam().get('/api/team/security')).status).toBe(200)

    await addPasskey(eve)
    expect((await actingAs(eve).get(`/api/teams/${teamId}/people`)).status).toBe(200)
    expect((await actingAs(eve).withHeaders(teamHeaders(teamId)).get('/api/usage')).status).toBe(200)
  })

  it('can be turned off again', async () => {
    expect((await actingAs(ada).patch('/api/team/security', { require_two_factor: false })).status).toBe(200)
    const cid = await person('Dee')
    await TeamMember.create({ team_id: teamId, user_id: cid.id, role: 'member', status: 'active' })
    expect((await actingAs(cid).get(`/api/projects/${project.uuid}/keys`)).status).toBe(200)
  })
})
