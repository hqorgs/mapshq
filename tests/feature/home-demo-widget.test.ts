import type { LiveDemoElements, LiveDemoOptions } from '../../resources/components/LiveDemoController'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { GlobalRegistrator } from 'very-happy-dom'
import { mountLiveDemo } from '../../resources/components/LiveDemoController'
import { bootContractApp, routerFetch } from '../fixtures/contract'

/**
 * The home page's live demo (#115) in a DOM: its code loads on first touch,
 * it suggests from the local `/v1` router and shows the chosen address with
 * the measured round trip, it says so plainly when the visitor types faster
 * than the demo key allows, and its country filter and "near me" reach the
 * request. The map is a stand-in that records what it was asked to draw.
 *
 * The DOM's globals are registered for this file only, keeping the runtime's
 * own fetch, Request, Response, Headers and URL, which the router answers with.
 */

const KEEP = ['fetch', 'Request', 'Response', 'Headers', 'URL', 'URLSearchParams', 'AbortController', 'AbortSignal'] as const
const kept = Object.fromEntries(KEEP.map(name => [name, (globalThis as Record<string, unknown>)[name]]))
let app: Awaited<ReturnType<typeof bootContractApp>>

const words = {
  round_trip: 'Last request: {ms} ms, network and server together.',
  no_results: 'No matching addresses.',
  error: 'The demo cannot reach the API just now.',
  rate_limited: 'That was faster than the demo allows.',
  confidence_rooftop: 'rooftop (de)',
  locating: 'Finding your location…',
  located: 'Suggestions now favour addresses near you.',
  locate_failed: 'Your location is not available.',
}

beforeAll(async () => {
  app = await bootContractApp('home-demo-widget', 'home demo widget')
  GlobalRegistrator.register()
  Object.assign(globalThis, kept)
}, 60_000)

afterAll(async () => {
  await GlobalRegistrator.unregister()
  Object.assign(globalThis, kept)
  await app.restore()
})

async function until<T>(read: () => T | undefined | null | false, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = read()
    if (value)
      return value
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('timed out')
}

interface Drawn { created: Array<{ center: [number, number] }>, flights: Array<[number, number]>, pins: Array<[number, number]> }

/** The page's elements, a map that records what it draws, and a demo mounted on them. */
function setUp(overrides: Partial<LiveDemoOptions> = {}) {
  document.body.innerHTML = `
    <div style="position: relative"><input id="field"></div>
    <select id="country"><option value="">All</option><option value="US">US</option><option value="DE">DE</option></select>
    <button id="locate" aria-pressed="false"></button>
    <p id="status"></p><div id="map"></div>
    <p id="text"></p><span id="confidence"></span><span id="lat"></span><span id="lng"></span>`
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const elements: LiveDemoElements = {
    field: byId('field'),
    country: byId('country'),
    locate: byId('locate'),
    status: byId('status'),
    map: byId('map'),
    resultText: byId('text'),
    resultConfidence: byId('confidence'),
    resultLat: byId('lat'),
    resultLng: byId('lng'),
  }
  const loaded: string[] = []
  const requests: URL[] = []
  const drawn: Drawn = { created: [], flights: [], pins: [] }
  class FakeMap {
    constructor(_container: HTMLElement, options: { center: [number, number] }) {
      drawn.created.push({ center: options.center })
    }

    flyTo(point: [number, number]) {
      drawn.flights.push(point)
      return this
    }

    setStyle() {
      return this
    }

    remove() {}
  }
  const demo = mountLiveDemo(elements, {
    apiKey: app.apiKey,
    apiUrl: 'http://localhost',
    words,
    debounce: 10,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(new URL(input instanceof Request ? input.url : String(input)))
      return routerFetch(input as never, init)
    }) as typeof fetch,
    load: {
      autocomplete: async () => {
        loaded.push('autocomplete')
        return import('ts-maps/autocomplete')
      },
      services: async () => {
        loaded.push('services')
        return import('ts-maps/services')
      },
      map: async () => {
        loaded.push('map')
        return {
          Map: FakeMap,
          marker: (point: [number, number]) => ({
            addTo() {
              drawn.pins.push(point)
              return this
            },
            remove() {},
          }),
          styles: { mapshq: () => ({}) },
        } as never
      },
    },
    ...overrides,
  })
  return { demo, elements, loaded, requests, drawn }
}

async function type(field: HTMLInputElement, text: string): Promise<void> {
  field.value = text
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

async function pick(demo: ReturnType<typeof setUp>['demo'], match: string): Promise<void> {
  const row = await until(() => [...demo.autocomplete!.list.querySelectorAll<HTMLElement>('[role="option"]')].find(r => r.textContent?.includes(match)))
  row.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
  row.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

let current: ReturnType<typeof setUp> | null = null
afterEach(() => {
  current?.demo.destroy()
  current = null
})

describe('home page demo in the browser (#115)', () => {
  it('loads nothing until the field is touched, then suggests, shows the choice and flies the map to it', async () => {
    current = setUp()
    const { demo, elements, loaded, drawn } = current
    expect(loaded).toEqual([])
    expect(demo.autocomplete).toBeNull()

    elements.field.dispatchEvent(new Event('focus'))
    await demo.start()
    expect(loaded.sort()).toEqual(['autocomplete', 'services'])

    await type(elements.field, '1600 pennsylvania')
    await pick(demo, 'Pennsylvania Avenue NW')
    await until(() => elements.resultText!.textContent?.includes('1600 Pennsylvania Avenue NW'))
    expect(elements.resultConfidence!.textContent).toBe('rooftop (de)')
    expect(elements.resultLat!.textContent).toBe('38.89768')
    expect(elements.resultLng!.textContent).toBe('-77.03653')
    expect(elements.status.textContent).toMatch(/^Last request: \d+ ms, network and server together\.$/)

    // The map's code arrives with the first choice, and the map opens there.
    await until(() => drawn.pins.length === 1)
    expect(loaded).toContain('map')
    expect(drawn.created).toEqual([{ center: [38.897676, -77.03653] }])
    expect(elements.map!.dataset.loaded).toBe('true')

    // A second choice flies the same map instead of opening another.
    await type(elements.field, '100 pennsylvania')
    await pick(demo, 'Pittsburgh')
    await until(() => drawn.flights.length === 1)
    expect(drawn.created).toHaveLength(1)
    expect(drawn.pins).toHaveLength(2)
  })

  it('searches what was typed while its code loaded', async () => {
    current = setUp()
    const { demo, elements } = current
    elements.field.value = '1600 pennsylvania'
    elements.field.dispatchEvent(new Event('keydown'))
    await demo.start()
    await until(() => demo.autocomplete!.list.querySelector('[role="option"]'))
  })

  it('tells a visitor who types faster than the demo allows to pause', async () => {
    current = setUp({
      fetch: (async () => new Response(JSON.stringify({ type: 'about:blank', title: 'Too many requests', status: 429, code: 'rate_limited', detail: '5 requests per second per key' }), {
        status: 429,
        headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '1' },
      })) as typeof fetch,
    })
    const { demo, elements } = current
    await demo.start()
    await type(elements.field, '1600 pennsylvania')
    await until(() => elements.status.textContent === words.rate_limited)
    expect(demo.autocomplete!.status.textContent).toBe(words.rate_limited)
  })

  it('says the demo cannot answer on any other failure', async () => {
    current = setUp({ fetch: (async () => new Response('', { status: 503 })) as typeof fetch })
    const { demo, elements } = current
    await demo.start()
    await type(elements.field, '1600 pennsylvania')
    await until(() => elements.status.textContent === words.error)
  })

  it('narrows to the chosen country', async () => {
    current = setUp()
    const { demo, elements, requests } = current
    elements.country!.value = 'DE'
    elements.country!.dispatchEvent(new Event('change'))
    await until(() => demo.autocomplete)
    await type(elements.field, '1600 pennsylvania')
    await until(() => requests.some(url => url.pathname === '/v1/suggest'))
    expect(requests.filter(url => url.pathname === '/v1/suggest').every(url => url.searchParams.get('countries') === 'de' || url.searchParams.get('countries') === 'DE')).toBe(true)
  })

  it('biases to the visitor\'s location when they share it, and only then', async () => {
    current = setUp({
      geolocation: {
        getCurrentPosition: success => success({ coords: { latitude: 40.44, longitude: -79.99 } } as GeolocationPosition),
      },
    })
    const { demo, elements, requests } = current
    elements.locate!.click()
    await until(() => elements.status.textContent === words.located)
    expect(elements.locate!.getAttribute('aria-pressed')).toBe('true')
    await type(elements.field, 'pennsylvania')
    await until(() => requests.some(url => url.pathname === '/v1/suggest'))
    const sent = requests.find(url => url.pathname === '/v1/suggest')!
    expect(sent.searchParams.get('proximity') ?? `${sent.searchParams.get('lng')},${sent.searchParams.get('lat')}`).toContain('40.44')
    expect(demo.autocomplete).not.toBeNull()
  })

  it('says so when the location is not available, and hides the button where there is none', async () => {
    current = setUp({ geolocation: { getCurrentPosition: (_success, failure) => failure?.({ code: 1 } as GeolocationPositionError) } })
    current.elements.locate!.click()
    await until(() => current!.elements.status.textContent === words.locate_failed)
    expect(current.elements.locate!.getAttribute('aria-pressed')).toBe('false')
    current.demo.destroy()

    current = setUp({ geolocation: null })
    expect(current.elements.locate!.hidden).toBe(true)
  })
})
