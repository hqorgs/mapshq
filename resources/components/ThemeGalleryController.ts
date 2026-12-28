import type { BuiltinThemeId, Palette, SnazzyStyleRule, ThemeDefinition } from 'ts-maps'
import { withCsrfHeader } from '@stacksjs/browser/composables/csrf'
import { localizeStyleLabels, pageLanguage } from '../../app/Tiles/styleLabels'

type MapModule = typeof import('ts-maps')
type TsMap = InstanceType<MapModule['Map']>

export interface ClientGalleryTheme {
  id: string
  slug: string
  name: string
  description: string
  mode: 'light' | 'dark'
  category: string
  source: 'builtin' | 'snazzy' | 'community'
  authorName: string
  inspiration: string | null
  baseTheme: string
  palette: Palette
  tags: string[]
  sourceUrl: string | null
  votesCount: number
  voted: boolean
  canEdit: boolean
  canDelete: boolean
  featured: boolean
  createdAt: string | null
  updatedAt: string | null
  snippet: string
}

export interface PreviewCity {
  id: string
  label: string
  center: [number, number]
  zoom: number
  pitch: number
  bearing: number
}

export const PREVIEW_CITIES: PreviewCity[] = [
  { id: 'london', label: 'London · Thames', center: [51.5038, -0.1215], zoom: 15.6, pitch: 52, bearing: -14 },
  { id: 'manhattan', label: 'Manhattan · Hudson', center: [40.7536, -73.9832], zoom: 15.8, pitch: 58, bearing: -32 },
  { id: 'paris', label: 'Paris · Seine', center: [48.8560, 2.3430], zoom: 15.6, pitch: 54, bearing: 22 },
  { id: 'sf', label: 'San Francisco · Bay', center: [37.7944, -122.4014], zoom: 15.8, pitch: 56, bearing: -24 },
]

export interface StudioDraft {
  mode: 'create' | 'edit'
  editingSlug: string | null
  name: string
  description: string
  baseTheme: string
  colorMode: 'light' | 'dark'
  category: string
  tags: string
  sourceUrl: string
  snazzyJson: string
  palette: {
    water: string
    waterOutline: string
    waterway: string
    land: string
    green: string
    motorway: string
    roadMajor: string
    roadMinor: string
    roadCasing: string
    buildings: string
    label: string
    labelHalo: string
  }
}

const STUDIO_DRAFT_KEY = 'mapshq.themeStudioDraft.v1'

/** Normalize `#rgb`, `#rrggbb`, or bare `rrggbb` into lowercase `#rrggbb`, or return null if invalid. */
export function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    const [r, g, b] = raw.toLowerCase().split('')
    return `#${r}${r}${g}${g}${b}${b}`
  }
  if (/^[0-9a-f]{6}$/i.test(raw))
    return `#${raw.toLowerCase()}`
  return null
}

/** Euclidean RGB distance between two hex colours (used for live water-vs-land contrast feedback). */
export function hexDistance(a: string, b: string): number {
  const ha = normalizeHex(a)
  const hb = normalizeHex(b)
  if (!ha || !hb)
    return 0
  const ar = Number.parseInt(ha.slice(1, 3), 16)
  const ag = Number.parseInt(ha.slice(3, 5), 16)
  const ab = Number.parseInt(ha.slice(5, 7), 16)
  const br = Number.parseInt(hb.slice(1, 3), 16)
  const bg = Number.parseInt(hb.slice(3, 5), 16)
  const bb = Number.parseInt(hb.slice(5, 7), 16)
  return Math.round(Math.hypot(ar - br, ag - bg, ab - bb))
}

export function buildThemeJson(item: ClientGalleryTheme): string {
  return JSON.stringify({
    id: item.slug,
    name: item.name,
    mode: item.mode,
    extends: item.baseTheme,
    palette: item.palette,
  }, null, 2)
}

export function saveStudioDraft(draft: StudioDraft): void {
  try {
    sessionStorage.setItem(STUDIO_DRAFT_KEY, JSON.stringify(draft))
  }
  catch {}
}

export function loadStudioDraft(): StudioDraft | null {
  try {
    const raw = sessionStorage.getItem(STUDIO_DRAFT_KEY)
    if (!raw)
      return null
    return JSON.parse(raw) as StudioDraft
  }
  catch {
    return null
  }
}

export function clearStudioDraft(): void {
  try {
    sessionStorage.removeItem(STUDIO_DRAFT_KEY)
  }
  catch {}
}

export interface ThemePreviewHost {
  applyTheme: (theme: ClientGalleryTheme | ThemeDefinition) => void
  flyToCity: (city: PreviewCity) => void
  setTilt3D: (enabled: boolean) => void
  resetView: () => void
  parseSnazzy: (json: string, base: 'light' | 'dark') => Partial<Palette> | null
  buildCustomTheme: (input: {
    id: string
    name: string
    baseTheme: string
    mode: 'light' | 'dark'
    palette: Partial<Palette>
  }) => ThemeDefinition | null
  destroy: () => void
}

export function mountThemePreview(
  container: HTMLElement,
  options: {
    apiKey: string
    tiles?: string
    language?: string
    initialTheme: ClientGalleryTheme
    load: { map: () => Promise<MapModule> }
    onReady?: () => void
  },
): ThemePreviewHost {
  let mapsMod: MapModule | null = null
  let map: TsMap | null = null
  let destroyed = false
  let pendingTheme: ClientGalleryTheme | ThemeDefinition = options.initialTheme
  let pendingCity: PreviewCity = PREVIEW_CITIES[0]!
  let tilt3D = true

  const toThemeDef = (t: ClientGalleryTheme | ThemeDefinition): ThemeDefinition => {
    if ('palette' in t && 'id' in t && !('slug' in t))
      return t
    const g = t as ClientGalleryTheme
    return {
      id: g.slug,
      name: g.name,
      description: g.description,
      mode: g.mode,
      category: (g.category === 'community' ? (g.mode === 'dark' ? 'dark' : 'minimal') : g.category) as ThemeDefinition['category'],
      palette: g.palette,
    }
  }

  const buildStyle = (mod: MapModule, theme: ClientGalleryTheme | ThemeDefinition) => {
    const def = toThemeDef(theme)
    const isBuiltin = 'source' in theme && theme.source !== 'community'
    return localizeStyleLabels(
      mod.styles.mapshq({
        ...(options.tiles ? { baseUrl: options.tiles } : {}),
        ...(options.apiKey ? { key: options.apiKey } : {}),
        theme: isBuiltin ? (def.id as BuiltinThemeId) : def,
      }),
      options.language ?? pageLanguage(),
    )
  }

  void options.load.map().then((mod) => {
    if (destroyed)
      return
    try {
      sessionStorage.removeItem('mapshq.themesReloaded')
    }
    catch {}
    mapsMod = mod
    const city = pendingCity
    const def = toThemeDef(pendingTheme)
    map = new mod.Map(container, {
      center: city.center,
      zoom: city.zoom,
      pitch: tilt3D ? city.pitch : 0,
      bearing: tilt3D ? city.bearing : 0,
      minZoom: 2,
      maxZoom: 19,
      theme: def.mode,
      zoomControl: false,
      style: buildStyle(mod, pendingTheme),
    } as any)
    mod.control.navigation({ position: 'bottomright' }).addTo(map)
    options.onReady?.()
  }).catch((err: unknown) => {
    if (destroyed)
      return
    const msg = err instanceof Error ? err.message : String(err)
    // Cross-page STX soft navigations from pages without ts-maps in their head
    // lazy-module registry throw #2332; reload once so the page's own head loads it.
    if (msg.includes('is not registered on this page')) {
      try {
        if (!sessionStorage.getItem('mapshq.themesReloaded')) {
          sessionStorage.setItem('mapshq.themesReloaded', '1')
          window.location.replace(window.location.href)
        }
      }
      catch {}
    }
  })

  return {
    applyTheme(theme) {
      pendingTheme = theme
      if (!map || !mapsMod)
        return
      const def = toThemeDef(theme)
      map.setTheme?.(def.mode)
      map.setStyle(buildStyle(mapsMod, theme))
    },
    flyToCity(city) {
      pendingCity = city
      if (!map)
        return
      map.flyTo(city.center, city.zoom, {
        pitch: tilt3D ? city.pitch : 0,
        bearing: tilt3D ? city.bearing : 0,
        duration: 1400,
      })
    },
    setTilt3D(enabled) {
      tilt3D = enabled
      if (!map)
        return
      const center = map.getCenter()
      const zoom = map.getZoom()
      map.flyTo([center.lat, center.lng], zoom, {
        pitch: enabled ? pendingCity.pitch : 0,
        bearing: enabled ? pendingCity.bearing : 0,
        duration: 600,
      })
    },
    resetView() {
      if (!map)
        return
      map.flyTo(pendingCity.center, pendingCity.zoom, {
        pitch: tilt3D ? pendingCity.pitch : 0,
        bearing: tilt3D ? pendingCity.bearing : 0,
        duration: 800,
      })
    },
    parseSnazzy(json, base) {
      if (!mapsMod)
        return null
      try {
        const parsed = JSON.parse(json)
        if (!Array.isArray(parsed))
          return null
        return mapsMod.snazzyToPalette(parsed as SnazzyStyleRule[], base)
      }
      catch {
        return null
      }
    },
    buildCustomTheme(input) {
      if (!mapsMod)
        return null
      return mapsMod.defineTheme({
        id: input.id || 'preview',
        name: input.name || 'Preview',
        extends: (input.baseTheme || input.mode) as BuiltinThemeId,
        mode: input.mode,
        palette: input.palette,
      })
    },
    destroy() {
      destroyed = true
      map?.remove()
      map = null
    },
  }
}

export interface GalleryViewer {
  id: number
  name: string
}

export async function fetchGalleryState(params: {
  mode?: string
  category?: string
  source?: string
  mine?: boolean
  q?: string
  sort?: string
} = {}): Promise<{ themes: ClientGalleryTheme[], viewer: GalleryViewer | null }> {
  const qs = new URLSearchParams()
  if (params.mode && params.mode !== 'all')
    qs.set('mode', params.mode)
  if (params.category && params.category !== 'all')
    qs.set('category', params.category)
  if (params.source && params.source !== 'all')
    qs.set('source', params.source)
  if (params.mine)
    qs.set('mine', '1')
  if (params.q?.trim())
    qs.set('q', params.q.trim())
  if (params.sort)
    qs.set('sort', params.sort)
  const res = await fetch(`/api/themes${qs.size ? `?${qs.toString()}` : ''}`, { credentials: 'same-origin' })
  if (!res.ok)
    throw new Error(`Could not load themes (${res.status})`)
  const body = await res.json() as { data?: ClientGalleryTheme[], viewer?: GalleryViewer | null }
  return {
    themes: body.data ?? [],
    viewer: body.viewer ?? null,
  }
}

export async function fetchThemes(params: {
  mode?: string
  category?: string
  source?: string
  mine?: boolean
  q?: string
  sort?: string
} = {}): Promise<ClientGalleryTheme[]> {
  const result = await fetchGalleryState(params)
  return result.themes
}

export async function toggleThemeVote(slug: string): Promise<{ status: number, data?: { slug: string, voted: boolean, votesCount: number } }> {
  const res = await fetch(`/api/themes/${encodeURIComponent(slug)}/vote`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: withCsrfHeader({ Accept: 'application/json' }),
  })
  const body = await res.json().catch(() => ({})) as { data?: { slug: string, voted: boolean, votesCount: number } }
  return { status: res.status, data: body.data }
}

export interface SaveThemePayload {
  name: string
  description: string
  mode: 'light' | 'dark'
  category: string
  baseTheme: string
  palette?: Partial<Palette>
  snazzyJson?: string
  tags?: string[]
  sourceUrl?: string
}

export async function submitCommunityTheme(payload: SaveThemePayload): Promise<{ status: number, data?: ClientGalleryTheme, error?: string }> {
  const res = await fetch('/api/themes', {
    method: 'POST',
    credentials: 'same-origin',
    headers: withCsrfHeader({ 'Content-Type': 'application/json', Accept: 'application/json' }),
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => ({})) as { data?: ClientGalleryTheme, detail?: string, message?: string }
  return {
    status: res.status,
    data: body.data,
    error: body.detail || body.message,
  }
}

export async function updateCommunityTheme(slug: string, payload: SaveThemePayload): Promise<{ status: number, data?: ClientGalleryTheme, error?: string }> {
  const res = await fetch(`/api/themes/${encodeURIComponent(slug)}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: withCsrfHeader({ 'Content-Type': 'application/json', Accept: 'application/json' }),
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => ({})) as { data?: ClientGalleryTheme, detail?: string, message?: string }
  return {
    status: res.status,
    data: body.data,
    error: body.detail || body.message,
  }
}

export async function deleteCommunityTheme(slug: string): Promise<boolean> {
  const res = await fetch(`/api/themes/${encodeURIComponent(slug)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: withCsrfHeader({ Accept: 'application/json' }),
  })
  return res.ok
}
