/**
 * The homepage's showcase map in the browser, for resources/components/ShowcaseMap.stx.
 *
 * One ts-maps map on the MapsHQ tiles with the demo key, on the globe
 * projection the whole time: a sphere when zoomed out, the flat map by zoom
 * 6, so moving from one scene to the next goes out to space and back. The
 * tour moves on by itself until the visitor takes the map or picks a scene;
 * the basemap follows the page's colour mode.
 *
 * ts-maps itself arrives through `load.map`, an `import()` written in the
 * component's own client script, so it is a file of its own fetched after
 * the page (stacksjs/stx#2332) and outside the page's JavaScript budget.
 * This module imports ts-maps for its types only.
 */

import type { ShowcaseScene } from '../data/products'

type MapModule = typeof import('ts-maps')
type TsMap = InstanceType<MapModule['Map']>

export interface ShowcaseMapElements {
  map: HTMLElement
  card: HTMLElement
  tabs: HTMLElement
  progress: HTMLElement
  play: HTMLButtonElement
}

export interface ShowcaseMapOptions {
  /** The publishable demo key, `tiles` scope. */
  apiKey: string
  /** The tile host, when not ts-maps' default (tiles.mapshq.org). */
  tiles?: string
  scenes: ShowcaseScene[]
  words: { play: string, pause: string }
  isDark?: () => boolean
  onThemeChange?: (listener: () => void) => () => void
  load: { map: () => Promise<MapModule> }
}

export interface ShowcaseMap {
  go: (index: number) => void
  destroy: () => void
}

const STEP_MS = 11_000
const SPIN_DEG_PER_SEC = 4

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function mountShowcaseMap(el: ShowcaseMapElements, options: ShowcaseMapOptions): ShowcaseMap {
  const { scenes } = options
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  let map: TsMap | null = null
  let index = 0
  let touring = !reduceMotion
  let spinning = !reduceMotion
  let stepTimer: ReturnType<typeof setTimeout> | undefined
  let stepStarted = 0
  let frame = 0
  let lastFrame = 0
  let destroyed = false
  const cleanups: Array<() => void> = []

  // The tabs, one per scene.
  el.tabs.innerHTML = ''
  for (const [i, scene] of scenes.entries()) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = scene.label
    button.dataset.index = String(i)
    button.addEventListener('click', () => {
      setTouring(false)
      go(i)
    })
    el.tabs.appendChild(button)
  }

  function renderCard(): void {
    const scene = scenes[index]!
    el.card.classList.remove('is-shown')
    void el.card.offsetWidth
    el.card.innerHTML = `<p class="showcase-eyebrow">${escapeHtml(scene.label)}</p>`
      + `<p class="showcase-title">${escapeHtml(scene.title)}</p>`
      + `<p class="showcase-body">${escapeHtml(scene.body)}</p>`
      + `<pre class="showcase-code"><code>${escapeHtml(scene.code)}</code></pre>`
    el.card.classList.add('is-shown')
    for (const button of el.tabs.querySelectorAll<HTMLButtonElement>('button')) {
      const active = Number(button.dataset.index) === index
      button.classList.toggle('is-active', active)
      button.setAttribute('aria-pressed', String(active))
    }
  }

  function scheduleNext(): void {
    clearTimeout(stepTimer)
    el.progress.style.transition = 'none'
    el.progress.style.width = '0%'
    if (!touring || destroyed)
      return
    stepStarted = performance.now()
    void el.progress.offsetWidth
    el.progress.style.transition = `width ${STEP_MS}ms linear`
    el.progress.style.width = '100%'
    stepTimer = setTimeout(() => go((index + 1) % scenes.length), STEP_MS)
  }

  function go(i: number): void {
    index = i
    const scene = scenes[i]!
    renderCard()
    if (map) {
      const bothNear = map.getZoom() > 8 && scene.zoom > 8
      map.flyTo([scene.center[0], scene.center[1]], scene.zoom, {
        pitch: scene.pitch,
        bearing: scene.bearing,
        duration: reduceMotion ? 1 : bothNear ? 7000 : 5200,
        essential: !reduceMotion,
      })
      if (scene.spin && touring)
        spinning = true
    }
    scheduleNext()
  }

  function setTouring(on: boolean): void {
    touring = on
    el.play.classList.toggle('is-playing', on)
    el.play.setAttribute('aria-label', on ? options.words.pause : options.words.play)
    el.play.title = on ? options.words.pause : options.words.play
    if (on)
      go((index + 1) % scenes.length)
    else
      scheduleNext()
  }

  el.play.addEventListener('click', () => setTouring(!touring))
  el.play.classList.toggle('is-playing', touring)
  el.play.setAttribute('aria-label', touring ? options.words.pause : options.words.play)
  renderCard()

  // The visitor taking the map stops the tour: they are exploring now.
  const stop = (event: Event): void => {
    if ((event.target as HTMLElement | null)?.closest('.tsmap-control'))
      return
    if (touring)
      setTouring(false)
    spinning = false
  }
  // Not on wheel: with cooperative gestures a page scroll passes over the map.
  for (const type of ['pointerdown', 'keydown'] as const) {
    el.map.addEventListener(type, stop, { passive: true })
    cleanups.push(() => el.map.removeEventListener(type, stop))
  }

  // A slow turn of the globe while it is the scene and nobody is moving it.
  function spin(now: number): void {
    const dt = lastFrame ? Math.min(now - lastFrame, 64) / 1000 : 0
    lastFrame = now
    if (map && spinning && scenes[index]!.spin && map.getZoom() < 3 && now - stepStarted > 400) {
      const c = map.getCenter()
      map.setView([c.lat, c.lng + SPIN_DEG_PER_SEC * dt], map.getZoom(), { animate: false })
    }
    frame = requestAnimationFrame(spin)
  }

  void options.load.map().then((maps) => {
    if (destroyed)
      return
    const scene = scenes[index]!
    const dark = (): boolean => options.isDark?.() ?? false
    const basemap = () => maps.styles.mapshq({
      key: options.apiKey,
      theme: dark() ? 'dark' : 'light',
      ...(options.tiles ? { baseUrl: options.tiles } : {}),
    })
    // The halo round the globe and the space behind it. Zoomed in, the light
    // style has no fog: over pale buildings it reads as a white-out.
    let atmosphereKey = ''
    const atmosphere = (): void => {
      if (!map)
        return
      const far = map.getZoom() < 6
      const key = `${dark() ? 'dark' : 'light'}:${far ? 'far' : 'near'}`
      if (key === atmosphereKey)
        return
      atmosphereKey = key
      const setSky = map.setSky.bind(map) as (sky: unknown) => unknown
      const setFog = map.setFog.bind(map) as (fog: unknown) => unknown
      if (dark()) {
        setSky({ 'sky-color': '#0b1026', 'horizon-color': '#4a5d9a' })
        setFog(far
          ? { 'color': '#2a3a6e', 'space-color': '#070b1c', 'horizon-blend': 0.14 }
          : { 'color': '#1a2340', 'space-color': '#070b1c', 'horizon-blend': 0.03 })
      }
      else if (far) {
        setSky({ 'sky-color': '#9cc8f5', 'horizon-color': '#e8f1fb' })
        setFog({ 'color': '#ffffff', 'space-color': '#dbe7f3', 'horizon-blend': 0.16 })
      }
      else {
        setSky(null)
        setFog(null)
      }
    }
    map = new maps.Map(el.map, {
      center: [scene.center[0], scene.center[1]],
      zoom: scene.zoom,
      pitch: scene.pitch,
      bearing: scene.bearing,
      minZoom: 1,
      maxZoom: 19,
      theme: dark() ? 'dark' : 'light',
      zoomControl: false,
      cooperativeGestures: true,
      projection: 'globe',
      style: basemap(),
    } as ConstructorParameters<MapModule['Map']>[1])
    maps.control.navigation().addTo(map)
    atmosphere()
    map.on('zoomend', atmosphere)
    map.on('moveend', atmosphere)
    const stopTheme = options.onThemeChange?.(() => {
      map?.setTheme(dark() ? 'dark' : 'light')
      map?.setStyle(basemap())
      atmosphereKey = ''
      atmosphere()
    })
    if (stopTheme)
      cleanups.push(stopTheme)
    scheduleNext()
    frame = requestAnimationFrame(spin)
  })

  return {
    go,
    destroy() {
      destroyed = true
      clearTimeout(stepTimer)
      cancelAnimationFrame(frame)
      for (const cleanup of cleanups)
        cleanup()
      map?.remove()
      map = null
    },
  }
}
