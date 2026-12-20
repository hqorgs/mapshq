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

  it('searches with a single session token and copies address, lat,lng, and JSON to clipboard', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-qg-1' }) }
    const storage: Record<string, unknown> = {
      'mapshq.studio.quick_geocode_prefs': { hotkey: 'cmd+shift+space', copyFormat: 'address', countryBias: 'US', launchAtLogin: false },
    }
    const clipboard: string[] = []
    let suggestToken = ''
    let retrieveToken = ''

    const screen = mountNativeScreen(bundleCode, 'QuickGeocode', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      storage,
      native: (module, method, args) => {
        if (module === 'SecureStorage' && method === 'get')
          return keychain[String(args[0])] ?? null
        if (module === 'Storage' && method === 'get')
          return storage[String(args[0])] ?? null
        if (module === 'Clipboard' && method === 'write') {
          clipboard.push(String(args[0]))
          return true
        }
        return undefined
      },
      api: (path) => {
        if (path.startsWith('/v1/suggest')) {
          const params = new URLSearchParams(path.split('?')[1] ?? '')
          suggestToken = params.get('session_token') ?? ''
          return {
            features: [{
              id: 'us:dc:1600-penn',
              properties: { name: '1600 Pennsylvania Avenue NW', place_formatted: 'Washington, DC 20500' },
            }],
          }
        }
        if (path.startsWith('/v1/retrieve/')) {
          const params = new URLSearchParams(path.split('?')[1] ?? '')
          retrieveToken = params.get('session_token') ?? ''
          return {
            feature: {
              id: 'us:dc:1600-penn',
              geometry: { type: 'Point', coordinates: [-77.0365, 38.8977] },
              properties: { full_address: '1600 Pennsylvania Avenue NW, Washington, DC 20500, US' },
            },
          }
        }
        return {}
      },
    })

    await screen.waitFor(() => screen.byTestID('qg-search') !== undefined, 'Quick Geocode search ready')
    const search = screen.byTestID('qg-search')!
    screen.type(search, '1600 pennsylvania')
    await screen.waitFor(() => suggestToken.length > 0, 'Suggest fired with session token')

    screen.press(search, 'onSuggestionSelect', { id: 'us:dc:1600-penn' })
    await screen.waitFor(() => screen.byTestID('qg-result') !== undefined, 'Result displayed')
    expect(retrieveToken).toBe(suggestToken)
    expect(clipboard[0]).toBe('1600 Pennsylvania Avenue NW, Washington, DC 20500, US')

    screen.press(screen.byTestID('qg-copy-latlng')!)
    await screen.waitFor(() => clipboard.length >= 2, 'lat,lng copied')
    expect(clipboard[1]).toBe('38.897700,-77.036500')

    screen.press(screen.byTestID('qg-copy-json')!)
    await screen.waitFor(() => clipboard.length >= 3, 'JSON copied')
    expect(JSON.parse(clipboard[2]!).id).toBe('us:dc:1600-penn')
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
