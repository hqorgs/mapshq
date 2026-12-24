import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { join } from 'node:path'
import { generateTwoFactorToken } from '@stacksjs/auth'
import { resetRateLimiters } from '@stacksjs/router'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, status, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import { actingAs, http, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { routerFetch } from '../../fixtures/contract'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

/**
 * Studio's and the companion app's own sign-in screen against this app's own
 * `/login` (#227). The screens' other tests answer for the server themselves,
 * so none of them noticed when the real one refused every native sign-in for
 * want of a CSRF token.
 */

const PASSWORD = 'correct horse battery staple'
const BASE = 'https://mapshq.test'
let bundle = ''

beforeAll(async () => {
  await refreshDatabase()
  const result = await compileNativeBundle({
    // With the screens a sign-in opens: Studio's and the companion app's.
    screens: Object.fromEntries(['SignIn', 'Main', 'Overview'].map(name => [name, join(import.meta.dir, `../../../resources/native/${name}.stx`)])),
    initialScreen: 'SignIn',
  })
  bundle = result.code
  // The first request through the test client loads the app's routes.
  expect((await http.get('/api/csrf-token')).status).toBe(200)
}, 60_000)

beforeEach(() => {
  resetRateLimiters()
  mailFake()
})

afterEach(() => {
  unmountAllNativeScreens()
  restoreMail()
})

afterAll(() => setSystemTime())

let seq = 0
async function account(): Promise<any> {
  return await User.create({ name: 'Nora', email: `nora${++seq}@native.test`, password: PASSWORD })
}

/** The sign-in screen, its requests handed to the live router; `sent` lists what it asked for. */
async function screen(platform: 'macos' | 'ios') {
  const sent: string[] = []
  const app = mountNativeScreen(bundle, 'SignIn', {
    platform,
    secureStorage: {},
    appURL: BASE,
    apiBase: BASE,
    api: async (path, init) => {
      const answer = await routerFetch(`${BASE}${path}`, {
        method: init.method,
        headers: init.headers,
        ...(init.body === undefined ? {} : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
      })
      sent.push(`${init.method ?? 'GET'} ${path} ${answer.status}`)
      const body = await answer.json().catch(() => null)
      return answer.ok ? body : status(answer.status, body)
    },
  })
  await app.settle()
  const fill = (id: string, text: string) => app.type(app.byTestID(id)!, text)
  return {
    app,
    sent,
    signIn(email: string, password: string) {
      fill('signin-email', email)
      fill('signin-password', password)
      app.press(app.byTestID('signin-submit')!)
    },
    fill,
    stored: () => Object.values(app.secureStorage).join('\n'),
  }
}

describe('signing in from the native apps (#227)', () => {
  it.each([['macos', 'Main'], ['ios', 'Overview']] as const)('takes the right password on %s and keeps a session the API accepts', async (platform, home) => {
    const user = await account()
    const { app, sent, signIn, stored } = await screen(platform)
    signIn(user.email, PASSWORD)
    await app.waitFor(() => app.replaced.includes(home), `${home} after sign-in`)
    expect(sent).toEqual(['GET /api/csrf-token 200', 'POST /login 200'])

    const token = /"token":"([^"]+)"/.exec(stored())?.[1]
    expect(token).toBeTruthy()
    const me = await routerFetch(`${BASE}/two-factor`, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } })
    expect(me.status).toBe(200)
  }, 30_000)

  it('says so when the password is wrong, and stores nothing', async () => {
    const user = await account()
    const { app, sent, signIn, stored } = await screen('macos')
    signIn(user.email, 'not the password')
    await app.waitFor(() => !!app.byTestID('signin-error'), 'the error')
    expect(sent.at(-1)).toBe('POST /login 401')
    expect(app.texts()).toContain('Invalid email or password.')
    expect(app.replaced).toEqual([])
    expect(stored()).toBe('')
  }, 30_000)

  it('asks a two-factor account for its code, and stores a session only after it', async () => {
    const user = await account()
    const { secret } = await (await actingAs(user).post('/generate-two-factor-secret', {})).json() as { secret: string }
    expect((await actingAs(user).post('/enable-two-factor', { code: await generateTwoFactorToken(secret) })).status).toBe(200)

    const { app, sent, signIn, fill, stored } = await screen('macos')
    signIn(user.email, PASSWORD)
    await app.waitFor(() => !!app.byTestID('signin-code'), 'the code field')
    expect(stored()).toBe('')

    // One time-step on: the code that confirmed setup cannot be replayed.
    setSystemTime(new Date(Date.now() + 31_000))
    fill('signin-code', await generateTwoFactorToken(secret))
    app.press(app.byTestID('signin-submit')!)
    await app.waitFor(() => app.replaced.includes('Main'), 'Main after the code')
    expect(sent.at(-1)).toBe('POST /verify-two-factor-login 200')
    expect(stored()).toContain('"token"')
  }, 30_000)

  it('is still refused without the token, so the tests above would notice', async () => {
    const user = await account()
    const answer = await routerFetch(`${BASE}/login`, {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: PASSWORD }),
    })
    expect(answer.status).toBe(403)
  })
})
