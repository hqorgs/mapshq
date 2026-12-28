/**
 * Map label expressions for MapsHQ styles (#404):
 * - Multi-value OpenStreetMap names (`América do Sul;América del Sur`) render
 *   only their first value, in both built-in and localized styles.
 * - Requested languages (`?language=de`, or the visitor's page language) prefer
 *   OpenMapTiles `name:<lang>` and `name_<lang>` properties before falling back
 *   to `name:latin` (for Latin-script languages) and local `name`.
 *
 * Pure module with no Node or server imports so both the API (`app/Tiles/styles.ts`)
 * and the web map components (`resources/components/*`) share one definition.
 */

const BCP47 = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i

/** Languages whose native writing system is non-Latin (fall back to local `name` rather than `name:latin`). */
const NON_LATIN_LANGUAGES = new Set([
  'am', 'ar', 'be', 'bg', 'bn', 'bo', 'dv', 'el', 'fa', 'gu', 'he', 'hi', 'hy', 'iu',
  'ja', 'ka', 'kk', 'km', 'kn', 'ko', 'ky', 'lo', 'mk', 'ml', 'mn', 'mr', 'my', 'ne',
  'or', 'pa', 'ps', 'ru', 'si', 'sr', 'ta', 'te', 'th', 'ti', 'ug', 'uk', 'ur', 'yi', 'zh',
])

/** Normalize an optional BCP 47 language tag; `'local'` or empty means the tile's local `name`. */
export function normalizeStyleLanguage(raw?: string | null): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed || trimmed.toLowerCase() === 'local')
    return undefined
  if (!BCP47.test(trimmed))
    return undefined
  const parts = trimmed.split('-')
  return parts
    .map((part, i) => {
      if (i === 0) return part.toLowerCase()
      if (part.length === 4) return part[0]!.toUpperCase() + part.slice(1).toLowerCase()
      if (part.length === 2) return part.toUpperCase()
      return part.toLowerCase()
    })
    .join('-')
}

/** OpenMapTiles feature property keys to try in order for a given normalized language tag. */
export function labelCandidateKeys(language?: string): string[] {
  const normalized = normalizeStyleLanguage(language)
  if (!normalized)
    return ['name']
  const lower = normalized.toLowerCase()
  const base = lower.split('-')[0]!
  const keys: string[] = []
  const add = (key: string): void => {
    if (!keys.includes(key))
      keys.push(key)
  }
  if (normalized !== base) {
    add(`name:${normalized}`)
    if (lower !== normalized)
      add(`name:${lower}`)
  }
  add(`name:${base}`)
  add(`name_${base}`)
  if (!NON_LATIN_LANGUAGES.has(base))
    add('name:latin')
  add('name')
  return keys
}

/**
 * Mapbox / MapLibre Style Spec v8 `text-field` expression that resolves the
 * label in `language` (or local `name` when omitted) and returns only the first
 * value when OpenStreetMap joined several names with `;`.
 */
export function labelTextFieldExpression(language?: string): unknown[] {
  const keys = labelCandidateKeys(language)
  const rawExpr: unknown[] = ['coalesce', ...keys.map(key => ['get', key]), '']
  return [
    'let',
    'raw',
    ['to-string', rawExpr],
    [
      'let',
      'sep',
      ['index-of', ';', ['var', 'raw']],
      ['case', ['>', ['var', 'sep'], 0], ['slice', ['var', 'raw'], 0, ['var', 'sep']], ['var', 'raw']],
    ],
  ]
}

/** The properties an OpenMapTiles source keeps names under. */
const NAME_KEY = /^name(?:[:_][a-z\d-]+)?$/i
/** What a label is built with when it only picks one of the names and cuts it. */
const PICKS = new Set(['let', 'var', 'coalesce', 'case', 'to-string', 'in', 'index-of', 'slice', '>', '>=', '!=', '==', 'literal'])

/** The feature properties an expression reads, or null where it does more than pick a name. */
function labelReads(expr: unknown): string[] | null {
  if (!Array.isArray(expr))
    return []
  if (expr[0] === 'get')
    return expr.length === 2 && typeof expr[1] === 'string' ? [expr[1]] : null
  if (!PICKS.has(expr[0]))
    return null
  const reads = expr.slice(1).map(labelReads)
  return reads.includes(null) ? null : reads.flat() as string[]
}

/**
 * Whether a symbol layer's `text-field` reads the feature's name (and not e.g. a
 * highway `ref`). It goes by what is read, not by how it is written: ts-maps
 * writes this expression itself since 0.7.6, and may write it differently again.
 */
function isNameTextField(expr: unknown): boolean {
  if (typeof expr === 'string')
    return /^\{name(?:[:_][a-z\d-]+)?\}$/i.test(expr)
  const reads = labelReads(expr)
  return !!reads?.length && reads.every(key => NAME_KEY.test(key))
}

/**
 * Return a copy of `style` whose name-bearing symbol layers take the first
 * semicolon-separated value and prefer `language` when provided.
 */
export function localizeStyleLabels<T extends object>(style: T, language?: string): T {
  const doc = style as Record<string, unknown>
  const layers = doc?.layers
  if (!Array.isArray(layers))
    return style
  const normalized = normalizeStyleLanguage(language)
  const textField = labelTextFieldExpression(normalized)
  const nextLayers = layers.map((rawLayer) => {
    if (!rawLayer || typeof rawLayer !== 'object')
      return rawLayer
    const layer = rawLayer as Record<string, unknown>
    if (layer.type !== 'symbol')
      return rawLayer
    const layout = layer.layout as Record<string, unknown> | undefined
    if (!layout || !isNameTextField(layout['text-field']))
      return rawLayer
    return {
      ...layer,
      layout: {
        ...layout,
        'text-field': textField,
      },
    }
  })
  const metadata = typeof doc.metadata === 'object' && doc.metadata !== null
    ? { ...(doc.metadata as Record<string, unknown>) }
    : undefined
  if (normalized) {
    return {
      ...doc,
      layers: nextLayers,
      metadata: {
        ...(metadata ?? {}),
        'mapshq:language': normalized,
      },
    } as T
  }
  return {
    ...doc,
    layers: nextLayers,
  } as T
}

/** The active document language in a browser (`<html lang="...">`), normalized, or undefined. */
export function pageLanguage(): string | undefined {
  if (typeof document === 'undefined')
    return undefined
  return normalizeStyleLanguage(document.documentElement?.lang)
}
