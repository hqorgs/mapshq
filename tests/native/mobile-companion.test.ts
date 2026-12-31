import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, status, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import mobileConfig from '../../config/mobile'

const ROOT = join(import.meta.dir, '..', '..')

let bundleCode = ''
let bundleIssues: Array<{ level?: string, message: string }> = []

beforeAll(async () => {
  const result = await compileNativeBundle({
    screens: {
      Overview: join(ROOT, 'resources/native/Overview.stx'),
      SignIn: join(ROOT, 'resources/native/SignIn.stx'),
      Alerts: join(ROOT, 'resources/native/Alerts.stx'),
    },
    initialScreen: 'Overview',
  })
  bundleCode = result.code
  bundleIssues = result.diagnostics.filter((d: { level?: string, message: string }) =>
    d.level === 'error' || (d.message !== 'dropped-subtree: style' && d.message !== 'dropped-subtree: script'),
  )
}, 30_000)

afterEach(unmountAllNativeScreens)

describe('MapsHQ mobile companion app (#137)', () => {
  it('configures iOS and Android native targets in config/mobile.ts reusing Overview, SignIn, and Alerts', () => {
    expect(bundleIssues).toEqual([])
    expect(mobileConfig.ios?.renderer).toBe('native')
    expect(mobileConfig.android?.renderer).toBe('native')
    // Craft wants paths with no trailing slash, and starts on `/` (the path of `url`)
    expect(mobileConfig.ios?.nativeScreens).toEqual({
      '/': 'Overview',
      '/sign-in': 'SignIn',
      '/alerts': 'Alerts',
    })
    expect(mobileConfig.ios?.tabs?.map(tab => tab.id)).toEqual(['/', '/alerts'])
    expect(mobileConfig.android?.tabs).toEqual(mobileConfig.ios?.tabs)
    expect(mobileConfig.android?.nativeScreens).toEqual(mobileConfig.ios?.nativeScreens)
    expect([mobileConfig.ios?.tintColor, mobileConfig.android?.tintColor]).toEqual(['#059669', '#059669'])
    // One full-bleed square for both: the systems cut the shape (#265).
    expect(mobileConfig.android?.appIcon).toBe(mobileConfig.ios?.appIcon)
    const icon = readFileSync(join(ROOT, mobileConfig.ios!.appIcon!))
    expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([1024, 1024])
    expect(mobileConfig.ios?.capabilities?.pushNotifications).toBe(true)
    expect(mobileConfig.ios?.splash && typeof mobileConfig.ios.splash === 'object' ? mobileConfig.ios.splash.preloadRoutes : []).toEqual(['/alerts'])
    // Android push needs the Firebase google-services.json; without it the app builds without push.
    expect(mobileConfig.android?.capabilities?.pushNotifications).toBe(Boolean(mobileConfig.android?.googleServicesFile))
  })

  it('follows the phone\'s Light and Dark Mode, as its screens do', () => {
    // Craft's shell is dark unless the app says otherwise, and the screens ask the shell.
    for (const platform of ['ios', 'android'] as const) {
      expect([platform, mobileConfig[platform]?.appearance]).toEqual([platform, 'system'])
      expect([platform, mobileConfig[platform]?.backgroundColor, mobileConfig[platform]?.backgroundColorDark]).toEqual([platform, '#f4fbf8', '#181c1e'])
    }
  })

  it.each(['ios', 'android'] as const)('renders Alerts, registers push token, marks an alert read, and updates alert preferences on %s', async (platform) => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-mob-1' }) }
    const devicePosts: Array<Record<string, unknown>> = []
    const reads: number[] = []

    const screen = mountNativeScreen(bundleCode, 'Alerts', {
      platform,
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      native: (module, method, args) => {
        if (module === 'SecureStorage' && method === 'get')
          return keychain[String(args[0])] ?? null
        return undefined
      },
      craft: {
        push: {
          register: async () => `${platform}-push-token-1234567890abcdef`,
        },
      },
      api: (path, init) => {
        if (path === '/api/devices' && (!init.method || init.method === 'GET'))
          return { data: [{ alertsQuota: true, alertsIncidents: true }] }
        if (path === '/api/devices' && init.method === 'POST') {
          const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
          devicePosts.push(body)
          return { data: body }
        }
        // GET /api/alerts and POST /api/alerts/{id}/read, as the server answers them.
        if (path === '/api/alerts') {
          return {
            data: [{
              id: 7,
              kind: 'quota_threshold',
              title: 'MapsHQ requests at 80%',
              body: '80,000 / 100,000 used this month.',
              createdAt: '2026-12-08T12:00:00Z',
              read: false,
            }],
          }
        }
        if (path === '/api/alerts/7/read' && init.method === 'POST') {
          reads.push(7)
          return { id: 7, read: true }
        }
        return {}
      },
    })

    await screen.waitFor(() => screen.byTestID('alert-7') !== undefined, 'Quota alert rendered')
    expect(screen.texts()).toContain('MapsHQ requests at 80%')

    // Marked read on the server, so it stays read on the next launch.
    screen.press(screen.byTestID('alert-read-7')!)
    await screen.waitFor(() => screen.texts().includes('Read'), 'Alert marked read')
    // The screen shows it at once; the request follows.
    await screen.waitFor(() => reads.length > 0, 'The server told')
    expect(reads).toEqual([7])

    // Register push token
    screen.press(screen.byTestID('alerts-enable-push')!)
    await screen.waitFor(() => devicePosts.length >= 1, 'Device registered for push')
    expect(devicePosts[0]!.platform).toBe(platform)
    expect(devicePosts[0]!.alertsQuota).toBe(true)

    // Disable quota alerts preference -> posts alertsQuota: false
    screen.press(screen.byTestID('pref-quota-alerts')!, 'onValueChange', { value: false })
    await screen.waitFor(() => devicePosts.length >= 2, 'Updated alert preference saved')
    expect(devicePosts[1]!.alertsQuota).toBe(false)
  }, 30_000)

  it.each(['ios', 'android'] as const)('lands on Overview after signing in on %s, which has no Main screen', async (platform) => {
    const signIn = mountNativeScreen(bundleCode, 'SignIn', {
      platform,
      secureStorage: {},
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      api: (path, init) => {
        if (path === '/api/csrf-token')
          return { token: 'csrf-1' }
        if (path === '/login' && init.method === 'POST') {
          // The server refuses a write that arrives without the token it handed out.
          if (new Headers(init.headers as Record<string, string>).get('X-CSRF-Token') !== 'csrf-1')
            return status(403, { error: 'CSRF token mismatch' })
          return { token: 'tok-mob-2', user: { email: 'dev@mapshq.test' } }
        }
        return status(404)
      },
    })
    await signIn.settle()
    // The companion app, not Studio: its own title, a bar title and no tab bar while signing in.
    expect(signIn.byTestID('signin-title')?.children).toEqual(['MapsHQ'])
    expect(signIn.bars).toContainEqual({ title: 'Sign in', tabBarHidden: true })
    signIn.type(signIn.byTestID('signin-email')!, 'dev@mapshq.test')
    signIn.type(signIn.byTestID('signin-password')!, 'secret123')
    signIn.press(signIn.byTestID('signin-submit')!)
    await signIn.waitFor(() => signIn.replaced.includes('Overview'), 'navigate to Overview after sign-in')
    expect(signIn.replaced).not.toContain('Main')
  }, 30_000)

  it.each(['ios', 'android'] as const)('sends a fresh install with no session from Overview and Alerts to SignIn on %s', async (platform) => {
    for (const screen of ['Overview', 'Alerts']) {
      const requests: string[] = []
      const app = mountNativeScreen(bundleCode, screen, {
        platform,
        secureStorage: {},
        appURL: 'https://mapshq.org',
        apiBase: 'https://mapshq.org',
        api: (path) => {
          requests.push(path)
          return status(401, { error: 'Unauthorized' })
        },
      })
      await app.waitFor(() => app.replaced.includes('SignIn'), `${screen} redirects to SignIn`)
      // It signs in first rather than asking the API without a token.
      expect(requests).toEqual([])
      app.unmount()
    }
  }, 30_000)
})
