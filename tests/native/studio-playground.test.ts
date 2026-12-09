import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, unmountAllNativeScreens } from '@stacksjs/stx/native/testing'
import desktopConfig from '../../config/desktop'
import { buildPlaygroundCurl, buildRetrievePath, buildSuggestPath, extractRankingBreakdown, MAPSHQ_VECTOR_STYLE_URL } from '../../resources/functions/playground/request'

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

describe('MapsHQ Studio native Playground (#135)', () => {
  it('enables native maps in config/desktop.ts and builds clean suggest/retrieve/curl requests', () => {
    expect(bundleIssues).toEqual([])
    expect(desktopConfig.macos?.maps).toBe(true)
    expect(desktopConfig.macos?.nativeScreens).toContain('Playground')

    const suggest = buildSuggestPath({ q: '12 rue jadin', sessionToken: 'sess-1', countries: 'fr', limit: 5, debug: true })
    expect(suggest).toContain('q=12+rue+jadin')
    expect(suggest).toContain('session_token=sess-1')
    expect(suggest).toContain('countries=FR')
    expect(suggest).toContain('debug=1')

    const retrieve = buildRetrievePath('addr:123', 'sess-1')
    expect(retrieve).toBe('/v1/retrieve/addr%3A123?session_token=sess-1')

    const curl = buildPlaygroundCurl('https://api.mapshq.org', suggest)
    expect(curl).toContain('X-MapsHQ-Key: $MAPSHQ_KEY')
    expect(curl).toContain('https://api.mapshq.org/v1/suggest?')

    const breakdown = extractRankingBreakdown({
      id: 'f1',
      properties: {
        full_address: '12 Rue Jadin, Paris',
        confidence: 'rooftop',
        debug: { parts: { text_match: 0.98, distance: 0.9, importance: 0.65, house_number: 1 } },
      },
    })
    expect(breakdown.confidence).toBe('rooftop')
    expect(breakdown.textMatch).toBe(0.98)
    expect(breakdown.houseNumber).toBe(1)
  })

  it('fetches debounced suggestions, retrieves with matching session_token, moves native Map, inspects scores, and copies curl', async () => {
    const keychain = { 'mapshq.session': JSON.stringify({ token: 'tok-pg-1' }) }
    const clipboard: string[] = []
    let suggestSessionToken = ''
    let retrieveSessionToken = ''

    const screen = mountNativeScreen(bundleCode, 'Playground', {
      platform: 'macos',
      appURL: 'https://mapshq.org',
      apiBase: 'https://mapshq.org',
      secureStorage: keychain,
      native: (module, method, args) => {
        if (module === 'SecureStorage' && method === 'get')
          return keychain[String(args[0])] ?? null
        if (module === 'Clipboard' && method === 'write') {
          clipboard.push(String(args[0]))
          return true
        }
        return undefined
      },
      api: (path) => {
        if (path.startsWith('/v1/suggest')) {
          const params = new URLSearchParams(path.split('?')[1] ?? '')
          suggestSessionToken = params.get('session_token') ?? ''
          return {
            features: [
              {
                id: 'fr:paris:12-jadin',
                geometry: { type: 'Point', coordinates: [2.3071, 48.8809] },
                properties: {
                  name: '12 Rue Jadin',
                  full_address: '12 Rue Jadin, 75017 Paris, France',
                  place_formatted: '75017 Paris, France',
                  confidence: 'rooftop',
                  debug: { parts: { text_match: 0.99, distance: 0.95, importance: 0.72, house_number: 1 } },
                },
              },
            ],
          }
        }
        if (path.startsWith('/v1/retrieve/')) {
          const params = new URLSearchParams(path.split('?')[1] ?? '')
          retrieveSessionToken = params.get('session_token') ?? ''
          return {
            feature: {
              id: 'fr:paris:12-jadin',
              geometry: { type: 'Point', coordinates: [2.3071, 48.8809] },
              properties: {
                full_address: '12 Rue Jadin, 75017 Paris, France',
                confidence: 'rooftop',
                country_code: 'FR',
                postcode: '75017',
              },
            },
          }
        }
        return {}
      },
    })
    await screen.settle(20)

    const mapNode = screen.byTestID('playground-map')!
    expect(mapNode.type).toBe('Map')
    expect(screen.ofType('WebView')).toEqual([])
    expect(mapNode.props.styleUrl).toBe(MAPSHQ_VECTOR_STYLE_URL)

    // Type query -> debounced suggest populates popover & inspector
    const searchInput = screen.byTestID('playground-search')!
    screen.type(searchInput, '12 rue jadin')
    await screen.waitFor(() => screen.byTestID('rank-fr:paris:12-jadin') !== undefined, 'Suggest results & inspector populated')
    expect(suggestSessionToken.length).toBeGreaterThan(5)
    expect(screen.texts().some(t => t.includes('confidence: rooftop'))).toBe(true)

    // Select suggestion -> retrieves with exact same session token and moves map
    screen.press(searchInput, 'onSuggestionSelect', { id: 'fr:paris:12-jadin' })
    await screen.waitFor(() => screen.byTestID('playground-selected') !== undefined, 'Feature retrieved and shown')
    expect(retrieveSessionToken).toBe(suggestSessionToken)
    expect(screen.texts()).toContain('12 Rue Jadin, 75017 Paris, France')
    expect(screen.byTestID('playground-map')!.props.region.center.latitude).toBeCloseTo(48.8809, 3)

    // Copy as curl
    screen.press(screen.byTestID('playground-copy-curl')!)
    await screen.waitFor(() => clipboard.length > 0, 'Curl copied to clipboard')
    expect(clipboard[0]).toContain('curl -H "X-MapsHQ-Key:')
    expect(clipboard[0]).toContain('/v1/retrieve/')
  }, 30_000)
})
