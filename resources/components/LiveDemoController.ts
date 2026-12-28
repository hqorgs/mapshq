/**
 * The home page's live demo (#115) in the browser, for resources/components/LiveDemo.stx.
 *
 * Nothing heavy loads with the page:
 * - The address field's code (`ts-maps/autocomplete` and the MapsHQ client) is
 *   loaded when the field is first touched.
 * - The map's code (`ts-maps`) is loaded when the first address is chosen.
 *
 * The component hands over how each part loads (`load`), with an `import()`
 * written in its own client script: stx serves an `import()` there as a file
 * of its own (stacksjs/stx#2332), but bundles one inside a module the script
 * imports with the page (stacksjs/stx#2334). This module imports ts-maps for
 * its types only.
 *
 * The status line reports the round trip of the last request as the browser
 * measured it, network and server together. It also says, in plain words,
 * when a visitor types faster than the demo key allows. A location the
 * visitor shares only biases the suggestions; it is not sent anywhere else
 * or kept.
 */

import type { AddressAutocomplete } from 'ts-maps/autocomplete'
import { localizeStyleLabels, pageLanguage } from '../../app/Tiles/styleLabels'

type AutocompleteModule = typeof import('ts-maps/autocomplete')
type ServicesModule = typeof import('ts-maps/services')
type MapModule = typeof import('ts-maps')

export interface DemoResult {
  text: string
  center: { lat: number, lng: number }
  properties?: Record<string, unknown>
}

export interface LiveDemoElements {
  field: HTMLInputElement
  country?: HTMLSelectElement | null
  locate?: HTMLButtonElement | null
  status: HTMLElement
  map?: HTMLElement | null
  resultText?: HTMLElement | null
  resultConfidence?: HTMLElement | null
  resultLat?: HTMLElement | null
  resultLng?: HTMLElement | null
}

export interface LiveDemoOptions {
  /** The publishable demo key. */
  apiKey: string
  /** The API, when not the client's default (production). */
  apiUrl?: string
  /** The tile host the map's basemap reads. */
  tiles?: string
  /** The page's words, `home.demo.*`. */
  words: Record<string, string>
  /** The suggestions' language. */
  language?: string
  /** Whether the page is dark now, and a way to hear when that changes; the basemap follows. */
  isDark?: () => boolean
  onThemeChange?: (listener: () => void) => () => void
  /** The browser's fetch, unless told otherwise (tests answer with the local router). */
  fetch?: typeof fetch
  geolocation?: Pick<Geolocation, 'getCurrentPosition'> | null
  /** How each part's code is loaded: the component's `import()` of it. */
  load: {
    autocomplete: () => Promise<Pick<AutocompleteModule, 'AddressAutocomplete'>>
    services: () => Promise<Pick<ServicesModule, 'MapsHQGeocoder' | 'MapsHQRateLimitError'>>
    map: () => Promise<Pick<MapModule, 'Map' | 'marker' | 'styles'>>
  }
  /** Milliseconds after a keystroke before suggesting; 250, so typing sends at most four a second. */
  debounce?: number
}

export interface LiveDemo {
  /** Loads the address field's code and attaches it; the field's first touch calls it. */
  start: () => Promise<void>
  /** The attached widget, once started. */
  readonly autocomplete: AddressAutocomplete | null
  destroy: () => void
}

const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole))

export function mountLiveDemo(el: LiveDemoElements, options: LiveDemoOptions): LiveDemo {
  const words = options.words
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const load = options.load
  const geolocation = options.geolocation === undefined
    ? (typeof navigator !== 'undefined' && 'geolocation' in navigator ? navigator.geolocation : null)
    : options.geolocation

  let autocomplete: AddressAutocomplete | null = null
  let starting: Promise<void> | null = null
  let map: InstanceType<MapModule['Map']> | null = null
  let pin: ReturnType<MapModule['marker']> | null = null
  let mapLoading: Promise<Pick<MapModule, 'Map' | 'marker' | 'styles'>> | null = null
  let lastMs: number | null = null
  let destroyed = false
  const stops: Array<() => void> = []

  const say = (text: string | undefined): void => {
    el.status.textContent = text ?? ''
  }
  const sayRoundTrip = (): void => {
    if (lastMs !== null)
      say(fill(words.round_trip || '{ms} ms', { ms: lastMs }))
  }

  function show(result: DemoResult): void {
    const confidence = String(result.properties?.confidence ?? '')
    if (el.resultText)
      el.resultText.textContent = result.text
    if (el.resultConfidence)
      el.resultConfidence.textContent = confidence ? (words[`confidence_${confidence}`] || confidence) : '—'
    if (el.resultLat)
      el.resultLat.textContent = result.center.lat.toFixed(5)
    if (el.resultLng)
      el.resultLng.textContent = result.center.lng.toFixed(5)
  }

  async function flyTo(result: DemoResult): Promise<void> {
    const container = el.map
    if (!container)
      return
    try {
      mapLoading ??= load.map()
      const { Map: TsMap, marker, styles } = await mapLoading
      if (destroyed)
        return
      const point: [number, number] = [result.center.lat, result.center.lng]
      if (!map) {
        const theme = () => options.isDark?.() ? 'dark' as const : 'light' as const
        const basemap = () => localizeStyleLabels(
          styles.mapshq({ ...(options.tiles ? { baseUrl: options.tiles } : {}), ...(options.apiKey ? { key: options.apiKey } : {}), theme: theme() }),
          options.language ?? pageLanguage(),
        )
        map = new TsMap(container, { center: point, zoom: 15, theme: theme(), style: basemap() })
        const stopTheme = options.onThemeChange?.(() => {
          map?.setTheme(theme())
          map?.setStyle(basemap())
        })
        if (stopTheme)
          stops.push(stopTheme)
        container.dataset.loaded = 'true'
      }
      else {
        map.flyTo(point, 16)
      }
      pin?.remove()
      pin = marker(point).addTo(map)
    }
    catch {
      // The details above stay; the map tries again on the next choice.
      mapLoading = null
    }
  }

  function start(): Promise<void> {
    starting ??= (async () => {
      const [{ AddressAutocomplete: Autocomplete }, { MapsHQGeocoder, MapsHQRateLimitError }] = await Promise.all([load.autocomplete(), load.services()])
      if (destroyed)
        return
      const provider = new MapsHQGeocoder({
        apiKey: options.apiKey,
        ...(options.apiUrl ? { baseUrl: options.apiUrl } : {}),
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const began = performance.now()
          try {
            return await doFetch(input, init)
          }
          finally {
            lastMs = Math.round(performance.now() - began)
          }
        }) as typeof fetch,
      })
      const widget = new Autocomplete(el.field, {
        provider,
        debounce: options.debounce ?? 250,
        limit: 6,
        ...(options.language ? { language: options.language } : {}),
        ...(el.country?.value ? { countries: [el.country.value] } : {}),
        noResultsText: words.no_results,
        errorText: words.error,
      })
      autocomplete = widget
      stops.push(
        widget.on('results', sayRoundTrip),
        widget.on('select', ({ result }) => {
          show(result as DemoResult)
          sayRoundTrip()
          void flyTo(result as DemoResult)
        }),
        widget.on('error', ({ error }) => {
          // The widget has just written its general error; a visitor typing
          // faster than the demo allows is told so, plainly.
          if (error instanceof MapsHQRateLimitError) {
            widget.status.textContent = words.rate_limited || ''
            say(words.rate_limited)
          }
          else {
            say(words.error)
          }
        }),
      )
      // What was typed while the code loaded is searched now.
      if (el.field.value.trim())
        widget.controller.setQuery(el.field.value)
    })().catch(() => {
      starting = null
      say(words.error)
    })
    return starting
  }

  const onTouch = (): void => {
    void start()
  }
  for (const type of ['focus', 'pointerenter', 'keydown'] as const) {
    el.field.addEventListener(type, onTouch, { once: true })
    stops.push(() => el.field.removeEventListener(type, onTouch))
  }

  const onCountry = async (): Promise<void> => {
    await start()
    autocomplete?.setOptions({ countries: el.country?.value ? [el.country.value] : undefined })
    if (el.field.value.trim())
      autocomplete?.controller.setQuery(el.field.value)
  }
  el.country?.addEventListener('change', onCountry)
  stops.push(() => el.country?.removeEventListener('change', onCountry))

  const button = el.locate
  if (button && !geolocation)
    button.hidden = true
  const onLocate = (): void => {
    if (!button || !geolocation)
      return
    button.disabled = true
    say(words.locating)
    geolocation.getCurrentPosition(
      async ({ coords }) => {
        button.disabled = false
        button.setAttribute('aria-pressed', 'true')
        await start()
        // Kept in this page only, as the suggestions' bias.
        autocomplete?.setOptions({ proximity: { lat: coords.latitude, lng: coords.longitude } })
        say(words.located)
      },
      () => {
        button.disabled = false
        say(words.locate_failed)
      },
      { maximumAge: 600_000, timeout: 10_000 },
    )
  }
  button?.addEventListener('click', onLocate)
  stops.push(() => button?.removeEventListener('click', onLocate))

  return {
    start,
    get autocomplete() {
      return autocomplete
    },
    destroy() {
      destroyed = true
      for (const stop of stops.splice(0))
        stop()
      autocomplete?.destroy()
      autocomplete = null
      map?.remove()
      map = null
    },
  }
}
