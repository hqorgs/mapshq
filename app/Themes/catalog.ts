import type { BuiltinThemeId, Palette, SnazzyStyleRule, ThemeCategory, ThemeDefinition } from 'ts-maps'
import { defineTheme, getTheme, listThemes, snazzyToPalette } from 'ts-maps'
import MapTheme from '../Models/MapTheme'
import MapThemeVote from '../Models/MapThemeVote'

export type GalleryCategory = ThemeCategory | 'community'
export type GallerySource = 'builtin' | 'snazzy' | 'community'
export const ALLOWED_THEME_CATEGORIES = new Set<GalleryCategory>(['default', 'minimal', 'dark', 'vibrant', 'retro', 'nature', 'snazzy', 'community'])

export interface GalleryTheme {
  id: string
  slug: string
  name: string
  description: string
  mode: 'light' | 'dark'
  category: GalleryCategory
  source: GallerySource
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

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const PALETTE_KEYS: Array<keyof Palette> = [
  'background',
  'land',
  'green',
  'wood',
  'ice',
  'rock',
  'sand',
  'water',
  'waterOutline',
  'waterway',
  'roadMajor',
  'motorway',
  'roadMinor',
  'roadCasing',
  'path',
  'rail',
  'buildings',
  'buildingOutline',
  'boundary',
  'label',
  'labelHalo',
  'labelMuted',
  'labelMinor',
  'waterLabel',
]

export function slugifyTheme(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64)
  return s.length >= 2 ? s : `theme-${Date.now()}`
}

/** Validate and pick only clean `#rgb`/`#rrggbb` hex tokens for a palette override. */
export function sanitizePaletteInput(raw: unknown): { palette: Partial<Palette>, errors: string[] } {
  const palette: Partial<Palette> = {}
  const errors: string[] = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return { palette, errors }
  const obj = raw as Record<string, unknown>
  for (const key of PALETTE_KEYS) {
    const value = obj[key]
    if (value === undefined || value === null || value === '')
      continue
    if (typeof value !== 'string' || !HEX_COLOR_RE.test(value.trim())) {
      errors.push(`palette.${key} must be a valid hex colour (#rgb or #rrggbb)`)
      continue
    }
    palette[key] = value.trim().toLowerCase()
  }
  return { palette, errors }
}

/** Parse and normalize optional Snazzy Maps JSON rules into palette overrides. */
export function parseSnazzyRules(raw: unknown, base: 'light' | 'dark'): { palette: Partial<Palette>, error?: string } {
  let rules: unknown = raw
  if (typeof raw === 'string') {
    try {
      rules = JSON.parse(raw)
    }
    catch {
      return { palette: {}, error: 'Snazzy Maps JSON could not be parsed' }
    }
  }
  if (!Array.isArray(rules) || rules.length === 0)
    return { palette: {}, error: 'Snazzy Maps style must be a non-empty JSON array of rules' }
  if (rules.length > 400)
    return { palette: {}, error: 'Snazzy Maps style exceeds maximum of 400 rules' }
  return { palette: snazzyToPalette(rules as SnazzyStyleRule[], base) }
}

/** Normalize and deduplicate community theme tags. */
export function normalizeThemeTags(raw: unknown, mode: 'light' | 'dark'): string[] {
  const rawTags = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',')
      : []
  const tags = [...new Set(
    rawTags
      .map(t => String(t).trim().toLowerCase().replace(/[^a-z0-9-]/g, ''))
      .filter(t => t.length >= 2 && t.length <= 24),
  )].slice(0, 5)
  if (!tags.includes(mode))
    tags.unshift(mode)
  return tags
}

/** Build a copy-ready ts-maps usage snippet for any gallery theme. */
export function themeSnippet(item: {
  slug: string
  name: string
  source: GallerySource
  baseTheme: string
  palette: Palette
}): string {
  if (item.source !== 'community') {
    return `import { Map, styles } from 'ts-maps'\n\nnew Map('map', {\n  style: styles.mapshq({ key: 'YOUR_KEY', theme: '${item.slug}' }),\n})`
  }
  const base = getTheme(item.baseTheme)?.palette
  const picks: Partial<Palette> = {}
  for (const key of PALETTE_KEYS) {
    const val = item.palette[key]
    if (!val)
      continue
    if (!base || base[key]?.toLowerCase() !== val.toLowerCase())
      picks[key] = val
  }
  if (Object.keys(picks).length === 0) {
    picks.background = item.palette.background
    picks.land = item.palette.land
    picks.water = item.palette.water
    picks.waterOutline = item.palette.waterOutline
    picks.green = item.palette.green
    picks.roadMajor = item.palette.roadMajor
    picks.roadMinor = item.palette.roadMinor
    picks.buildings = item.palette.buildings
    picks.label = item.palette.label
  }
  return `import { Map, defineTheme, styles } from 'ts-maps'\n\nconst theme = defineTheme({\n  id: '${item.slug}',\n  name: '${item.name.replace(/'/g, '\\\'')}',\n  extends: '${item.baseTheme}',\n  palette: ${JSON.stringify(picks, null, 2).replace(/\n/g, '\n  ')},\n})\n\nnew Map('map', {\n  style: styles.mapshq({ key: 'YOUR_KEY', theme }),\n})`
}

function parseTags(raw: unknown): string[] {
  if (Array.isArray(raw))
    return raw.filter((v): v is string => typeof v === 'string').slice(0, 6)
  if (typeof raw !== 'string')
    return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string').slice(0, 6) : []
  }
  catch {
    return []
  }
}

function parsePaletteJson(raw: unknown, baseTheme: string): Palette {
  const baseDef = getTheme(baseTheme) ?? getTheme('light')!
  if (typeof raw !== 'string')
    return baseDef.palette
  try {
    const parsed = JSON.parse(raw) as Partial<Palette>
    return defineTheme({ id: 'parsed', name: 'Parsed', extends: baseDef.id as BuiltinThemeId, palette: parsed }).palette
  }
  catch {
    return baseDef.palette
  }
}

function builtinToGallery(def: ThemeDefinition, votesCount: number, voted: boolean): GalleryTheme {
  const source: GallerySource = def.category === 'snazzy' ? 'snazzy' : 'builtin'
  const base: GalleryTheme = {
    id: def.id,
    slug: def.id,
    name: def.name,
    description: def.description,
    mode: def.mode,
    category: def.category,
    source,
    authorName: def.inspiration ?? 'ts-maps',
    inspiration: def.inspiration ?? null,
    baseTheme: def.mode,
    palette: def.palette,
    tags: [...(def.tags ?? [])],
    sourceUrl: source === 'snazzy' ? 'https://snazzymaps.com/' : null,
    votesCount,
    voted,
    canEdit: false,
    canDelete: false,
    featured: def.id === 'dark' || def.id === 'light' || def.id === 'midnight-commander' || def.id === 'subtle-grayscale' || def.id === 'nord',
    createdAt: null,
    updatedAt: null,
    snippet: '',
  }
  base.snippet = themeSnippet(base)
  return base
}

function rowToGallery(row: any, votesCount: number, voted: boolean, currentUserId: number | null): GalleryTheme {
  const baseTheme = String(row.baseTheme ?? row.base_theme ?? (row.mode === 'dark' ? 'dark' : 'light'))
  const palette = parsePaletteJson(row.palette, baseTheme)
  const slug = String(row.slug)
  const name = String(row.name)
  const rowUserId = Number(row.userId ?? row.user_id ?? 0)
  const rawSourceUrl = String(row.sourceUrl ?? row.source_url ?? '').trim()
  const item: GalleryTheme = {
    id: String(row.uuid ?? row.id),
    slug,
    name,
    description: String(row.description ?? ''),
    mode: row.mode === 'dark' ? 'dark' : 'light',
    category: (row.category || 'community') as GalleryCategory,
    source: 'community',
    authorName: String(row.authorName ?? row.author_name ?? 'Community'),
    inspiration: rawSourceUrl ? 'Community submission' : null,
    baseTheme,
    palette,
    tags: parseTags(row.tags),
    sourceUrl: rawSourceUrl || null,
    votesCount,
    voted,
    canEdit: currentUserId !== null && rowUserId === currentUserId,
    canDelete: currentUserId !== null && rowUserId === currentUserId,
    featured: Boolean(row.featured),
    createdAt: row.created_at ? String(row.created_at) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
    snippet: '',
  }
  item.snippet = themeSnippet(item)
  return item
}

export interface ListGalleryOptions {
  currentUserId?: number | null
  mode?: 'light' | 'dark'
  category?: string
  source?: string
  mine?: boolean
  query?: string
  sort?: 'votes' | 'newest' | 'name'
}

/** Load built-in + Snazzy + published community themes merged with live vote tallies. */
export async function listGalleryThemes(options: ListGalleryOptions = {}): Promise<GalleryTheme[]> {
  const currentUserId = options.currentUserId ?? null
  const [communityRows, voteRows] = await Promise.all([
    MapTheme.where('status', 'published').get(),
    MapThemeVote.all(),
  ])

  const voteCounts = new Map<string, number>()
  const userVoted = new Set<string>()
  for (const vote of voteRows as any[]) {
    const slug = String(vote.themeSlug ?? vote.theme_slug ?? '')
    if (!slug)
      continue
    voteCounts.set(slug, (voteCounts.get(slug) ?? 0) + 1)
    if (currentUserId !== null && Number(vote.userId ?? vote.user_id) === currentUserId)
      userVoted.add(slug)
  }

  const items: GalleryTheme[] = [
    ...listThemes().map(def => builtinToGallery(def, voteCounts.get(def.id) ?? 0, userVoted.has(def.id))),
    ...(communityRows as any[]).map((row) => {
      const slug = String(row.slug)
      return rowToGallery(row, voteCounts.get(slug) ?? Number(row.votesCount ?? row.votes_count ?? 0), userVoted.has(slug), currentUserId)
    }),
  ]

  let filtered = items
  if (options.mine)
    filtered = filtered.filter(t => t.canEdit)
  if (options.mode === 'light' || options.mode === 'dark')
    filtered = filtered.filter(t => t.mode === options.mode)
  if (options.source && options.source !== 'all')
    filtered = filtered.filter(t => t.source === options.source)
  if (options.category && options.category !== 'all')
    filtered = filtered.filter(t => t.category === options.category || (options.category === 'community' && t.source === 'community'))
  if (options.query) {
    const q = options.query.trim().toLowerCase()
    if (q) {
      filtered = filtered.filter(t =>
        t.slug.includes(q)
        || t.name.toLowerCase().includes(q)
        || t.description.toLowerCase().includes(q)
        || t.authorName.toLowerCase().includes(q)
        || t.tags.some(tag => tag.toLowerCase().includes(q)),
      )
    }
  }

  const sort = options.sort ?? 'votes'
  filtered.sort((a, b) => {
    if (sort === 'name')
      return a.name.localeCompare(b.name)
    if (sort === 'newest') {
      const aTime = a.createdAt ? Date.parse(a.createdAt) : 0
      const bTime = b.createdAt ? Date.parse(b.createdAt) : 0
      if (aTime !== bTime)
        return bTime - aTime
      return b.votesCount - a.votesCount || a.name.localeCompare(b.name)
    }
    return b.votesCount - a.votesCount || Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name)
  })

  return filtered
}

/** Find a single gallery theme (built-in, Snazzy, or community) by slug. */
export async function findGalleryTheme(slug: string, currentUserId: number | null = null): Promise<GalleryTheme | null> {
  const key = slug.trim().toLowerCase()
  const builtin = getTheme(key)
  const votes = await MapThemeVote.where('theme_slug', key).get() as any[]
  const count = votes.length
  const voted = currentUserId !== null && votes.some(v => Number(v.userId ?? v.user_id) === currentUserId)
  if (builtin)
    return builtinToGallery(builtin, count, voted)
  const row = await MapTheme.where('slug', key).where('status', 'published').first()
  if (!row)
    return null
  return rowToGallery(row, count, voted, currentUserId)
}
