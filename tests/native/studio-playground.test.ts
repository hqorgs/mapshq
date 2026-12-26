import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import desktopConfig from '../../config/desktop'
import { describeRequest } from '../../resources/components/PlaygroundState'
import { inspectorRows, resultPoint, suggestQuery, toMarkers, toNativeSuggestions } from '../../resources/functions/playground/request'

const ROOT = join(import.meta.dir, '..', '..')

let bundleCode = ''
let bundleIssues: Array<{ level?: string, message: string }> = []

beforeAll(async () => {
  const result = await compileNativeBundle({
    screens: {
      Playground: join(ROOT, 'resources/native/Playground.stx'),
      SignIn: join(ROOT, 'resources/native/SignIn.stx'),
    },
    initialScreen: 'Playground',
  })
  bundleCode = result.code
  bundleIssues = result.diagnostics.filter((d: { level?: string, message: string }) =>
    d.level === 'error' || (d.message !== 'dropped-subtree: style' && d.message !== 'dropped-subtree: script'),
  )
}, 30_000)

afterEach(unmountAllNativeScreens)

// Searching, retrieving and metering run against the real API in tests/feature/native-contract.test.ts.
describe('MapsHQ Studio native Playground (#135)', () => {
  it('compiles with native maps enabled and draws a Map with the MapsHQ vector tiles, never a web view', async () => {
    expect(bundleIssues).toEqual([])
    expect(desktopConfig.macos?.maps).toBe(true)
    expect(desktopConfig.macos?.nativeScreens).toContain('Playground')

    const screen = mountNativeScreen(bundleCode, 'Playground', { platform: 'macos', appURL: 'https://mapshq.org', apiBase: 'https://mapshq.org', api: (path: string) => String(path).includes('/api/playground/map') ? { url: 'https://tiles.mapshq.org/tiles.json', key: 'public-key', layers: { light: [{ id: 'light-water' }], dark: [{ id: 'dark-water' }] } } : { data: [] } })
    await screen.settle(20)
    const map = screen.byTestID('playground-map')!
    expect(map.type).toBe('Map')
    expect(map.props.vectorTiles).toEqual({ url: 'https://tiles.mapshq.org/tiles.json', layers: [{ id: 'light-water' }] })
    expect(map.props.requestHeaders).toEqual({ 'X-MapsHQ-Key': 'public-key' })
    expect(screen.ofType('WebView')).toEqual([])

    // The map keeps the system's when it cannot use ours, and that is said.
    expect(screen.byTestID('playground-notice')).toBeFalsy()
    screen.press(map, 'onError', { code: 'UNSUPPORTED_STYLE' })
    await screen.settle(20)
    expect(screen.byTestID('playground-notice')).toBeFalsy()
    screen.press(map, 'onError', { code: 'INVALID_SOURCE', message: 'vectorTiles URLs must be https' })
    await screen.settle(20)
    expect(screen.texts().join()).toContain('this is the system map')
  }, 30_000)

  it('leaves out of the request what the API would refuse', () => {
    const request = describeRequest(suggestQuery({ q: ' rue jadin ', sessionToken: '', countries: 'fr, xyz, FR', limit: 'many', types: 'address, planet', near: { lat: 48.88, lng: 2.3 } }))
    expect(Object.fromEntries(request.params)).toEqual({ q: 'rue jadin', lat: '48.88', lng: '2.3', countries: 'fr', types: 'address' })
    expect(suggestQuery({ q: 'x', sessionToken: '', limit: '500' }).limit).toBe(10)
  })

  it('never puts a result without a point at 0,0', () => {
    const nowhere = { id: 'a', text: 'Somewhere' }
    expect(resultPoint(nowhere)).toBeNull()
    expect(toMarkers([nowhere, { id: 'b', text: 'B', center: { lat: 1, lng: 2 } }])).toEqual([{ id: 'b', geometry: [1, 2], title: 'B' }])
    expect(toNativeSuggestions([nowhere])).toEqual([{ id: 'a', title: 'Somewhere' }])
    expect(inspectorRows([nowhere], [])[0]!.parts).toBe('confidence: unknown · no score parts')
  })
})
