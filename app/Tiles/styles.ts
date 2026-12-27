/**
 * Hosted and custom Mapbox GL Style Spec v8 builders and validator (#162, #169).
 *
 * Built-in styles (`light`, `dark`) are generated directly from `ts-maps`
 * (`styles.mapshq`), with MapsHQ tile URLs (`tiles.mapshq.org`), optional
 * glyphs (#163) and sprites (#164), and per-caller key injection on serve.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { styles as tsMapsStyles } from 'ts-maps'
import Style from '../Models/Style'
import StyleVersion from '../Models/StyleVersion'

export const BUILTIN_STYLE_IDS = ['light', 'dark'] as const
export type BuiltinStyleId = typeof BUILTIN_STYLE_IDS[number]

const VALID_LAYER_TYPES = new Set([
  'background', 'fill', 'line', 'symbol', 'circle', 'raster', 'fill-extrusion', 'heatmap', 'hillshade', 'sky',
])

const VALID_SOURCE_TYPES = new Set(['vector', 'raster', 'raster-dem', 'geojson', 'image', 'video'])

export interface StyleValidationError {
  path: string
  message: string
}

export interface StyleValidationResult {
  valid: boolean
  errors: StyleValidationError[]
}

/** Read the installed `ts-maps` package version for style metadata. */
export function installedTsMapsVersion(): string {
  try {
    const pkgPath = join(import.meta.dir, '../../node_modules/ts-maps/package.json')
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string }
      if (pkg.version) return pkg.version
    }
  }
  catch {}
  return 'unknown'
}

export function styleContentHash(json: string): string {
  return new Bun.CryptoHasher('sha256').update(json).digest('hex')
}

function appendKeyToUrl(rawUrl: string, key: string | undefined, tilesHost: string): string {
  if (!key) return rawUrl
  try {
    const parsed = new URL(rawUrl)
    if (parsed.hostname === tilesHost) {
      parsed.searchParams.set('key', key)
      return parsed.toString()
    }
  }
  catch {}
  return rawUrl
}

/**
 * Rewrite MapsHQ tile source URLs in `doc` to include `key`, set optional
 * glyphs and sprite, and put the labels in `language` (#404).
 */
export function personalizeStyleDocument(
  rawDoc: Record<string, unknown>,
  options: { key?: string, glyphsUrl?: string, spriteUrl?: string, tilesHost?: string, language?: string } = {},
): Record<string, unknown> {
  const tilesHost = options.tilesHost ?? new URL(config.mapshq.tiles.baseUrl).hostname
  const doc = structuredClone(rawDoc)
  const sources = doc.sources as Record<string, Record<string, unknown>> | undefined
  if (sources && typeof sources === 'object') {
    for (const src of Object.values(sources)) {
      if (!src || typeof src !== 'object') continue
      if (typeof src.url === 'string')
        src.url = appendKeyToUrl(src.url, options.key, tilesHost)
      if (Array.isArray(src.tiles))
        src.tiles = src.tiles.map(u => typeof u === 'string' ? appendKeyToUrl(u, options.key, tilesHost) : u)
    }
  }
  if (options.glyphsUrl && !doc.glyphs)
    doc.glyphs = options.glyphsUrl
  if (options.spriteUrl && !doc.sprite)
    doc.sprite = options.spriteUrl
  if (options.language)
    return tsMapsStyles.withLanguage(doc as never, options.language) as unknown as Record<string, unknown>
  return doc
}

/** Build a built-in hosted style (`light` or `dark`) from `ts-maps`. */
export function buildBuiltinStyle(
  id: BuiltinStyleId,
  options: { key?: string, glyphsUrl?: string, spriteUrl?: string } = {},
): { document: Record<string, unknown>, json: string, contentHash: string, tsMapsVersion: string } {
  const tsMapsVersion = installedTsMapsVersion()
  const base = tsMapsStyles.mapshq({ theme: id }) as unknown as Record<string, unknown>
  const styleCfg = config.mapshq.styles
  const glyphsUrl = options.glyphsUrl ?? (styleCfg.glyphsUrl || undefined)
  const spriteUrl = options.spriteUrl ?? (styleCfg.spriteUrl || undefined)
  const personalized = personalizeStyleDocument(base, {
    key: options.key,
    glyphsUrl,
    spriteUrl,
  })
  const metadata = typeof personalized.metadata === 'object' && personalized.metadata !== null
    ? { ...(personalized.metadata as Record<string, unknown>) }
    : {}
  metadata['mapshq:style'] = id
  metadata['mapshq:ts-maps-version'] = tsMapsVersion
  personalized.metadata = metadata

  const json = JSON.stringify(personalized, null, 2)
  return {
    document: personalized,
    json,
    contentHash: styleContentHash(json),
    tsMapsVersion,
  }
}

/**
 * Validate a Mapbox GL Style Spec v8 document against the subset `ts-maps`
 * supports (#162, #169), including source host restrictions.
 */
export function validateStyleDocument(
  input: unknown,
  options: { allowedHosts?: readonly string[] } = {},
): StyleValidationResult {
  const errors: StyleValidationError[] = []
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { valid: false, errors: [{ path: '$', message: 'Style document must be a JSON object' }] }

  const doc = input as Record<string, unknown>
  if (doc.version !== 8)
    errors.push({ path: 'version', message: 'Style version must be 8' })

  if (doc.name !== undefined && (typeof doc.name !== 'string' || doc.name.trim().length === 0))
    errors.push({ path: 'name', message: 'Style name must be a non-empty string' })

  const defaultTilesHost = new URL(config.mapshq.tiles.baseUrl).hostname
  const allowedHosts = new Set<string>([defaultTilesHost, ...(options.allowedHosts ?? [])])

  const sourceIds = new Set<string>()
  if (!doc.sources || typeof doc.sources !== 'object' || Array.isArray(doc.sources)) {
    errors.push({ path: 'sources', message: 'Style must declare a sources object' })
  }
  else {
    for (const [srcId, rawSrc] of Object.entries(doc.sources as Record<string, unknown>)) {
      sourceIds.add(srcId)
      if (!rawSrc || typeof rawSrc !== 'object' || Array.isArray(rawSrc)) {
        errors.push({ path: `sources.${srcId}`, message: 'Source must be an object' })
        continue
      }
      const src = rawSrc as Record<string, unknown>
      if (typeof src.type !== 'string' || !VALID_SOURCE_TYPES.has(src.type))
        errors.push({ path: `sources.${srcId}.type`, message: `Unsupported source type: ${String(src.type)}` })

      const checkUrl = (u: string, path: string): void => {
        try {
          const parsed = new URL(u)
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
            errors.push({ path, message: `Unsupported URL protocol: ${parsed.protocol}` })
          else if (options.allowedHosts && !allowedHosts.has(parsed.hostname))
            errors.push({ path, message: `Source host "${parsed.hostname}" is not in the allowed hosts list` })
        }
        catch {
          errors.push({ path, message: `Invalid source URL: ${u}` })
        }
      }
      if (typeof src.url === 'string') checkUrl(src.url, `sources.${srcId}.url`)
      if (Array.isArray(src.tiles)) {
        src.tiles.forEach((t, idx) => {
          if (typeof t !== 'string')
            errors.push({ path: `sources.${srcId}.tiles[${idx}]`, message: 'Tile URL template must be a string' })
          else
            checkUrl(t.replace(/\{[zxy]\}/g, '0'), `sources.${srcId}.tiles[${idx}]`)
        })
      }
    }
  }

  if (doc.sprite !== undefined) {
    if (typeof doc.sprite === 'string') {
      if (!doc.sprite.trim()) errors.push({ path: 'sprite', message: 'sprite URL cannot be empty' })
    }
    else if (Array.isArray(doc.sprite)) {
      doc.sprite.forEach((item, idx) => {
        if (!item || typeof item !== 'object' || typeof (item as Record<string, unknown>).id !== 'string' || typeof (item as Record<string, unknown>).url !== 'string')
          errors.push({ path: `sprite[${idx}]`, message: 'Sprite array entries must carry string id and url' })
      })
    }
    else {
      errors.push({ path: 'sprite', message: 'sprite must be a URL string or array of { id, url }' })
    }
  }

  if (!Array.isArray(doc.layers) || doc.layers.length === 0) {
    errors.push({ path: 'layers', message: 'Style must contain at least one layer' })
  }
  else {
    const layerIds = new Set<string>()
    doc.layers.forEach((rawLayer, idx) => {
      if (!rawLayer || typeof rawLayer !== 'object' || Array.isArray(rawLayer)) {
        errors.push({ path: `layers[${idx}]`, message: 'Layer must be an object' })
        return
      }
      const layer = rawLayer as Record<string, unknown>
      if (typeof layer.id !== 'string' || !layer.id.trim())
        errors.push({ path: `layers[${idx}].id`, message: 'Layer id must be a non-empty string' })
      else if (layerIds.has(layer.id))
        errors.push({ path: `layers[${idx}].id`, message: `Duplicate layer id "${layer.id}"` })
      else
        layerIds.add(layer.id)

      if (typeof layer.type !== 'string' || !VALID_LAYER_TYPES.has(layer.type))
        errors.push({ path: `layers[${idx}].type`, message: `Unsupported layer type "${String(layer.type)}"` })

      if (layer.type !== 'background' && layer.type !== 'sky') {
        if (typeof layer.source !== 'string' || !sourceIds.has(layer.source))
          errors.push({ path: `layers[${idx}].source`, message: `Layer references unknown source "${String(layer.source)}"` })
      }
    })
  }

  return { valid: errors.length === 0, errors }
}

export interface StylePalette {
  background?: string
  water?: string
  landcover?: string
  road?: string
  label?: string
}

/** Apply quick palette overrides to a Mapbox GL style document (#169). */
export function applyPaletteToStyle(rawDoc: Record<string, unknown>, palette: StylePalette): Record<string, unknown> {
  const doc = structuredClone(rawDoc)
  const layers = doc.layers
  if (!Array.isArray(layers)) return doc
  for (const rawLayer of layers) {
    if (!rawLayer || typeof rawLayer !== 'object') continue
    const layer = rawLayer as Record<string, unknown>
    const id = String(layer.id ?? '').toLowerCase()
    const paint = typeof layer.paint === 'object' && layer.paint !== null
      ? { ...(layer.paint as Record<string, unknown>) }
      : {}
    if (palette.background && layer.type === 'background') {
      paint['background-color'] = palette.background
      layer.paint = paint
    }
    else if (palette.water && id.includes('water') && layer.type === 'fill') {
      paint['fill-color'] = palette.water
      layer.paint = paint
    }
    else if (palette.landcover && (id.includes('landcover') || id.includes('park')) && layer.type === 'fill') {
      paint['fill-color'] = palette.landcover
      layer.paint = paint
    }
    else if (palette.road && id.includes('road') && layer.type === 'line') {
      paint['line-color'] = palette.road
      layer.paint = paint
    }
    else if (palette.label && layer.type === 'symbol') {
      paint['text-color'] = palette.label
      layer.paint = paint
    }
  }
  return doc
}

/** Build all built-in styles, write JSON artifacts, and persist/version them in `Style` + `StyleVersion`. */
export async function buildAndPersistBuiltinStyles(): Promise<Array<{ id: BuiltinStyleId, version: number, contentHash: string, storagePath: string, changed: boolean }>> {
  const dir = config.mapshq.styles.storageDir
  mkdirSync(dir, { recursive: true })
  const results: Array<{ id: BuiltinStyleId, version: number, contentHash: string, storagePath: string, changed: boolean }> = []

  for (const id of BUILTIN_STYLE_IDS) {
    const built = buildBuiltinStyle(id)
    const validation = validateStyleDocument(built.document)
    if (!validation.valid)
      throw new Error(`Built-in style "${id}" failed validation: ${validation.errors.map(e => `${e.path}: ${e.message}`).join('; ')}`)

    const existing = await Style.where('owner', 'builtin').where('slug', id).first()
    if (existing && existing.contentHash === built.contentHash) {
      results.push({
        id,
        version: Number(existing.version),
        contentHash: existing.contentHash,
        storagePath: existing.storagePath ?? join(dir, `${id}@${existing.version}.json`),
        changed: false,
      })
      continue
    }

    const nextVersion = existing ? Number(existing.version) + 1 : 1
    const storagePath = join(dir, `${id}@${nextVersion}.json`)
    writeFileSync(storagePath, `${built.json}\n`)

    let styleId: number
    if (existing) {
      await Style.where('id', existing.id).update({
        version: nextVersion,
        document: built.json,
        publishedDocument: built.json,
        contentHash: built.contentHash,
        tsMapsVersion: built.tsMapsVersion,
        storagePath,
        status: 'published',
        visibility: 'public',
      })
      styleId = Number(existing.id)
    }
    else {
      const created = await Style.create({
        owner: 'builtin',
        slug: id,
        name: `MapsHQ ${id[0]!.toUpperCase()}${id.slice(1)}`,
        baseStyle: id,
        version: nextVersion,
        visibility: 'public',
        status: 'published',
        document: built.json,
        publishedDocument: built.json,
        contentHash: built.contentHash,
        tsMapsVersion: built.tsMapsVersion,
        storagePath,
      })
      styleId = Number(created.id)
    }

    await StyleVersion.create({
      styleId,
      version: nextVersion,
      document: built.json,
      contentHash: built.contentHash,
      tsMapsVersion: built.tsMapsVersion,
      note: `Built from ts-maps ${built.tsMapsVersion}`,
    })

    results.push({
      id,
      version: nextVersion,
      contentHash: built.contentHash,
      storagePath,
      changed: true,
    })
  }
  return results
}
