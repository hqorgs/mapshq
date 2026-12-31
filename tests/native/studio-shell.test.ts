import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderHostConfig, resolveMacosDesktop, validateMacosDesktop } from '@stacksjs/desktop-build'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, status, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import desktopConfig from '../../config/desktop'
import uiConfig from '../../config/ui'
import { SETTINGS_WINDOW_OPTIONS } from '../../resources/functions/native/session'
import { sidebarIconStroke, themeSwatches } from '../../resources/native/desktop/appearance'

const ROOT = join(import.meta.dir, '..', '..')

let bundleCode = ''
let bundleIssues: Array<{ level?: string, message: string }> = []

beforeAll(async () => {
  const result = await compileNativeBundle({
    screens: {
      Main: join(ROOT, 'resources/native/Main.stx'),
      SignIn: join(ROOT, 'resources/native/SignIn.stx'),
      Settings: join(ROOT, 'resources/native/Settings.stx'),
    },
    initialScreen: 'Main',
  })
  bundleCode = result.code
  bundleIssues = result.diagnostics.filter((d: { level?: string, message: string }) =>
    d.level === 'error' || (d.message !== 'dropped-subtree: style' && d.message !== 'dropped-subtree: script'),
  )
}, 30_000)

afterEach(unmountAllNativeScreens)

function testNativeBridge(keychain: Record<string, string>, storage: Record<string, unknown> = {}) {
  return (module: string, method: string, args: unknown[]) => {
    if (module === 'SecureStorage' && method === 'get')
      return keychain[String(args[0])] ?? null
    if (module === 'Storage' && method === 'get')
      return storage[String(args[0])] ?? null
    return undefined
  }
}

describe('MapsHQ Studio native shell (#132)', () => {
  it('declares macos nativeScreens in config/desktop.ts, compiles cleanly, and imports session helpers from @stacksjs/stx/native/session', () => {
    const resolved = resolveMacosDesktop(desktopConfig.macos!)
    expect(desktopConfig.macos?.appName).toBe('MapsHQ Studio')
    expect(resolved.nativeScreensDir).toBe('resources/native')
    expect(resolved.initialScreen).toBe('Main')
    expect(validateMacosDesktop(resolved)).toEqual([])
    expect(desktopConfig.macos?.nativeScreens).toContain('Main')
    expect(desktopConfig.macos?.nativeScreens).toContain('SignIn')
    expect(desktopConfig.macos?.nativeScreens).toContain('Settings')

    const hostConfig = JSON.parse(renderHostConfig(resolved, 'development')) as {
      width?: number
      height?: number
      prewarmWindows?: Array<{ name: string, screen: string, keepAlive: boolean, closeBehavior: string, when: string }>
    }
    expect(hostConfig.width).toBe(1180)
    expect(hostConfig.height).toBe(760)
    expect(hostConfig.prewarmWindows).toContainEqual(expect.objectContaining({
      name: 'settings',
      screen: 'Settings',
      keepAlive: true,
      closeBehavior: 'hide',
      when: 'splash',
    }))
    expect(bundleIssues).toEqual([])

    const wrapper = readFileSync(join(ROOT, 'resources/functions/native/session.ts'), 'utf8')
    expect(wrapper).toContain("from '@stacksjs/stx/native/session'")
    expect(wrapper).toContain('keychainSession')
    expect(wrapper).toContain('nativeApi')
  })

  it('redirects Main to SignIn when no Keychain session exists', async () => {
    const app = mountNativeScreen(bundleCode, 'Main', {
      platform: 'macos',
      secureStorage: {},
      appURL: 'https://mapshq.org',
    })
    await app.waitFor(() => app.replaced.includes('SignIn'), 'redirect to SignIn')
    expect(app.replaced).toContain('SignIn')
  }, 30_000)

  it('signs in through /login, persists to Keychain across restarts, and clears on sign-out', async () => {
    const sharedKeychain: Record<string, string> = {}

    const signIn = mountNativeScreen(bundleCode, 'SignIn', {
      platform: 'macos',
      secureStorage: sharedKeychain,
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      api: (path, init) => {
        if (path === '/api/csrf-token')
          return { token: 'csrf-1' }
        if (path === '/login' && init.method === 'POST') {
          // The server refuses a write that arrives without the token it handed out.
          if (new Headers(init.headers as Record<string, string>).get('X-CSRF-Token') !== 'csrf-1')
            return status(403, { error: 'CSRF token mismatch' })
          const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
          if (body.email === 'dev@mapshq.test' && body.password === 'secret123')
            return { token: 'tok-studio-1', user: { email: 'dev@mapshq.test', name: 'Dev User' } }
          return status(401, { error: 'Unauthorized' })
        }
        return status(404)
      },
    })
    await signIn.settle()

    signIn.type(signIn.byTestID('signin-email')!, 'dev@mapshq.test')
    signIn.type(signIn.byTestID('signin-password')!, 'secret123')
    signIn.press(signIn.byTestID('signin-submit')!)

    await signIn.waitFor(() => signIn.replaced.includes('Main'), 'navigate to Main after sign-in')
    const persistedKeychain = { ...signIn.secureStorage }
    expect(Object.keys(persistedKeychain).some(k => persistedKeychain[k]?.includes('tok-studio-1'))).toBe(true)
    signIn.unmount()

    // Simulated restart: mount Main with the persisted Keychain
    const menusSet: Array<Array<{ label: string, items: Array<{ id?: string }> }>> = []
    const listeners: Array<(message: unknown) => void> = []
    const windows: Array<{ name: string, route: string }> = []
    const main = mountNativeScreen(bundleCode, 'Main', {
      platform: 'macos',
      secureStorage: persistedKeychain,
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      native: testNativeBridge(persistedKeychain),
      craft: {
        desktop: {
          setMenus: async (menus: (typeof menusSet)[number]) => { menusSet.push(menus); return true },
          onCommand: () => () => {},
          openWindow: async (window: { name: string, route: string }) => { windows.push(window); return { name: window.name } },
          onMessage: (callback: (message: unknown) => void) => { listeners.push(callback); return () => {} },
        },
      },
      api: (path, init) => {
        if (path === '/logout' && init.method === 'POST')
          return { ok: true }
        return status(404)
      },
    })
    await main.waitFor(() => main.byTestID('studio-account') !== undefined, 'Main renders signed-in account')
    expect(main.mutationErrors).toEqual([])
    expect(main.replaced).toEqual([])
    expect(main.texts()).toContain('dev@mapshq.test')
    // Craft skips a menu named after the app, which it draws itself: Sign Out has to be in another.
    expect(menusSet).toHaveLength(1)
    expect(menusSet[0]!.map(menu => menu.label)).toEqual(['Account', 'Navigate'])
    expect(menusSet[0]![0]!.items.map(item => item.id)).toEqual(['sign-out'])

    // The sidebar lists every section with its own icon, the open one selected
    const sections = ['overview', 'keys', 'playground', 'settings']
    const glyphs = new Set<string>()
    for (const id of sections) {
      expect(main.byTestID(`nav-${id}`)).toBeDefined()
      const glyph = main.byTestID(`sidebar-icon-${id}`)?.children.find(child => child.type === 'Path')
      expect(glyph?.props.stroke).toBe(sidebarIconStroke('light', 'glacier-mint'))
      glyphs.add(JSON.stringify(glyph?.props.geometry))
      expect(existsSync(join(ROOT, `resources/desktop/sidebar/${id}.svg`))).toBe(true)
    }
    expect(glyphs.size).toBe(sections.length)
    // Settings has a window of its own; signing out there signs this one out as well
    main.press(main.byTestID('nav-settings')!)
    expect(windows).toEqual([expect.objectContaining({ name: 'settings', route: 'Settings' })])
    expect(main.replaced).toEqual([])
    for (const listener of listeners)
      listener({ type: 'mapshq:signed-out' })
    await main.waitFor(() => main.replaced.includes('SignIn'), 'signed out from Settings')
    main.replaced.length = 0

    // Sign out clears Keychain and returns to SignIn
    main.press(main.byTestID('studio-signout')!)
    await main.waitFor(() => main.replaced.includes('SignIn'), 'navigate to SignIn after sign-out')
    expect(Object.values(main.secureStorage).some(v => v.includes('tok-studio-1'))).toBe(false)
  }, 30_000)

  it('displays signed-in email and API host on Settings', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-2', email: 'ops@mapshq.org' }) }
    const settings = mountNativeScreen(bundleCode, 'Settings', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      secureStorage: keychain,
      native: testNativeBridge(keychain),
    })
    await settings.waitFor(() => settings.texts().includes('ops@mapshq.org'), 'Settings loads account email')
    expect(settings.texts().some(t => t.includes('https://mapshq.org'))).toBe(true)
  }, 30_000)

  it('signs out from Settings: clears the Keychain, tells the main window and closes', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-4', email: 'ops@mapshq.org' }) }
    const posted: unknown[] = []
    let closed = 0
    const settings = mountNativeScreen(bundleCode, 'Settings', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      native: testNativeBridge(keychain),
      craft: { desktop: { onMessage: () => () => {}, post: async (message: unknown) => { posted.push(message); return true }, closeWindow: async () => { closed++ } } },
      api: () => ({ ok: true }),
    })
    await settings.waitFor(() => settings.texts().includes('ops@mapshq.org'), 'Settings mounted')
    settings.press(settings.byTestID('settings-signout')!)
    await settings.waitFor(() => closed === 1, 'Settings closes')
    expect(posted).toEqual([{ type: 'mapshq:signed-out' }])
    expect(Object.values(settings.secureStorage).some(v => v.includes('tok-4'))).toBe(false)
  }, 30_000)

  it('picks a theme and turns the Interface switches on and off in Settings', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-3', email: 'ops@mapshq.org' }) }
    const settings = mountNativeScreen(bundleCode, 'Settings', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      secureStorage: keychain,
      native: testNativeBridge(keychain),
    })
    await settings.waitFor(() => settings.texts().includes('ops@mapshq.org'), 'Settings mounted')

    for (const [scheme, other] of [['light', 'dark'], ['dark', 'light']] as const) {
      const before = settings.byTestID(`${other}-theme`)!.props.value
      const next = themeSwatches(scheme).find(s => s.id !== settings.byTestID(`${scheme}-theme`)!.props.value)!
      settings.press(settings.byTestID(`swatch-${next.id}`)!)
      await settings.waitFor(() => settings.byTestID(`${scheme}-theme`)!.props.value === next.id, `${scheme} theme picked`)
      expect(settings.byTestID(`${other}-theme`)!.props.value).toBe(before)
    }

    for (const id of ['tint-window', 'compact-sidebar', 'extended-palette-light', 'extended-palette-dark']) {
      for (const value of [true, false]) {
        settings.press(settings.byTestID(id)!, 'onValueChange', { value })
        await settings.waitFor(() => settings.byTestID(id)!.props.value === value, `${id} is ${value}`)
      }
    }
  }, 30_000)

  it('preloads initial Overview usage and prewarms Settings during launch without duplicate usage fetches', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-preload-1', email: 'warm@mapshq.test' }) }
    const preloadedWindows: Array<Record<string, unknown>> = []
    const usageRequests: string[] = []

    const main = mountNativeScreen(bundleCode, 'Main', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      native: testNativeBridge(keychain),
      craft: {
        desktop: {
          setMenus: async () => true,
          onCommand: () => () => {},
          onMessage: () => () => {},
          openWindow: async (window: { name: string }) => ({ name: window.name }),
          preloadWindow: async (window: Record<string, unknown>) => { preloadedWindows.push(window) },
        },
      },
      api: (path) => {
        if (path.startsWith('/api/usage')) {
          usageRequests.push(path)
          return {
            plan: 'pro',
            meters: [
              { meter: 'requests', used: 4_200, limit: 100_000 },
              { meter: 'sessions', used: 800, limit: 10_000 },
            ],
            daily: [{ day: '2026-12-30', meter: 'geocode_requests', count: 4_200 }],
          }
        }
        return status(404)
      },
    })

    await main.waitFor(() => main.byTestID('overview-ready') !== undefined, 'Overview renders preloaded data')
    await main.waitFor(() => preloadedWindows.length === 1, 'Settings window prewarmed during launch')
    expect(main.texts()).toContain('4,200')
    expect(usageRequests).toHaveLength(1)
    expect(preloadedWindows[0]).toMatchObject({
      name: SETTINGS_WINDOW_OPTIONS.name,
      route: SETTINGS_WINDOW_OPTIONS.route,
      title: SETTINGS_WINDOW_OPTIONS.title,
    })
  }, 30_000)

  it('ships canonical web favicons matching the native app icon and links them in config/ui.ts', () => {
    const faviconSvg = readFileSync(join(ROOT, 'public/favicon.svg'), 'utf8')
    const faviconIco = readFileSync(join(ROOT, 'public/favicon.ico'))
    const favicon32 = readFileSync(join(ROOT, 'public/favicon-32x32.png'))
    const manifest = JSON.parse(readFileSync(join(ROOT, 'public/site.webmanifest'), 'utf8')) as {
      icons?: Array<{ src?: string }>
    }

    expect(existsSync(join(ROOT, desktopConfig.macos!.icon!))).toBe(true)
    expect(faviconSvg).toContain('#0d7377')
    expect(faviconIco.includes(favicon32)).toBe(true)
    expect(existsSync(join(ROOT, 'public/favicon-192x192.png'))).toBe(true)
    expect(existsSync(join(ROOT, 'public/favicon-512x512.png'))).toBe(true)
    expect(existsSync(join(ROOT, 'public/apple-touch-icon.png'))).toBe(true)
    expect(manifest.icons?.map(icon => icon.src)).toEqual(['/favicon-192x192.png', '/favicon-512x512.png'])

    const headLinks = (uiConfig.app?.head?.link ?? []).map(entry => entry.href)
    expect(headLinks).toContain('/favicon.ico')
    expect(headLinks).toContain('/favicon.svg')
    expect(headLinks).toContain('/apple-touch-icon.png')
    expect(headLinks).toContain('/site.webmanifest')
  })
})
