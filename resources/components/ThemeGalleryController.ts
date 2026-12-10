import type { BuiltinThemeId, Palette, SnazzyStyleRule, ThemeDefinition } from 'ts-maps'
import { withCsrfHeader } from '@stacksjs/browser/composables/csrf'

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
  canDelete: boolean
  featured: boolean
  createdAt: string | null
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

export interface ThemePreviewHost {
  applyTheme: (theme: ClientGalleryTheme | ThemeDefinition) => void
  flyToCity: (city: PreviewCity) => void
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
    return mod.styles.mapshq({
      ...(options.tiles ? { baseUrl: options.tiles } : {}),
      ...(options.apiKey ? { key: options.apiKey } : {}),
      theme: isBuiltin ? (def.id as BuiltinThemeId) : def,
    })
  }

  void options.load.map().then((mod) => {
    if (destroyed)
      return
    mapsMod = mod
    const city = pendingCity
    const def = toThemeDef(pendingTheme)
    map = new mod.Map(container, {
      center: city.center,
      zoom: city.zoom,
      pitch: city.pitch,
      bearing: city.bearing,
      minZoom: 2,
      maxZoom: 19,
      theme: def.mode,
      zoomControl: false,
      style: buildStyle(mod, pendingTheme),
    } as any)
    mod.control.navigation().addTo(map)
    options.onReady?.()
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
      map.flyTo(city.center, city.zoom, { pitch: city.pitch, bearing: city.bearing, duration: 1600 })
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

export async function fetchThemes(params: {
  mode?: string
  category?: string
  source?: string
  q?: string
  sort?: string
} = {}): Promise<ClientGalleryTheme[]> {
  const qs = new URLSearchParams()
  if (params.mode && params.mode !== 'all')
    qs.set('mode', params.mode)
  if (params.category && params.category !== 'all')
    qs.set('category', params.category)
  if (params.source && params.source !== 'all')
    qs.set('source', params.source)
  if (params.q?.trim())
    qs.set('q', params.q.trim())
  if (params.sort)
    qs.set('sort', params.sort)
  const res = await fetch(`/api/themes${qs.size ? `?${qs.toString()}` : ''}`, { credentials: 'same-origin' })
  if (!res.ok)
    throw new Error(`Could not load themes (${res.status})`)
  const body = await res.json() as { data?: ClientGalleryTheme[] }
  return body.data ?? []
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

export async function submitCommunityTheme(payload: {
  name: string
  description: string
  mode: 'light' | 'dark'
  category: string
  baseTheme: string
  palette?: Partial<Palette>
  snazzyJson?: string
  tags?: string[]
  sourceUrl?: string
}): Promise<{ status: number, data?: ClientGalleryTheme, error?: string }> {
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

export async function deleteCommunityTheme(slug: string): Promise<boolean> {
  const res = await fetch(`/api/themes/${encodeURIComponent(slug)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: withCsrfHeader({ Accept: 'application/json' }),
  })
  return res.ok
}
