import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import desktopConfig from '../../config/desktop'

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
            register: async (id: string, accel: string) => { registered.push([id, accel]); return { id, accelerator: accel } },
          },
        },
      },
    })

    await settings.waitFor(() => settings.byTestID('settings-hotkey') !== undefined, 'Settings mounted')
    settings.type(settings.byTestID('settings-hotkey')!, 'cmd+alt+g')
    settings.press(settings.byTestID('settings-save')!)
    await settings.waitFor(() => registered.length > 0, 'Global hotkey re-registered live')
    expect(unregistered).toContain('summon-quick-geocode')
    expect(registered[0]).toEqual(['summon-quick-geocode', 'cmd+alt+g'])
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
