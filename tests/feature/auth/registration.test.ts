import process from 'node:process'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { resetRateLimiters } from '@stacksjs/router'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, emailsTo, http, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { DEFAULT_PROJECT_NAME } from '../../../app/Listeners/Projects/CreateDefaultProject'
import Project from '../../../app/Models/Project'
import Team from '../../../app/Models/Team'
import server from '../../../config/server'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * Registration, verification, sign-in and password reset (#71): a visitor
 * signs up, gets a personal team with a first project and a verification
 * mail, cannot issue a key until the address is verified, and can after;
 * sign-in and reset answer the same for an address with no account; each of
 * these routes is rate limited.
 */

const PASSWORD = 'correct horse battery staple'
const csrf = 'c'.repeat(64)
const CSRF = { 'Cookie': `X-CSRF-Token=${csrf}`, 'X-CSRF-Token': csrf }
const JSON_HEADERS = { 'Content-Type': 'application/json', 'Accept': 'application/json', ...CSRF }

const post = (path: string, body: Record<string, unknown>) => http.post(path, { body: JSON.stringify(body), headers: JSON_HEADERS })

/** What the register form posts, as long after rendering as a person takes. */
const signup = (email: string) => post('/register', {
  name: 'New Person',
  email,
  password: PASSWORD,
  password_confirmation: PASSWORD,
  terms_accepted: true,
  terms_version: config.auth.registration?.terms?.version,
  _hp: '',
  _renderedMs: 10_000,
})

/** Listener effects and mail are fire-and-forget: wait for them rather than racing. */
async function eventually<T>(read: () => Promise<T> | T, done: (value: T) => boolean): Promise<T> {
  let value = await read()
  for (let i = 0; i < 100 && !done(value); i++) {
    await Bun.sleep(20)
    value = await read()
  }
  return value
}

const mailText = (message: unknown): string => {
  const m = message as { html?: string, text?: string }
  return String(m?.text ?? '') + String(m?.html ?? '')
}

async function mailTo(email: string, subject: string): Promise<unknown> {
  const found = await eventually(() => emailsTo(email).find(m => String(m.subject).includes(subject)), Boolean)
  return found
}

let seq = 0
async function verifiedPerson(name: string): Promise<any> {
  seq += 1
  const user = await User.create({ name, email: `${name.toLowerCase()}${seq}@register.test`, password: PASSWORD })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return user
}

/** A response body without the moment it was made and its request id, for comparing two answers. */
async function shape(res: Response): Promise<{ status: number, body: unknown }> {
  const text = await res.text()
  let body: unknown = text
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    delete parsed.timestamp
    delete parsed.request_id
    body = parsed
  }
  catch {}
  return { status: res.status, body }
}

beforeAll(async () => {
  await refreshDatabase()
  await bootAppListeners({ base: process.cwd() })
}, 60_000)

beforeEach(() => {
  resetRateLimiters()
  mailFake()
})

afterEach(() => {
  restoreMail()
})

describe('signing up (#71)', () => {
  const email = 'newcomer@register.test'
  let user: any
  let teamId: number
  let link = ''
  let cookie = ''

  it('creates the account with a personal team, a first project and a verification mail', async () => {
    const res = await signup(email)
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie') ?? '').toContain('auth-token=')
    cookie = res.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')

    user = await User.where('email', email).first()
    expect(user).toBeTruthy()
    expect(user.email_verified_at ?? null).toBeNull()

    const membership = await TeamMember.where('user_id', user.id).where('role', 'owner').first()
    teamId = Number(membership.team_id)

    const projects = await eventually(() => Project.where('team_id', teamId).get(), (list: any[]) => list.length > 0)
    expect(projects.map((p: any) => p.name)).toEqual([DEFAULT_PROJECT_NAME])
    const team = await eventually(() => Team.find(teamId), (t: any) => Boolean(t?.default_project_id ?? t?.defaultProjectId))
    expect(Number((team as any).default_project_id ?? (team as any).defaultProjectId)).toBe(Number(projects[0].id))

    const mail = await mailTo(email, 'Verify')
    expect(mail).toBeTruthy()
    link = new RegExp(`/verify-email/${user.id}/[0-9a-f]{64}`).exec(mailText(mail))?.[0] ?? ''
    expect(link).not.toBe('')
    // The mail names the site, which must pass the link on to the API (#258).
    expect(server.proxy.prefixes.some(prefix => link.startsWith(prefix))).toBe(true)
  })

  it('turns the site header into a way back to the dashboard, for this visitor only', async () => {
    const header = async (headers: Record<string, string>): Promise<string> => {
      const request = new Request('http://mapshq.test/pricing', { headers })
      const html = await renderTemplate('resources/views/pricing.stx', { options: await loadStxConfig(process.cwd()), context: { __stxServeContext: { url: request.url, path: '/pricing', search: '', host: 'mapshq.test', cookieHeader: headers.cookie ?? '', cookies: {}, ip: '', locale: null, params: {}, method: 'GET', request } } })
      return html.slice(html.indexOf('<header'), html.indexOf('</header>'))
    }

    const mine = await header({ cookie })
    expect(mine).toContain('href="/dashboard"')
    expect(mine).not.toContain('href="/login"')
    const theirs = await header({})
    expect(theirs).toContain('href="/login"')
    expect(theirs).not.toContain('href="/dashboard"')
  })

  it('signs up a second person with the same name, whose personal team has the same name', async () => {
    const res = await signup('namesake@register.test')
    expect(res.status).toBe(200)
    const namesake = await User.where('email', 'namesake@register.test').first()
    const membership = await TeamMember.where('user_id', namesake.id).where('role', 'owner').first()
    expect(Number(membership.team_id)).not.toBe(teamId)
    expect((await Team.find(membership.team_id) as any).name).toBe((await Team.find(teamId) as any).name)
  })

  it('does not let an unverified address create a key', async () => {
    const [project] = await Project.where('team_id', teamId).get()
    const created = await actingAs(user).post(`/api/projects/${project.uuid}/keys`, { name: 'Server', kind: 'secret' })
    expect(created.status).toBe(403)
    expect(await db.selectFrom('api_keys').selectAll().where('owner_id', '=', String(project.id)).execute()).toHaveLength(0)
  })

  it('verifies the address from the mailed link, lands on the verify page, and then issues keys', async () => {
    const landed = await http.get(link, { headers: { Accept: 'text/html' } })
    expect(landed.status).toBe(303)
    expect(landed.headers.get('location')).toBe('/email/verify?verified=1')

    const fresh = await User.find(user.id)
    expect(fresh.email_verified_at).toBeTruthy()

    const [project] = await Project.where('team_id', teamId).get()
    const created = await actingAs(fresh).post(`/api/projects/${project.uuid}/keys`, { name: 'Server', kind: 'secret' })
    expect(created.status).toBe(201)

    // A link only works once.
    const again = await http.get(link, { headers: { Accept: 'text/html' } })
    expect(again.headers.get('location')).toBe('/email/verify?verified=0&reason=invalid')
  })

  it('refuses an app connection from an unverified address, and says why', async () => {
    const pending = await User.create({ name: 'Pending', email: `pending${++seq}@register.test`, password: PASSWORD })
    const start = await http.post('/api/cli/connect', { body: JSON.stringify({ app: 'shop' }), headers: { 'Content-Type': 'application/json' } })
    const { code } = await start.json() as { code: string }
    const described = await actingAs(pending).get(`/api/cli/connect/${code}/describe`)
    if (described.status === 200)
      expect((await described.json() as { verified: boolean }).verified).toBe(false)
    const approved = await actingAs(pending).post(`/api/cli/connect/${code}/approve`, { confirm: 'ABC-DEF' })
    expect(approved.status).toBe(403)
    expect(await approved.json()).toMatchObject({ reason: 'email_not_verified' })
  })
})

describe('sign-in and password reset do not reveal who has an account (#71)', () => {
  let person: any

  beforeAll(async () => {
    person = await verifiedPerson('Known')
  })

  it('answers a wrong password and an unknown address the same', async () => {
    const wrong = await shape(await post('/login', { email: person.email, password: 'not the password at all' }))
    resetRateLimiters()
    const unknown = await shape(await post('/login', { email: `nobody${++seq}@register.test`, password: 'not the password at all' }))
    expect(wrong.status).toBeGreaterThanOrEqual(400)
    expect(unknown).toEqual(wrong)
  })

  it('answers a reset request the same whether or not the address has an account, and mails only a real one', async () => {
    const known = await shape(await post('/password/forgot', { email: person.email }))
    resetRateLimiters()
    const stranger = `stranger${++seq}@register.test`
    const unknown = await shape(await post('/password/forgot', { email: stranger }))
    expect(unknown).toEqual(known)
    expect(await mailTo(person.email, 'Reset')).toBeTruthy()
    expect(emailsTo(stranger)).toHaveLength(0)
  })

  it('resets the password end to end from the mailed link', async () => {
    mailFake()
    const someone = await verifiedPerson('Resetter')
    expect((await post('/password/forgot', { email: someone.email })).status).toBeLessThan(300)
    const link = /\/password\/reset\/([0-9a-f]{64})/.exec(mailText(await mailTo(someone.email, 'Reset')))
    expect(link).toBeTruthy()

    const next = 'a brand new passphrase for maps'
    const reset = await post('/password/reset', { email: someone.email, token: link![1], password: next, password_confirmation: next })
    expect(reset.status).toBe(200)

    resetRateLimiters()
    const signedIn = await post('/login', { email: someone.email, password: next })
    expect(signedIn.status).toBe(200)
    expect(await signedIn.json()).toHaveProperty('access_token')
    resetRateLimiters()
    expect((await post('/login', { email: someone.email, password: PASSWORD })).status).toBeGreaterThanOrEqual(400)
  })
})

describe('the auth routes are rate limited (#71)', () => {
  /** The status of the request after `allowed` of the same have gone through. */
  async function afterBurst(allowed: number, send: () => Promise<Response>): Promise<number> {
    resetRateLimiters()
    for (let i = 0; i < allowed; i++)
      expect((await send()).status).not.toBe(429)
    return (await send()).status
  }

  it('sign-in: five a minute', async () => {
    expect(await afterBurst(5, () => post('/login', { email: `burst${seq}@register.test`, password: 'wrong wrong wrong' }))).toBe(429)
  })

  it('sign-up: three a minute', async () => {
    expect(await afterBurst(3, () => signup(`burst${++seq}@register.test`))).toBe(429)
  })

  it('password reset requests: three a minute', async () => {
    expect(await afterBurst(3, () => post('/password/forgot', { email: `burst${seq}@register.test` }))).toBe(429)
  })

  it('password resets: five a minute', async () => {
    expect(await afterBurst(5, () => post('/password/reset', { email: `burst${seq}@register.test`, token: 'f'.repeat(64), password: PASSWORD, password_confirmation: PASSWORD }))).toBe(429)
  })

  it('verification links: ten a minute, and resends: three', async () => {
    expect(await afterBurst(10, () => http.get(`/verify-email/999999/${'0'.repeat(64)}`))).toBe(429)
    const person = await User.create({ name: 'Resend', email: `resend${++seq}@register.test`, password: PASSWORD })
    expect(await afterBurst(3, () => actingAs(person).post('/email/verification-notification', {}))).toBe(429)
  })
})

describe('the auth pages, on the MapsHQ layout (#71, #114)', () => {
  const render = async (page: string, context: Record<string, unknown> = {}) =>
    await renderTemplate(`resources/views/${page}`, { ...context, options: await loadStxConfig(process.cwd()) })

  it('goes to the dashboard after signing in or up, unless another page asked', async () => {
    for (const page of ['login.stx', 'register.stx'])
      expect(await render(page, { query: {} })).toMatch(/default-?redirect[^\n]{0,40}\/dashboard/i)
  })

  it('renders sign-in, sign-up, forgotten password, reset and verify inside the site header and footer', async () => {
    for (const page of ['login.stx', 'register.stx', 'forgot-password.stx', 'password/reset/[token].stx', 'email/verify.stx']) {
      const html = await render(page, { params: { token: 'f'.repeat(64) }, query: {} })
      expect(html).toContain('id="main"')
      expect(html).toContain('MapsHQ')
      expect(html).toContain('<footer')
    }
    // The framework's forms, not just the layout around them.
    expect(await render('login.stx', { query: {} })).toContain('data-stx-scope="stx_login_dashboard_')
    expect(await render('register.stx', { query: {} })).toContain('data-stx-scope="stx_register_dashboard_')
    expect(await render('forgot-password.stx', { query: {} })).toContain('data-stx-scope="stx_forgot_password_dashboard_')
    expect(await render('password/reset/[token].stx', { params: { token: 'f'.repeat(64) }, query: {} })).toContain('data-stx-scope="stx_reset_password_dashboard_')
  }, 120_000)

  it('keeps the account pages out of search results, and the sign-up page in them', async () => {
    for (const page of ['login.stx', 'forgot-password.stx', 'password/reset/[token].stx', 'email/verify.stx'])
      expect(await render(page, { params: { token: 'f'.repeat(64) }, query: {} })).toContain('noindex')
    expect(await render('register.stx', { query: {} })).not.toContain('noindex')
  }, 120_000)

  it('links the terms and privacy policy from the sign-up form, with the version agreed to', async () => {
    const html = await render('register.stx', { query: {} })
    expect(html).toContain('/legal/terms')
    expect(html).toContain('/legal/privacy')
    expect(html).toContain(String(config.auth.registration?.terms?.version))
  }, 120_000)
})
