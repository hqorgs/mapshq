import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import desktopConfig from '../../config/desktop'
import studioApp from '../../resources/native/app'

const ROOT = join(import.meta.dir, '..', '..')

let bundleCode = ''
let bundleIssues: Array<{ level?: string, message: string }> = []

beforeAll(async () => {
  const result = await compileNativeBundle({
    screens: {
      QuickGeocode: join(ROOT, 'resources/native/QuickGeocode.stx'),
      Settings: join(ROOT, 'resources/native/Settings.stx'),
      SignIn: join(ROOT, 'resources/native/SignIn.stx'),
      Playground: join(ROOT, 'resources/native/Playground.stx'),
    },
    initialScreen: 'QuickGeocode',
  })
  bundleCode = result.code
  bundleIssues = result.diagnostics.filter((d: { level?: string, message: string }) =>
    d.level === 'error' || (d.message !== 'dropped-subtree: style' && d.message !== 'dropped-subtree: script'),
  )
}, 30_000)

afterEach(unmountAllNativeScreens)

// Searching and copying run against the real API in tests/feature/native-contract.test.ts.
describe('MapsHQ menu-bar Quick Geocode (#136)', () => {
  it('declares native status item and global hotkey in config/desktop.ts', () => {
    expect(bundleIssues).toEqual([])
    expect(desktopConfig.macos?.statusItems?.[0]?.id).toBe('quick-geocode')
    expect(desktopConfig.macos?.statusItems?.[0]?.popover?.screen).toBe('QuickGeocode')
    expect(desktopConfig.macos?.globalShortcuts?.[0]).toEqual({
      id: 'summon-quick-geocode',
      accelerator: 'cmd+shift+space',
    })
  })

  it('shows a sign-in prompt when signed out', async () => {
    const screen = mountNativeScreen(bundleCode, 'QuickGeocode', {
      platform: 'macos',
      secureStorage: {},
      native: () => null,
    })
    await screen.waitFor(() => screen.byTestID('qg-signed-out') !== undefined, 'Signed-out prompt rendered')
    expect(screen.byTestID('qg-search')).toBeUndefined()
  }, 30_000)

  it('re-registers the global hotkey live when saved in Settings', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-qg-2', email: 'ops@mapshq.org' }) }
    const registered: Array<[string, string]> = []
    const unregistered: string[] = []
    let taken = false

    const settings = mountNativeScreen(bundleCode, 'Settings', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      secureStorage: keychain,
      native: (module, method, args) => {
        if (module === 'SecureStorage' && method === 'get')
          return keychain[String(args[0])] ?? null
        return null
      },
      craft: {
        desktop: {
          shortcuts: {
            unregister: async (id: string) => { unregistered.push(id); return true },
            register: async (id: string, accel: string) => {
              if (taken)
                throw new Error(`${accel} is already used by another app.`)
              registered.push([id, accel])
              return { id, accelerator: accel }
            },
          },
        },
      },
    })

    await settings.waitFor(() => settings.byTestID('settings-hotkey') !== undefined, 'Settings mounted')
    settings.type(settings.byTestID('settings-hotkey')!, 'cmd+alt+g')
    settings.press(settings.byTestID('settings-save')!)
    await settings.waitFor(() => registered.length > 0, 'Global hotkey re-registered live')
    expect(registered).toEqual([['summon-quick-geocode', 'cmd+alt+g']])

    // A combination another app holds is refused, and the working one is never given up for it.
    taken = true
    settings.type(settings.byTestID('settings-hotkey')!, 'cmd+space')
    settings.press(settings.byTestID('settings-save')!)
    await settings.waitFor(() => String(settings.byTestID('settings-notice')?.children[0] ?? '').includes('already used'), 'refusal shown')
    expect(unregistered).toEqual([])
  }, 30_000)

  it('shows the system launch-at-login state and applies a change on save', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-qg-3', email: 'ops@mapshq.org' }) }
    const applied: boolean[] = []
    let answer: Record<string, unknown> = { enabled: true, supported: true, status: 'enabled' }

    const settings = mountNativeScreen(bundleCode, 'Settings', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      secureStorage: keychain,
      native: (module, method, args) => {
        if (module === 'SecureStorage' && method === 'get')
          return keychain[String(args[0])] ?? null
        return null
      },
      craft: {
        desktop: {
          shortcuts: { unregister: async () => true, register: async (id: string, accelerator: string) => ({ id, accelerator }) },
          launchAtLogin: {
            get: async () => ({ enabled: true, supported: true, status: 'enabled' }),
            set: async (enabled: boolean) => { applied.push(enabled); return { ...answer, enabled } },
          },
        },
      },
    })

    // Saved preferences say off by default; the system says the app is a login item.
    await settings.waitFor(() => settings.byTestID('settings-launch-login')?.props.value === true, 'switch shows the system state')

    settings.press(settings.byTestID('settings-launch-login')!, 'onValueChange', { value: false })
    settings.press(settings.byTestID('settings-save')!)
    await settings.waitFor(() => applied.length === 1, 'launch at login applied')
    expect(applied).toEqual([false])
    await settings.waitFor(() => String(settings.byTestID('settings-notice')?.children[0] ?? '').startsWith('Saved preferences.'), 'saved')

    // macOS can hold a new login item for the person's approval: say where.
    answer = { enabled: false, supported: true, status: 'requiresApproval' }
    settings.press(settings.byTestID('settings-launch-login')!, 'onValueChange', { value: true })
    settings.press(settings.byTestID('settings-save')!)
    await settings.waitFor(() => applied.length === 2, 'launch at login applied again')
    expect(applied).toEqual([false, true])
    await settings.waitFor(() => String(settings.byTestID('settings-notice')?.children[0] ?? '').includes('Login Items'), 'approval note shown')
    settings.unmount()
  }, 30_000)
})

/** The parts of `craft.desktop` the app script uses, behaving as Craft's host does. */
function fakeHost(options: { hotkey?: string, taken?: boolean } = {}) {
  const calls: string[] = []
  const posted: unknown[] = []
  let shown = false
  let accelerator = 'cmd+shift+space'
  let onShortcut: ((event: { id: string, accelerator: string }) => void) | undefined
  let onCommand: ((id: string) => void) | undefined
  const craft = {
    storage: { get: async () => options.hotkey ? { hotkey: options.hotkey } : null },
    desktop: {
      quit: async () => { calls.push('quit'); return true },
      closeWindow: async () => { calls.push('closeWindow') },
      openWindow: async (window: { name: string, route: string }) => { calls.push(`open ${window.name} ${window.route}`); return { name: window.name } },
      post: async (message: unknown) => { posted.push(message); return true },
      onCommand: (callback: (id: string) => void) => { onCommand = callback; return () => { onCommand = undefined } },
      onGlobalShortcut: (callback: typeof onShortcut) => { onShortcut = callback; return () => { onShortcut = undefined } },
      shortcuts: {
        register: async (id: string, next: string) => {
          if (options.taken)
            throw new Error(`${next} is already used by another app.`)
          accelerator = next
          return { id, accelerator }
        },
      },
      statusItem: {
        list: async () => [{ id: 'quick-geocode', shown }],
        show: async () => { shown = true; return true },
        hide: async () => { shown = false; return true },
      },
    },
  }
  return {
    craft: craft as unknown as Parameters<typeof studioApp>[0],
    calls,
    posted,
    isShown: () => shown,
    accelerator: () => accelerator,
    listening: () => Boolean(onShortcut || onCommand),
    press: async (id: string) => { onShortcut?.({ id, accelerator }); await Bun.sleep(0) },
    command: async (id: string) => { onCommand?.(id); await Bun.sleep(0) },
  }
}

describe('MapsHQ Studio app script (#132, #136)', () => {
  it('is the app the build runs for its whole life', async () => {
    expect(desktopConfig.macos?.nativeApp).toBe('resources/native/app.ts')
    const bundle = await compileNativeBundle({
      screens: { SignIn: join(ROOT, 'resources/native/SignIn.stx') },
      initialScreen: 'SignIn',
      app: join(ROOT, desktopConfig.macos!.nativeApp!),
    })
    expect(bundle.diagnostics.filter((d: { level?: string }) => d.level === 'error')).toEqual([])
    expect(bundle.code).toContain('mapshq:open-section')
  }, 30_000)

  it('opens Quick Geocode on the hotkey and closes it on the next press', async () => {
    const host = fakeHost()
    await studioApp(host.craft)
    await host.press('summon-quick-geocode')
    expect(host.isShown()).toBe(true)
    await host.press('summon-quick-geocode')
    expect(host.isShown()).toBe(false)
    await host.press('some-other-shortcut')
    expect(host.isShown()).toBe(false)
  })

  it('registers the saved hotkey at launch, and keeps the default when it is taken', async () => {
    const saved = fakeHost({ hotkey: 'cmd+alt+g' })
    await studioApp(saved.craft)
    expect(saved.accelerator()).toBe('cmd+alt+g')

    const taken = fakeHost({ hotkey: 'cmd+alt+g', taken: true })
    const stop = await studioApp(taken.craft)
    expect(taken.accelerator()).toBe('cmd+shift+space')
    await taken.press('summon-quick-geocode')
    expect(taken.isShown()).toBe(true)

    stop?.()
    expect(taken.listening()).toBe(false)
  })

  it('answers every entry of the menu-bar item\'s menu', async () => {
    const ids = desktopConfig.macos!.statusItems![0]!.menu!.flatMap(item => 'id' in item && item.id ? [item.id] : [])
    expect(ids).toEqual(['open-studio', 'settings', 'quit'])
    const host = fakeHost()
    await studioApp(host.craft)
    for (const id of ids)
      await host.command(id)
    // Quit ends the app; closing the window would leave it running in the menu bar.
    expect(host.calls).toEqual(['open main Main', 'open main Main', 'quit'])
    expect(host.posted).toEqual([{ type: 'mapshq:open-section', section: 'Settings' }])
  })
})
