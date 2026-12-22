import process from 'node:process'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { generateTwoFactorToken } from '@stacksjs/auth'
import { readSessionHandoffCode } from '@stacksjs/composables'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { resetRateLimiters } from '@stacksjs/router'
import { configuredSocialProviders } from '@stacksjs/socials'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, emailsTo, http, mailFake, restoreMail, sentEmails } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { DEFAULT_PROJECT_NAME } from '../../../app/Listeners/Projects/CreateDefaultProject'
import Project from '../../../app/Models/Project'
import Team from '../../../app/Models/Team'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * Social sign-in (#73) through the framework's routes, with GitHub's token
 * and profile endpoints faked: a first sign-in creates a verified account
 * with its personal team and default project, a second signs the same
 * account in, an address already verified here is
 * linked rather than duplicated, one that is not verified is refused, two
 * factor still applies, and the last way in cannot be unlinked.
 *
 * Google goes through the same callback, store and hand-off; it is not faked
 * here because its sign-in is a signed id_token checked against Google's
 * published keys.
 */

const PASSWORD = 'correct horse battery staple'
const savedServices = { github: config.services.github, google: config.services.google }

interface Profile { id: number, login: string, name: string, email: string, verified: boolean }
let profile: Profile
const realFetch = globalThis.fetch

/** GitHub's token exchange and profile reads; everything else goes out as usual. */
function fakeGitHub(): void {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.startsWith('https://github.com/login/oauth/access_token'))
      return Response.json({ access_token: `gh-${profile.id}` })
    if (url === 'https://api.github.com/user')
      return Response.json({ id: profile.id, login: profile.login, name: profile.name, avatar_url: null, email: profile.email })
    if (url === 'https://api.github.com/user/emails')
      return Response.json([{ email: profile.email, primary: true, verified: profile.verified }])
    return realFetch(input as Request, init)
  }) as typeof fetch
}

/** `name=value` pairs from a response's Set-Cookie headers, merged into a Cookie header. */
function jar(res: Response, existing = ''): string {
  const cookies = new Map(existing.split('; ').filter(Boolean).map(pair => [pair.split('=')[0]!, pair] as const))
  for (const header of res.headers.getSetCookie()) {
    const pair = header.split(';')[0]!
    const name = pair.split('=')[0]!
    if (pair.slice(name.length + 1))
      cookies.set(name, pair)
    else
      cookies.delete(name)
  }
  return [...cookies.values()].join('; ')
}

/**
 * The browser's side of one sign-in: the button, GitHub's consent (faked),
 * the callback, and the hand-off the login page redeems. Returns where the
 * callback sent the browser and what redeeming the code answered.
 */
async function signInWithGitHub(): Promise<{ landing: string, redeemed: Response | null }> {
  const start = await http.get('/auth/github?redirect_to=/dashboard')
  expect(start.status).toBe(302)
  const consent = new URL(start.headers.get('location')!)
  expect(consent.origin).toBe('https://github.com')
  const state = consent.searchParams.get('state')!
  const browser = jar(start)

  const callback = await http.get(`/auth/github/callback?state=${state}&code=granted`, { headers: { Cookie: browser } })
  expect(callback.status).toBe(302)
  const landing = callback.headers.get('location')!
  const code = readSessionHandoffCode(landing.slice(landing.indexOf('#') + 1))
  if (!code)
    return { landing, redeemed: null }

  const redeemed = await http.post('/auth/handoff', {
    body: JSON.stringify({ code }),
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Cookie': jar(callback, browser) },
  })
  return { landing, redeemed }
}

/** Listener effects are fire-and-forget: wait for them rather than racing. */
async function eventually<T>(read: () => Promise<T> | T, done: (value: T) => boolean): Promise<T> {
  let value = await read()
  for (let i = 0; i < 100 && !done(value); i++) {
    await Bun.sleep(20)
    value = await read()
  }
  return value
}

const renderLogin = async (): Promise<string> =>
  await renderTemplate('resources/views/login.stx', { options: await loadStxConfig(process.cwd()) })

const socialAccountsOf = (userId: number) => db.selectFrom('social_accounts').selectAll().where('user_id', '=', userId).execute() as Promise<Array<{ id: number, provider: string, provider_user_id: string }>>

async function localAccount(name: string, email: string, verified: boolean): Promise<any> {
  const user = await User.create({ name, email, password: PASSWORD })
  if (verified)
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return user
}

beforeAll(async () => {
  await refreshDatabase()
  await bootAppListeners({ base: process.cwd() })
  ;(config.services as Record<string, unknown>).github = { clientId: 'gh-client', clientSecret: 'gh-secret', redirectUrl: 'https://mapshq.test/auth/github/callback', scopes: ['read:user', 'user:email'] }
  fakeGitHub()
}, 60_000)

afterAll(() => {
  globalThis.fetch = realFetch
  ;(config.services as Record<string, unknown>).github = savedServices.github
  ;(config.services as Record<string, unknown>).google = savedServices.google
})

beforeEach(() => {
  resetRateLimiters()
  mailFake()
})

afterEach(() => {
  restoreMail()
})

describe('the sign-in buttons (#73)', () => {
  it('offers only the providers that have credentials, each starting the framework flow', async () => {
    const offered = configuredSocialProviders().map(provider => provider.name)
    expect(offered).toContain('github')
    expect(offered).not.toContain('google')

    const html = await renderLogin()
    expect(html).toContain('data-auth="social"')
    expect(html).toContain('href="/auth/github?redirect_to=/dashboard"')
    expect(html).not.toContain('/auth/google')
  })

  it('renders no social section when no provider is configured', async () => {
    ;(config.services as Record<string, unknown>).github = savedServices.github
    try {
      const html = await renderLogin()
      expect(html).not.toContain('data-auth="social"')
    }
    finally {
      ;(config.services as Record<string, unknown>).github = { clientId: 'gh-client', clientSecret: 'gh-secret', redirectUrl: 'https://mapshq.test/auth/github/callback', scopes: ['read:user', 'user:email'] }
    }
  })
})

describe('signing in with GitHub (#73)', () => {
  it('creates a verified account on the first sign-in and hands the browser a session, never tokens in the URL', async () => {
    profile = { id: 9001, login: 'octo', name: 'Octo Cat', email: 'octo@social.test', verified: true }
    const { landing, redeemed } = await signInWithGitHub()
    expect(landing).toContain('dashboard')
    expect(landing).not.toMatch(/token|access|refresh/i)
    expect(redeemed?.status).toBe(200)
    const session = await redeemed!.json() as { access_token?: string, user?: { email?: string } }
    expect(session.access_token).toBeTruthy()
    expect(session.user?.email).toBe('octo@social.test')
    expect(redeemed!.headers.get('set-cookie') ?? '').toContain('auth-token=')

    const user = await User.where('email', 'octo@social.test').first()
    expect(user.email_verified_at ?? null).not.toBeNull()
    const links = await socialAccountsOf(Number(user.id))
    expect(links.map(link => [link.provider, link.provider_user_id])).toEqual([['github', '9001']])
  })

  it('gives a social sign-up the personal team and default project a password sign-up gets', async () => {
    const user = await User.where('email', 'octo@social.test').first()
    const owned = await TeamMember.where('user_id', user.id).where('role', 'owner').get()
    expect(owned).toHaveLength(1)
    const teamId = Number(owned[0].team_id)

    const projects = await eventually(() => Project.where('team_id', teamId).get(), (list: any[]) => list.length > 0)
    expect(projects.map((p: any) => p.name)).toEqual([DEFAULT_PROJECT_NAME])
    const team = await eventually(() => Team.find(teamId), (t: any) => Boolean(t?.default_project_id ?? t?.defaultProjectId))
    expect(Number((team as any).default_project_id ?? (team as any).defaultProjectId)).toBe(Number(projects[0].id))
  })

  it('signs the same account in next time, even after the address changed at GitHub', async () => {
    profile = { id: 9001, login: 'octo', name: 'Octo Cat', email: 'octo-new@social.test', verified: true }
    const { redeemed } = await signInWithGitHub()
    expect(redeemed?.status).toBe(200)
    expect(((await redeemed!.json()) as { user: { email: string } }).user.email).toBe('octo@social.test')
    expect(await User.where('email', 'octo-new@social.test').first()).toBeFalsy()

    // Signing in again is not a sign-up: still one team, still one project.
    const user = await User.where('email', 'octo@social.test').first()
    const owned = await TeamMember.where('user_id', user.id).where('role', 'owner').get()
    expect(owned).toHaveLength(1)
    expect(await Project.where('team_id', Number(owned[0].team_id)).get()).toHaveLength(1)
  })

  it('links GitHub to an account here whose address both sides have verified', async () => {
    const owner = await localAccount('Lin', 'lin@social.test', true)
    profile = { id: 9002, login: 'lin', name: 'Lin', email: 'lin@social.test', verified: true }
    const { redeemed } = await signInWithGitHub()
    expect(redeemed?.status).toBe(200)
    expect(Number(((await redeemed!.json()) as { user: { id: number } }).user.id)).toBe(Number(owner.id))
    expect((await socialAccountsOf(Number(owner.id))).map(link => link.provider)).toEqual(['github'])
    // Nobody pressed "Connect": the holder hears that a new way in was added.
    const told = await eventually(() => emailsTo('lin@social.test').find(mail => String(mail.subject).includes('connected')), Boolean)
    expect(told?.subject).toBe('MapsHQ: GitHub sign-in was connected')
    expect(String(told?.text ?? '') + String(told?.html ?? '')).toContain('/dashboard/settings/security')
  })

  it('sends no such alert for a later sign-in, or for the account a GitHub sign-up creates', async () => {
    profile = { id: 9002, login: 'lin', name: 'Lin', email: 'lin@social.test', verified: true }
    expect((await signInWithGitHub()).redeemed?.status).toBe(200)
    profile = { id: 9010, login: 'nia', name: 'Nia', email: 'nia@social.test', verified: true }
    expect((await signInWithGitHub()).redeemed?.status).toBe(200)
    await Bun.sleep(200)
    expect(sentEmails().filter(mail => String(mail.subject).includes('sign-in was'))).toEqual([])
  })

  it('refuses to link onto an account here that never verified its address', async () => {
    const squatted = await localAccount('Una', 'una@social.test', false)
    profile = { id: 9003, login: 'una', name: 'Una', email: 'una@social.test', verified: true }
    const { landing, redeemed } = await signInWithGitHub()
    expect(redeemed).toBeNull()
    expect(landing).toStartWith('/login?social_error=')
    expect(decodeURIComponent(landing)).toContain('has not been verified')
    expect(await socialAccountsOf(Number(squatted.id))).toEqual([])
  })

  it('refuses an address GitHub has not verified when an account already has it', async () => {
    const owner = await localAccount('Vic', 'vic@social.test', true)
    profile = { id: 9004, login: 'vic', name: 'Vic', email: 'vic@social.test', verified: false }
    const { landing, redeemed } = await signInWithGitHub()
    expect(redeemed).toBeNull()
    expect(decodeURIComponent(landing)).toContain('did not verify')
    expect(await socialAccountsOf(Number(owner.id))).toEqual([])
  })

  it('still asks an account with two-factor on for its code', async () => {
    const guarded = await localAccount('Tess', 'tess@social.test', true)
    const { secret } = await (await actingAs(guarded).post('/generate-two-factor-secret', {})).json() as { secret: string }
    expect((await actingAs(guarded).post('/enable-two-factor', { code: await generateTwoFactorToken(secret) })).status).toBe(200)

    profile = { id: 9005, login: 'tess', name: 'Tess', email: 'tess@social.test', verified: true }
    const { redeemed } = await signInWithGitHub()
    expect(redeemed?.status).toBe(200)
    const body = await redeemed!.json() as Record<string, unknown>
    expect(body.requires_two_factor).toBe(true)
    expect(typeof body.challenge_token).toBe('string')
    expect(body.access_token).toBeUndefined()
    expect(redeemed!.headers.get('set-cookie') ?? '').not.toContain('auth-token=')
  })
})

describe('connected accounts in settings (#73)', () => {
  it('lists the link and will not remove the last way into an account that has no verified address or passkey', async () => {
    profile = { id: 9006, login: 'solo', name: 'Solo', email: 'solo@social.test', verified: false }
    const { redeemed } = await signInWithGitHub()
    expect(redeemed?.status).toBe(200)
    const solo = await User.where('email', 'solo@social.test').first()
    expect(solo.email_verified_at ?? null).toBeNull()

    const listed = await (await actingAs(solo).get('/me/social-accounts')).json() as Array<{ id: number, provider: string }> | { data: Array<{ id: number, provider: string }> }
    const accounts = Array.isArray(listed) ? listed : listed.data
    expect(accounts.map(account => account.provider)).toEqual(['github'])

    const refused = await actingAs(solo).delete(`/me/social-accounts/${accounts[0]!.id}`)
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(await socialAccountsOf(Number(solo.id))).toHaveLength(1)
  })

  it('lets an account GitHub created set a password later, through the mailed reset link', async () => {
    const csrf = 'c'.repeat(64)
    const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Cookie': `X-CSRF-Token=${csrf}`, 'X-CSRF-Token': csrf }
    const post = (path: string, body: Record<string, unknown>) => http.post(path, { body: JSON.stringify(body), headers })

    expect((await post('/password/forgot', { email: 'octo@social.test' })).status).toBeLessThan(300)
    const mail = await eventually(() => emailsTo('octo@social.test').find(m => String(m.subject).includes('Reset')), Boolean) as { text?: string, html?: string } | undefined
    const token = /\/password\/reset\/([0-9a-f]{64})/.exec(String(mail?.text ?? '') + String(mail?.html ?? ''))?.[1]
    expect(token).toBeTruthy()

    const chosen = 'a passphrase chosen after github'
    const reset = await post('/password/reset', { email: 'octo@social.test', token, password: chosen, password_confirmation: chosen })
    expect(reset.status).toBe(200)

    resetRateLimiters()
    const signedIn = await post('/login', { email: 'octo@social.test', password: chosen })
    expect(signedIn.status).toBe(200)
    expect(await signedIn.json()).toHaveProperty('access_token')
  })

  it('unlinks GitHub from an account that can still sign in with a verified address', async () => {
    const lin = await User.where('email', 'lin@social.test').first()
    const [link] = await socialAccountsOf(Number(lin.id))
    const removed = await actingAs(lin).delete(`/me/social-accounts/${link!.id}`)
    expect(removed.status).toBeLessThan(300)
    expect(await socialAccountsOf(Number(lin.id))).toEqual([])
    const told = await eventually(() => emailsTo('lin@social.test').find(mail => String(mail.subject).includes('disconnected')), Boolean)
    expect(told?.subject).toBe('MapsHQ: GitHub sign-in was disconnected')
  })
})
