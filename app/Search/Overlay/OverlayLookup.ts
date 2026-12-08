/**
 * Private per-project address overlays (#153).
 *
 * - Lookups check an in-memory per-project presence cache first: projects with
 *   no overlays pay zero database queries and zero added latency.
 * - Mutations (create, update, delete, bulk import) update or invalidate that
 *   project's presence immediately so deletions take effect on the very next
 *   request.
 * - Every query filters strictly by `project_id`, guaranteeing overlays never
 *   leak across projects or teams.
 */

import type { LatLng } from '../StreetIndex'
import type { MapsHqResult } from '../types'
import { randomUUID } from 'node:crypto'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { upgradeUrl } from '../../Billing/policy'
import { queueEdgeKeyPublish } from '../../Edge/queue'
import { ApiError, invalidParameter } from '../../Support/ApiError'
import { foldText } from '../normalize'
import { haversineMeters } from '../StreetIndex'

export interface OverlayRow {
  id: number
  public_id: string
  team_id: number
  project_id: number
  label: string
  normalized_name: string
  aliases: string | null
  normalized_aliases: string | null
  place_type: 'address' | 'place'
  house_number: string | null
  street: string | null
  unit: string | null
  city: string | null
  region: string | null
  postcode: string | null
  country: string
  lat: number
  lng: number
  created_at: string | null
  updated_at: string | null
}

export interface OverlayInput {
  label: string
  aliases?: string[]
  place_type?: 'address' | 'place'
  house_number?: string | null
  street?: string | null
  unit?: string | null
  city?: string | null
  region?: string | null
  postcode?: string | null
  country?: string
  lat: number
  lng: number
}

export interface OverlayView {
  id: string
  label: string
  aliases: string[]
  place_type: 'address' | 'place'
  house_number: string | null
  street: string | null
  unit: string | null
  city: string | null
  region: string | null
  postcode: string | null
  country: string
  lat: number
  lng: number
  created_at: string | null
  updated_at: string | null
}

// --- per-project presence cache ----------------------------------------------

const MAX_PRESENCE_ENTRIES = 50_000
const presenceCache = new Map<number, boolean>()

/** Clear presence cache for one project (after mutations) or all projects (tests). */
export function invalidateOverlayPresence(projectId?: number): void {
  if (projectId === undefined)
    presenceCache.clear()
  else
    presenceCache.delete(projectId)
}

/** Check whether `projectId` has any overlay rows, cached in memory. */
export async function projectHasOverlays(projectId: number): Promise<boolean> {
  const cached = presenceCache.get(projectId)
  if (cached !== undefined)
    return cached
  const row = await db.selectFrom('overlay_places')
    .select(['id'])
    .where('project_id', '=', projectId)
    .limit(1)
    .executeTakeFirst()
  const has = Boolean(row)
  if (presenceCache.size >= MAX_PRESENCE_ENTRIES)
    presenceCache.delete(presenceCache.keys().next().value!)
  presenceCache.set(projectId, has)
  return has
}

/** Diagnostic for tests: whether `projectId` is already cached in `presenceCache`. */
export function isOverlayPresenceCached(projectId: number): boolean {
  return presenceCache.has(projectId)
}

// --- validation & formatting -------------------------------------------------

function parseAliases(raw: unknown): string[] {
  if (raw === undefined || raw === null || raw === '')
    return []
  const list = Array.isArray(raw)
    ? raw.map(v => String(v).trim())
    : typeof raw === 'string'
      ? raw.split(/[;|]/).map(s => s.trim())
      : null
  if (!list)
    throw invalidParameter('aliases', 'aliases must be an array of strings')
  return [...new Set(list.filter(Boolean).map(s => s.slice(0, 120)))].slice(0, 20)
}

function normalizedAliasString(aliases: readonly string[]): string | null {
  const folded = aliases.map(a => foldText(a)).filter(Boolean)
  return folded.length ? `|${folded.join('|')}|` : null
}

function optStr(raw: unknown, maxLen: number): string | null {
  if (raw === undefined || raw === null)
    return null
  const s = String(raw).trim()
  return s ? s.slice(0, maxLen) : null
}

export function validateOverlayInput(raw: Record<string, unknown>): OverlayInput {
  const label = typeof raw.label === 'string' ? raw.label.trim() : ''
  if (!label || label.length > 200)
    throw invalidParameter('label', 'label is required and must be at most 200 characters')
  if (!foldText(label))
    throw invalidParameter('label', 'label must contain searchable characters')

  const lat = Number(raw.lat)
  const lng = Number(raw.lng)
  if (!Number.isFinite(lat) || lat < -90 || lat > 90)
    throw invalidParameter('lat', 'lat must be a number between -90 and 90')
  if (!Number.isFinite(lng) || lng < -180 || lng > 180)
    throw invalidParameter('lng', 'lng must be a number between -180 and 180')

  const rawCountry = optStr(raw.country, 2)?.toUpperCase() ?? 'US'
  if (!/^[A-Z]{2}$/.test(rawCountry))
    throw invalidParameter('country', 'country must be an ISO 3166-1 alpha-2 code')

  const rawType = raw.place_type ?? raw.placeType ?? 'address'
  if (rawType !== 'address' && rawType !== 'place')
    throw invalidParameter('place_type', 'place_type must be "address" or "place"')

  return {
    label,
    aliases: parseAliases(raw.aliases),
    place_type: rawType,
    house_number: optStr(raw.house_number ?? raw.houseNumber, 32),
    street: optStr(raw.street, 200),
    unit: optStr(raw.unit, 64),
    city: optStr(raw.city, 120),
    region: optStr(raw.region ?? raw.state, 120),
    postcode: optStr(raw.postcode ?? raw.postalCode, 32),
    country: rawCountry,
    lat,
    lng,
  }
}

export function toOverlayView(row: OverlayRow): OverlayView {
  let aliases: string[] = []
  if (row.aliases) {
    try {
      const parsed = JSON.parse(row.aliases)
      if (Array.isArray(parsed)) aliases = parsed.map(String)
    }
    catch { /* ignore */ }
  }
  return {
    id: row.public_id,
    label: row.label,
    aliases,
    place_type: row.place_type === 'place' ? 'place' : 'address',
    house_number: row.house_number,
    street: row.street,
    unit: row.unit,
    city: row.city,
    region: row.region,
    postcode: row.postcode,
    country: row.country,
    lat: Number(row.lat),
    lng: Number(row.lng),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

// --- CRUD & CSV import -------------------------------------------------------

export async function countProjectOverlays(projectId: number): Promise<number> {
  const row = await db.selectFrom('overlay_places')
    .select(db.fn.count('id').as('n') as never)
    .where('project_id', '=', projectId)
    .executeTakeFirst() as { n: number | string } | undefined
  return Number(row?.n ?? 0)
}

export async function listOverlays(projectId: number, options: { q?: string, limit?: number, offset?: number } = {}): Promise<{ places: OverlayView[], total: number }> {
  const limit = Math.min(200, Math.max(1, options.limit ?? 50))
  const offset = Math.max(0, options.offset ?? 0)
  const prefix = options.q ? foldText(options.q) : ''

  let query = db.selectFrom('overlay_places')
    .selectAll()
    .where('project_id', '=', projectId)
  if (prefix) {
    query = query.where('normalized_name', '>=', prefix).where('normalized_name', '<', `${prefix}\uFFFF`)
  }
  const rows = await query.orderBy('normalized_name', 'asc').limit(limit).offset(offset).execute() as OverlayRow[]
  const total = await countProjectOverlays(projectId)
  return { places: rows.map(toOverlayView), total }
}

export async function createOverlay(
  ctx: { teamId: number, projectId: number, limit: number | null },
  input: OverlayInput,
): Promise<OverlayView> {
  const norm = foldText(input.label)
  const existing = await db.selectFrom('overlay_places')
    .select(['id'])
    .where('project_id', '=', ctx.projectId)
    .where('normalized_name', '=', norm)
    .executeTakeFirst()
  if (existing)
    throw new ApiError('conflict', `An overlay named "${input.label}" already exists in this project`, { param: 'label' })

  if (ctx.limit !== null) {
    const current = await countProjectOverlays(ctx.projectId)
    if (current + 1 > ctx.limit) {
      throw new ApiError(
        'quota_exceeded',
        `This project reached its plan limit of ${ctx.limit} private overlay places; upgrade for more`,
        { upgradeUrl: upgradeUrl() },
      )
    }
  }

  const stamp = new Date().toISOString()
  const publicId = `ovl_${randomUUID().replace(/-/g, '').slice(0, 24)}`
  const aliases = input.aliases ?? []
  const first = !await projectHasOverlays(ctx.projectId)
  await db.insertInto('overlay_places').values({
    public_id: publicId,
    team_id: ctx.teamId,
    project_id: ctx.projectId,
    label: input.label,
    normalized_name: norm,
    aliases: aliases.length ? JSON.stringify(aliases) : null,
    normalized_aliases: normalizedAliasString(aliases),
    place_type: input.place_type ?? 'address',
    house_number: input.house_number ?? null,
    street: input.street ?? null,
    unit: input.unit ?? null,
    city: input.city ?? null,
    region: input.region ?? null,
    postcode: input.postcode ?? null,
    country: (input.country ?? 'US').toUpperCase(),
    lat: input.lat,
    lng: input.lng,
    created_at: stamp,
    updated_at: stamp,
  } as never).execute()

  presenceCache.set(ctx.projectId, true)
  // The edge answers a project without overlays from its cache; this one has them now (#62).
  if (first)
    await queueEdgeKeyPublish()
  const created = await db.selectFrom('overlay_places').selectAll().where('public_id', '=', publicId).executeTakeFirst() as OverlayRow
  return toOverlayView(created)
}

export async function updateOverlay(
  projectId: number,
  publicId: string,
  patch: Record<string, unknown>,
): Promise<OverlayView> {
  const existing = await db.selectFrom('overlay_places')
    .selectAll()
    .where('project_id', '=', projectId)
    .where('public_id', '=', publicId)
    .executeTakeFirst() as OverlayRow | undefined
  if (!existing)
    throw new ApiError('not_found', 'Overlay place not found')

  const merged = validateOverlayInput({
    label: patch.label ?? existing.label,
    aliases: patch.aliases !== undefined ? patch.aliases : (existing.aliases ? JSON.parse(existing.aliases) : []),
    place_type: patch.place_type ?? patch.placeType ?? existing.place_type,
    house_number: patch.house_number !== undefined ? patch.house_number : (patch.houseNumber !== undefined ? patch.houseNumber : existing.house_number),
    street: patch.street !== undefined ? patch.street : existing.street,
    unit: patch.unit !== undefined ? patch.unit : existing.unit,
    city: patch.city !== undefined ? patch.city : existing.city,
    region: patch.region !== undefined ? patch.region : existing.region,
    postcode: patch.postcode !== undefined ? patch.postcode : existing.postcode,
    country: patch.country ?? existing.country,
    lat: patch.lat !== undefined ? patch.lat : existing.lat,
    lng: patch.lng !== undefined ? patch.lng : existing.lng,
  })

  const norm = foldText(merged.label)
  if (norm !== existing.normalized_name) {
    const dup = await db.selectFrom('overlay_places')
      .select(['id'])
      .where('project_id', '=', projectId)
      .where('normalized_name', '=', norm)
      .executeTakeFirst()
    if (dup)
      throw new ApiError('conflict', `An overlay named "${merged.label}" already exists in this project`, { param: 'label' })
  }

  const stamp = new Date().toISOString()
  const aliases = merged.aliases ?? []
  await db.updateTable('overlay_places').set({
    label: merged.label,
    normalized_name: norm,
    aliases: aliases.length ? JSON.stringify(aliases) : null,
    normalized_aliases: normalizedAliasString(aliases),
    place_type: merged.place_type ?? 'address',
    house_number: merged.house_number ?? null,
    street: merged.street ?? null,
    unit: merged.unit ?? null,
    city: merged.city ?? null,
    region: merged.region ?? null,
    postcode: merged.postcode ?? null,
    country: (merged.country ?? 'US').toUpperCase(),
    lat: merged.lat,
    lng: merged.lng,
    updated_at: stamp,
  } as never).where('id', '=', existing.id).execute()

  invalidateOverlayPresence(projectId)
  const updated = await db.selectFrom('overlay_places').selectAll().where('id', '=', existing.id).executeTakeFirst() as OverlayRow
  return toOverlayView(updated)
}

export async function deleteOverlay(projectId: number, publicId: string): Promise<void> {
  const existing = await db.selectFrom('overlay_places')
    .select(['id'])
    .where('project_id', '=', projectId)
    .where('public_id', '=', publicId)
    .executeTakeFirst() as { id: number } | undefined
  if (!existing)
    throw new ApiError('not_found', 'Overlay place not found')
  await db.deleteFrom('overlay_places').where('id', '=', existing.id).execute()
  invalidateOverlayPresence(projectId)
  // The last one gone: the edge may answer this project's keys from its cache again (#62).
  if (!await projectHasOverlays(projectId))
    await queueEdgeKeyPublish()
}

/** Parse a CSV string with headers into validated `OverlayInput[]`. */
export function parseOverlayCsv(text: string): OverlayInput[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n').map(l => l.trim()).filter(Boolean)
  if (lines.length < 2)
    throw new ApiError('unprocessable', 'CSV must contain a header row and at least one data row')

  const parseCsvLine = (line: string): string[] => {
    const out: string[] = []
    let cur = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"'
          i++
        }
        else {
          inQuotes = !inQuotes
        }
      }
      else if (ch === ',' && !inQuotes) {
        out.push(cur.trim())
        cur = ''
      }
      else {
        cur += ch
      }
    }
    out.push(cur.trim())
    return out
  }

  const headers = parseCsvLine(lines[0]!).map(h => h.toLowerCase().trim())
  const maxImport = Number(config.mapshq.overlays.maxImportRows || 5000)
  if (lines.length - 1 > maxImport)
    throw new ApiError('unprocessable', `Import cannot exceed ${maxImport} rows`)

  const out: OverlayInput[] = []
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]!)
    const obj: Record<string, unknown> = {}
    headers.forEach((h, idx) => {
      if (cols[idx] !== undefined && cols[idx] !== '')
        obj[h] = cols[idx]
    })
    out.push(validateOverlayInput(obj))
  }
  return out
}

export async function bulkImportOverlays(
  ctx: { teamId: number, projectId: number, limit: number | null },
  items: readonly OverlayInput[],
): Promise<{ imported: number, updated: number, total: number }> {
  if (!items.length)
    throw new ApiError('unprocessable', 'At least one overlay place is required')
  const maxImport = Number(config.mapshq.overlays.maxImportRows || 5000)
  if (items.length > maxImport)
    throw new ApiError('unprocessable', `Import cannot exceed ${maxImport} rows`)

  const existingRows = await db.selectFrom('overlay_places')
    .select(['id', 'normalized_name'])
    .where('project_id', '=', ctx.projectId)
    .execute() as Array<{ id: number, normalized_name: string }>
  const existingByNorm = new Map(existingRows.map(r => [r.normalized_name, r.id]))

  // Deduplicate incoming batch by normalized name (last wins) and count truly new rows.
  const deduped = new Map<string, OverlayInput>()
  for (const item of items)
    deduped.set(foldText(item.label), item)

  let newRows = 0
  for (const norm of deduped.keys()) {
    if (!existingByNorm.has(norm))
      newRows++
  }

  if (ctx.limit !== null && existingRows.length + newRows > ctx.limit) {
    throw new ApiError(
      'quota_exceeded',
      `Importing ${newRows} new overlay place(s) would exceed the plan limit of ${ctx.limit}; upgrade for more`,
      { upgradeUrl: upgradeUrl() },
    )
  }

  const stamp = new Date().toISOString()
  let imported = 0
  let updated = 0
  for (const [norm, item] of deduped) {
    const aliases = item.aliases ?? []
    const existingId = existingByNorm.get(norm)
    const values = {
      label: item.label,
      normalized_name: norm,
      aliases: aliases.length ? JSON.stringify(aliases) : null,
      normalized_aliases: normalizedAliasString(aliases),
      place_type: item.place_type ?? 'address',
      house_number: item.house_number ?? null,
      street: item.street ?? null,
      unit: item.unit ?? null,
      city: item.city ?? null,
      region: item.region ?? null,
      postcode: item.postcode ?? null,
      country: (item.country ?? 'US').toUpperCase(),
      lat: item.lat,
      lng: item.lng,
      updated_at: stamp,
    }
    if (existingId !== undefined) {
      await db.updateTable('overlay_places').set(values as never).where('id', '=', existingId).execute()
      updated++
    }
    else {
      await db.insertInto('overlay_places').values({
        ...values,
        public_id: `ovl_${randomUUID().replace(/-/g, '').slice(0, 24)}`,
        team_id: ctx.teamId,
        project_id: ctx.projectId,
        created_at: stamp,
      } as never).execute()
      imported++
    }
  }

  presenceCache.set(ctx.projectId, true)
  // A project's first overlays: the edge must stop answering its keys from its cache (#62).
  if (imported > 0 && existingRows.length === 0)
    await queueEdgeKeyPublish()
  return { imported, updated, total: existingRows.length + imported }
}

// --- query-time lookup & merge -----------------------------------------------

function inBbox(lat: number, lng: number, bbox: [number, number, number, number]): boolean {
  const [west, south, east, north] = bbox
  if (lat < south || lat > north)
    return false
  return west <= east ? (lng >= west && lng <= east) : (lng >= west || lng <= east)
}

function overlayToResult(row: OverlayRow, relevance: number): MapsHqResult {
  const addressParts = [
    [row.house_number, row.street].filter(Boolean).join(' '),
    row.unit,
    row.city,
    row.region,
    row.postcode,
  ].filter(Boolean)
  const text = addressParts.length > 0 && row.label !== addressParts[0]
    ? `${row.label}, ${addressParts.join(', ')}`
    : (row.label || addressParts.join(', '))
  const id = `mhq:overlay:${row.public_id}`
  return {
    id,
    text,
    center: { lat: Number(row.lat), lng: Number(row.lng) },
    placeType: row.place_type === 'place' ? 'place' : 'address',
    relevance: Math.max(0, Math.min(1, relevance)),
    properties: {
      id,
      name: row.label,
      type: row.place_type === 'place' ? 'place' : 'house',
      house_number: row.house_number,
      housenumber: row.house_number,
      street: row.street,
      road: row.street,
      unit: row.unit,
      postcode: row.postcode,
      city: row.city,
      state: row.region,
      country_code: row.country.toLowerCase(),
      confidence: 'rooftop',
      accuracy: 'rooftop',
      source: 'overlay',
    },
  }
}

export interface OverlaySearchOptions {
  limit: number
  countries?: readonly string[]
  bbox?: [number, number, number, number]
  proximity?: LatLng
}

/**
 * Look up a project's private overlay places matching `query` by normalized
 * prefix (or alias prefix). Projects without overlays return `[]` immediately
 * from the in-memory presence cache without touching the database.
 */
export async function searchOverlays(projectId: number | undefined, query: string, options: OverlaySearchOptions): Promise<MapsHqResult[]> {
  if (!projectId || !query.trim())
    return []
  if (!await projectHasOverlays(projectId))
    return []

  const folded = foldText(query)
  if (!folded)
    return []

  // Primary indexed prefix scan on (project_id, normalized_name).
  let prefixQuery = db.selectFrom('overlay_places')
    .selectAll()
    .where('project_id', '=', projectId)
    .where('normalized_name', '>=', folded)
    .where('normalized_name', '<', `${folded}\uFFFF`)
  if (options.countries?.length)
    prefixQuery = prefixQuery.where('country', 'in', [...options.countries])
  const primaryRows = await prefixQuery.limit(50).execute() as OverlayRow[]

  // Also check alias matches (e.g. `|wh1|north depot|`) if room remains.
  let aliasRows: OverlayRow[] = []
  if (primaryRows.length < options.limit) {
    let aliasQuery = db.selectFrom('overlay_places')
      .selectAll()
      .where('project_id', '=', projectId)
      .where('normalized_aliases', 'like', `%|${folded}%`)
    if (options.countries?.length)
      aliasQuery = aliasQuery.where('country', 'in', [...options.countries])
    aliasRows = await aliasQuery.limit(20).execute() as OverlayRow[]
  }

  const seen = new Set<number>()
  const scored: Array<{ row: OverlayRow, score: number, dist: number }> = []
  const boost = Number(config.mapshq.overlays.boost || 0.98)

  const add = (row: OverlayRow, exactBase: number) => {
    if (seen.has(row.id)) return
    seen.add(row.id)
    if (options.bbox && !inBbox(Number(row.lat), Number(row.lng), options.bbox))
      return
    const dist = options.proximity
      ? haversineMeters(options.proximity, { lat: Number(row.lat), lng: Number(row.lng) })
      : 0
    const exactBonus = row.normalized_name === folded ? 0.02 : 0
    scored.push({ row, score: Math.min(1, exactBase + exactBonus), dist })
  }

  for (const r of primaryRows) add(r, boost)
  for (const r of aliasRows) add(r, Math.max(0.5, boost - 0.04))

  scored.sort((a, b) => b.score - a.score || a.dist - b.dist || a.row.normalized_name.localeCompare(b.row.normalized_name))
  return scored.slice(0, options.limit).map(s => overlayToResult(s.row, s.score))
}

/** Merge project overlay hits ahead of shared-index results without exceeding `limit`. */
export function mergeOverlayResults(shared: readonly MapsHqResult[], overlays: readonly MapsHqResult[], limit: number): MapsHqResult[] {
  if (!overlays.length)
    return shared.slice(0, limit)
  const merged: MapsHqResult[] = [...overlays]
  for (const item of shared) {
    if (merged.length >= limit)
      break
    merged.push(item)
  }
  return merged.slice(0, limit)
}
