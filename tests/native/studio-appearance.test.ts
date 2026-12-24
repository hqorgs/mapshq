import type { NativeNode, NativeScreen, NativeScreenOptions } from '@stacksjs/stx/native/testing'
import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import { desktopTheme } from '../../resources/native/desktop/appearance'

const ROOT = join(import.meta.dir, '..', '..')
const SCREENS = ['Main', 'SignIn', 'Overview', 'Keys', 'Playground', 'QuickGeocode', 'Alerts', 'Settings'] as const

let bundleCode = ''

beforeAll(async () => {
  const result = await compileNativeBundle({
    screens: Object.fromEntries(SCREENS.map(name => [name, join(ROOT, `resources/native/${name}.stx`)])),
    initialScreen: 'Main',
  })
  bundleCode = result.code
}, 60_000)

afterEach(unmountAllNativeScreens)

const light = desktopTheme('light', 'glacier-mint')
const dark = desktopTheme('dark', 'basalt-shore')

type Listener = (message: unknown, from: string) => void

function mountStudio(screen: string, options: NativeScreenOptions = {}) {
  const listeners: Listener[] = []
  const modifiers: Array<(keys: { command: boolean }) => void> = []
  const windows: Array<{ name: string, route: string }> = []
  const posted: Array<Record<string, unknown>> = []
  const modes: string[] = []
  const app = mountNativeScreen(bundleCode, screen, {
    platform: 'macos',
    appURL: 'https://mapshq.org',
    apiBase: 'https://mapshq.org',
    secureStorage: { 'mapshq.session': JSON.stringify({ token: 'tok-look', email: 'dev@mapshq.test' }) },
    api: path => path.startsWith('/api/usage')
      ? { plan: 'pro', meters: [{ meter: 'requests', used: 10, limit: 100 }], daily: [{ day: '2026-12-01', meter: 'geocode_requests', count: 10 }] }
      : { data: [] },
    craft: {
      desktop: {
        setMenus: async () => true,
        onCommand: () => () => {},
        onMessage: (callback: Listener) => { listeners.push(callback); return () => {} },
        onModifiers: (callback: (keys: { command: boolean }) => void) => { modifiers.push(callback); return () => {} },
        openWindow: async (window: { name: string, route: string }) => { windows.push(window); return { name: window.name } },
        closeWindow: async () => {},
        post: async (message: Record<string, unknown>) => { posted.push(message); return true },
        appearance: { get: async () => modes.at(-1) ?? 'system', set: async (mode: string) => { modes.push(mode); return mode } },
      },
    },
    ...options,
  })
  const tell = (message: Record<string, unknown>): void => listeners.forEach(listener => listener({ type: 'mapshq:theme', ...message }, 'settings'))
  const holdCommand = (command: boolean): void => modifiers.forEach(listener => listener({ command }))
  return { app, tell, holdCommand, windows, posted, modes }
}

const colorOf = (node?: NativeNode): unknown => node?.style.color
const mainReady = (app: NativeScreen) => app.waitFor(() => app.byTestID('studio-account') !== undefined, 'Main is signed in')

describe('MapsHQ appearance on every native screen (#225)', () => {
  const titles: Array<[string, string]> = [
    ['SignIn', 'signin-title'],
    ['Overview', 'overview-title'],
    ['Keys', 'keys-title'],
    ['Playground', 'playground-title'],
    ['QuickGeocode', 'qg-title'],
    ['Alerts', 'alerts-title'],
  ]

  it.each(titles)('%s opens in the system appearance and follows it', async (screen, title) => {
    const { app } = mountStudio(screen, { colorScheme: 'dark' })
    await app.waitFor(() => app.byTestID(title) !== undefined, `${screen} drawn`)
    expect(colorOf(app.byTestID(title))).toBe(dark.text.color)

    app.appearance('light')
    await app.waitFor(() => colorOf(app.byTestID(title)) === light.text.color, `${screen} turns light`)
    expect(app.mutationErrors).toEqual([])
  }, 30_000)

  it.each([
    ['Keys', 'keys-page'],
    ['Playground', 'playground-page'],
    ['QuickGeocode', 'qg-page'],
    ['Alerts', 'alerts-page'],
  ])('%s stacks its title above its content', async (screen, page) => {
    const { app } = mountStudio(screen)
    await app.waitFor(() => app.byTestID(page) !== undefined, `${screen} drawn`)
    // A bare `flex` class is a row, on a native host as in a browser.
    expect(app.byTestID(page)!.style.flexDirection).not.toBe('row')
  }, 30_000)

  it('draws each section beside the sidebar, and opens Settings in a window of its own', async () => {
    const { app, windows } = mountStudio('Main')
    await mainReady(app)
    await app.waitFor(() => app.byTestID('overview-title') !== undefined, 'Overview is open first')

    for (const [nav, title] of [['nav-keys', 'keys-title'], ['nav-playground', 'playground-title'], ['nav-overview', 'overview-title']] as const) {
      app.press(app.byTestID(nav)!)
      await app.waitFor(() => app.byTestID(title) !== undefined, `${nav} opens its section`)
      expect(app.byTestID('studio-sidebar')).toBeDefined()
      expect(app.byTestID(nav)?.props.accessibilityState).toEqual({ selected: true })
    }
    expect(app.messages.some(message => message.type === 'NAVIGATE')).toBe(false)

    app.press(app.byTestID('nav-settings')!)
    expect(windows).toEqual([expect.objectContaining({ name: 'settings', route: 'Settings' })])
    expect(app.byTestID('overview-title')).toBeDefined()
  }, 30_000)

  it('applies what is chosen in Settings while Studio is open', async () => {
    const { app, tell, holdCommand } = mountStudio('Main')
    await mainReady(app)
    const sidebar = () => app.byTestID('studio-sidebar')!
    const row = () => app.byTestID('nav-overview')!

    // A pinned appearance wins over the system's, and gives way again
    tell({ appearanceMode: 'dark' })
    await app.waitFor(() => colorOf(app.byTestID('studio-brand')) === dark.text.color, 'pinned to dark')
    app.appearance('dark')
    tell({ appearanceMode: 'light' })
    await app.waitFor(() => colorOf(app.byTestID('studio-brand')) === light.text.color, 'pinned to light')
    tell({ appearanceMode: 'system' })
    await app.waitFor(() => colorOf(app.byTestID('studio-brand')) === dark.text.color, 'back to the system appearance')

    tell({ scheme: 'dark', id: 'ink-meridian' })
    await app.waitFor(() => colorOf(app.byTestID('studio-brand')) === desktopTheme('dark', 'ink-meridian').text.color, 'another dark theme')

    const roomy = row().style.height as number
    tell({ compactSidebar: true })
    await app.waitFor(() => (row().style.height as number) < roomy, 'compact rows')

    expect(sidebar().style.left).toBe(0)
    tell({ sidebarPosition: 'right' })
    await app.waitFor(() => sidebar().style.right === 0 && (sidebar().style.left ?? null) === null, 'sidebar on the right')

    const canvas = () => app.byTestID('studio-shell')!.style.backgroundColor
    const tinted = canvas()
    tell({ tintWindow: false })
    await app.waitFor(() => canvas() !== tinted, 'untinted window')

    // Shortcut hints: while Command is held, always, or never
    expect(app.byTestID('hint-overview')).toBeUndefined()
    holdCommand(true)
    await app.waitFor(() => app.byTestID('hint-overview') !== undefined, 'hints while Command is held')
    holdCommand(false)
    await app.waitFor(() => app.byTestID('hint-overview') === undefined, 'hints gone again')
    tell({ shortcutHintMode: 'always' })
    await app.waitFor(() => app.byTestID('hint-overview') !== undefined, 'hints always shown')
    tell({ shortcutHintMode: 'never' })
    holdCommand(true)
    await app.waitFor(() => app.byTestID('hint-overview') === undefined, 'hints never shown')
  }, 30_000)

  it('draws charts in the theme\'s colours once the extended palette is on', async () => {
    const { app, tell } = mountStudio('Main')
    await app.waitFor(() => app.byTestID('series-requests') !== undefined, 'chart drawn')
    const line = () => app.byTestID('series-requests')!.props.stroke
    const standard = line()
    expect(standard).not.toBe(light.accentSolid)
    tell({ extendedPalette: true })
    await app.waitFor(() => line() === light.accentSolid, 'chart in the theme accent')
  }, 30_000)

  it('pins the window itself to the appearance picked in Settings', async () => {
    const { app, modes, posted } = mountStudio('Settings')
    await app.waitFor(() => app.byTestID('appearance-dark') !== undefined, 'Settings drawn')
    app.press(app.byTestID('appearance-dark')!)
    await app.waitFor(() => modes.includes('dark'), 'AppKit appearance set')
    expect(posted.at(-1)).toMatchObject({ type: 'mapshq:theme', appearanceMode: 'dark' })
  }, 30_000)

  it('names every choice in Settings and says which one is picked', async () => {
    const { app } = mountStudio('Settings')
    await app.waitFor(() => app.byTestID('appearance-dark') !== undefined, 'Settings drawn')
    app.press(app.byTestID('appearance-dark')!)
    await app.waitFor(() => (app.byTestID('appearance-dark')!.props.accessibilityState as { selected?: boolean }).selected === true, 'Dark is picked')
    expect(app.byTestID('appearance-dark')!.props).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: 'Dark appearance' })
    expect(app.byTestID('appearance-system')!.props.accessibilityState).toEqual({ selected: false })
    expect(app.byTestID('sidebar-pos-right')!.props.accessibilityLabel).toBe('Sidebar on the right')
    expect(app.byTestID('swatch-glacier-mint')!.props.accessibilityLabel).toBe('Glacier Mint')
    expect(app.ofType('Switch').map(node => node.props.accessibilityLabel ?? node.props['aria-label'])).not.toContain('Toggle switch')
  }, 30_000)

  it('opens with the choices kept from the last launch', async () => {
    const { app } = mountStudio('Main', {
      storage: { 'mapshq.desktop.appearanceMode': 'dark', 'mapshq.desktop.theme.dark': 'ink-meridian', 'mapshq.desktop.sidebarPosition': 'right' },
    })
    await mainReady(app)
    expect(colorOf(app.byTestID('studio-brand'))).toBe(desktopTheme('dark', 'ink-meridian').text.color)
    expect(app.byTestID('studio-sidebar')!.style.right).toBe(0)
  }, 30_000)
})
