import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, status, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'

const ROOT = join(import.meta.dir, '..', '..')

let bundleCode = ''
let bundleIssues: Array<{ level?: string, message: string }> = []

beforeAll(async () => {
  const result = await compileNativeBundle({
    screens: {
      Overview: join(ROOT, 'resources/native/Overview.stx'),
      SignIn: join(ROOT, 'resources/native/SignIn.stx'),
    },
    initialScreen: 'Overview',
  })
  bundleCode = result.code
  bundleIssues = result.diagnostics.filter((d: { level?: string, message: string }) =>
    d.level === 'error' || (d.message !== 'dropped-subtree: style' && d.message !== 'dropped-subtree: script'),
  )
}, 30_000)

afterEach(unmountAllNativeScreens)

function keychainBridge(keychain: Record<string, string>) {
  return (module: string, method: string, args: unknown[]) => {
    if (module === 'SecureStorage' && method === 'get')
      return keychain[String(args[0])] ?? null
    return undefined
  }
}

describe('MapsHQ Studio native Overview screen (#133)', () => {
  it('renders period totals and native SVG charts matching /api/usage without any WebView', async () => {
    expect(bundleIssues).toEqual([])
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-ov-1', email: 'dev@mapshq.test' }) }
    const requestedPaths: string[] = []

    const screen = mountNativeScreen(bundleCode, 'Overview', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      native: keychainBridge(keychain),
      api: (path) => {
        requestedPaths.push(path)
        if (path.includes('period=previous')) {
          return {
            plan: 'pro',
            meters: [
              { meter: 'requests', used: 1_200, limit: 100_000 },
              { meter: 'sessions', used: 300, limit: 10_000 },
            ],
            daily: [
              { day: '2026-11-10', meter: 'geocode_requests', count: 1_200 },
              { day: '2026-11-10', meter: 'suggest_sessions', count: 300 },
            ],
          }
        }
        return {
          plan: 'pro',
          meters: [
            { meter: 'requests', used: 25_000, limit: 100_000 },
            { meter: 'sessions', used: 4_000, limit: 10_000 },
          ],
          daily: [
            { day: '2026-12-01', meter: 'geocode_requests', count: 10_000 },
            { day: '2026-12-02', meter: 'geocode_requests', count: 15_000 },
            { day: '2026-12-02', meter: 'suggest_sessions', count: 4_000 },
          ],
        }
      },
    })

    await screen.waitFor(() => screen.byTestID('overview-ready') !== undefined, 'Overview ready state')
    expect(screen.ofType('WebView')).toEqual([])
    expect(screen.ofType('Path').length).toBeGreaterThanOrEqual(2)
    // Each endpoint's bar is as wide as its share of the busiest one.
    expect(screen.byTestID('endpoint-bar-search')!.style.width).toBe('100%')
    expect(screen.byTestID('endpoint-bar-reverse')!.style.width).toBe('0%')
    expect(screen.texts()).toContain('25,000')
    expect(screen.texts()).toContain('4,000')
    expect(screen.texts()).toContain('40%')
    expect(screen.texts()).toContain('Pro')

    // Switching period re-fetches and redraws without restarting
    screen.press(screen.byTestID('overview-period')!, 'onValueChange', { value: 'last_period' })
    await screen.waitFor(() => screen.texts().includes('1,200'), 'Overview updates after period switch')
    expect(requestedPaths.some(p => p.includes('period=previous'))).toBe(true)
  }, 30_000)

  it('shows empty state when usage is zero and error state on network failure', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-ov-2' }) }

    const empty = mountNativeScreen(bundleCode, 'Overview', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      native: keychainBridge(keychain),
      api: () => ({
        plan: 'free',
        meters: [
          { meter: 'requests', used: 0, limit: 10_000 },
          { meter: 'sessions', used: 0, limit: 1_000 },
        ],
        daily: [],
      }),
    })
    await empty.waitFor(() => empty.byTestID('overview-empty') !== undefined, 'Overview empty state')
    expect(empty.byTestID('overview-timeseries-chart')).toBeUndefined()
    empty.unmount()

    const errored = mountNativeScreen(bundleCode, 'Overview', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      native: keychainBridge(keychain),
      api: () => status(503, { error: 'Service unavailable' }),
    })
    await errored.waitFor(() => errored.byTestID('overview-error') !== undefined, 'Overview error state')
    expect(errored.byTestID('overview-ready')).toBeUndefined()
  }, 30_000)
})
