/**
 * Consumer-side tile freshness and planet build-failure monitor (#170).
 *
 * Fetches the live TileJSON from `tiles.mapshq.org`, verifies required fields
 * and vector layers, derives the planet build date, checks age against
 * `config.mapshq.tileFreshness.maxAgeDays`, fetches low- and high-zoom sample
 * tiles and a map view that is not at the edge yet, reads the planet build status JSON (W2), records a `TileHealthCheck`
 * row, and emits alert/recovery transitions to StatusHQ and on-call hooks.
 *
 * Every request carries the site's `Origin`, and each answer must allow it
 * (`Access-Control-Allow-Origin` of `*` or that origin) and have the right
 * content type: a 200 a browser refuses to use is a broken map (#107).
 */

import type { NotificationPayload } from '@stacksjs/notifications'
import type { TileHealthStatus } from '../Models/TileHealthCheck'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import TileHealthCheck from '../Models/TileHealthCheck'
import { siteUrl } from '../Support/seo'

export interface TileFreshnessOptions {
  baseUrl?: string
  tileKey?: string
  buildStatusUrl?: string
  maxAgeDays?: number
  expectedLayers?: readonly string[]
  /** The browser origin the tiles must serve; defaults to the site URL. */
  origin?: string
  now?: Date
  /** Picks the fresh view, 0 to 1; `Math.random` unless a test needs a known one. */
  random?: () => number
  fetchImpl?: (input: string | URL, init?: RequestInit) => Promise<Response>
  onAlert?: (event: { kind: 'raised' | 'cleared', status: TileHealthStatus, reason: string }) => Promise<void> | void
}

export interface TileFreshnessReport {
  status: TileHealthStatus
  planetDate: string | null
  ageDays: number | null
  tilejsonOk: boolean
  layersOk: boolean
  lowZoomBytes: number
  highZoomBytes: number
  buildStatus: string | null
  reason: string
  alertState: 'none' | 'raised' | 'cleared'
  checkId: number
}

export type TileAlert = Parameters<NonNullable<TileFreshnessOptions['onAlert']>>[0]

/** The content types a TileJSON answer may have. */
export const TILEJSON_TYPES = ['application/json'] as const
/** The content types a vector tile may have. */
export const VECTOR_TILE_TYPES = ['application/vnd.mapbox-vector-tile', 'application/x-protobuf'] as const

/**
 * What is wrong with an answer a browser at `origin` would get: a missing or
 * foreign `Access-Control-Allow-Origin`, or a content type outside `types`.
 */
export function responseProblems(res: Response, origin: string, types: readonly string[]): string[] {
  const problems: string[] = []
  const allowed = res.headers.get('access-control-allow-origin')
  if (origin && allowed !== '*' && allowed !== origin)
    problems.push(allowed ? `allows origin ${allowed}, not ${origin}` : `sends no Access-Control-Allow-Origin for ${origin}`)
  const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (!types.includes(type))
    problems.push(`has content type ${type || '(none)'}, expected ${types.join(' or ')}`)
  return problems
}

/** The mail the hourly job sends ops when the tiles go bad or recover. */
export function tileAlertMail(event: TileAlert): NotificationPayload {
  const subject = event.kind === 'cleared'
    ? 'MapsHQ tiles recovered'
    : event.status === 'failed' ? 'MapsHQ tiles failing' : 'MapsHQ tiles stale'
  const body = event.kind === 'cleared'
    ? 'The hourly tile check passed again: TileJSON, layers, sample tiles and the planet build are healthy.'
    : [`The hourly tile check found the tiles ${event.status}:`, event.reason, `The latest check: ${siteUrl()}/api/health/tiles`].join('\n\n')
  return { subject, body, data: { ...event } }
}

/** Extract an ISO `YYYY-MM-DD` build date from TileJSON metadata, archive URL, or `planet_date` field. */
export function extractPlanetDate(tilejson: Record<string, unknown>): string | null {
  const candidates: string[] = []
  for (const field of ['planet_date', 'build_date', 'version', 'description', 'name']) {
    if (typeof tilejson[field] === 'string') candidates.push(tilejson[field] as string)
  }
  if (Array.isArray(tilejson.tiles)) {
    for (const t of tilejson.tiles) {
      if (typeof t === 'string') candidates.push(t)
    }
  }
  for (const text of candidates) {
    const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(text)
    if (iso) return iso[1]!
    const compact = /\b(20\d{2})(\d{2})(\d{2})\b/.exec(text)
    if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`
  }
  return null
}

interface FreshSample {
  z: number
  size: number
  spread: number
  cities: ReadonlyArray<{ lon: number, lat: number }>
}

/**
 * The tiles of one map view near one of the sample's cities, elsewhere each
 * time. A tile is cached for a year once anyone has asked for it, so a check
 * that asks for the same ones keeps passing while the archive cannot be read.
 */
export function freshView(sample: FreshSample, random: () => number = Math.random): Array<{ z: number, x: number, y: number }> {
  const { z, size, spread, cities } = sample
  const city = cities[Math.floor(random() * cities.length)]!
  const n = 2 ** z
  const rad = city.lat * Math.PI / 180
  const offset = (): number => Math.floor(random() * (2 * spread + 1)) - spread
  const left = Math.floor((city.lon + 180) / 360 * n) + offset()
  const top = Math.floor((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2 * n) + offset()
  return Array.from({ length: size * size }, (_, i) => ({ z, x: left + i % size, y: top + Math.floor(i / size) }))
}

/** Run one end-to-end tile freshness & build-status check and persist history. */
export async function checkTileFreshness(options: TileFreshnessOptions = {}): Promise<TileFreshnessReport> {
  const fetchFn = options.fetchImpl ?? ((u, init) => fetch(u, init))
  const cfg = config.mapshq.tileFreshness
  const baseUrl = (options.baseUrl ?? config.mapshq.tiles.baseUrl).replace(/\/$/, '')
  // MapsHQ's own tiles key, or else the home page's demo key: the Worker answers
  // 401 without one, which says nothing about the tiles.
  const key = options.tileKey ?? (config.mapshq.tiles.query.key || config.mapshq.demo.key)
  const maxAgeDays = options.maxAgeDays ?? cfg.maxAgeDays
  const expectedLayers = options.expectedLayers ?? cfg.expectedLayers
  const now = options.now ?? new Date()
  const buildStatusUrl = options.buildStatusUrl ?? cfg.buildStatusUrl
  const origin = options.origin ?? siteUrl()
  const init: RequestInit = origin ? { headers: { Origin: origin } } : {}

  const reasons: string[] = []
  let tilejsonOk = false
  let layersOk = false
  let planetDate: string | null = null
  let ageDays: number | null = null
  let lowZoomBytes = 0
  let highZoomBytes = 0
  let buildStatus: string | null = null
  let status: TileHealthStatus = 'ok'

  // The endpoints that read tiles on the server have only that key, and are off
  // without it (#231).
  if (!options.tileKey && !config.mapshq.tiles.query.key) {
    reasons.push('MAPS_TILEQUERY_KEY is not set: tilequery and static maps answer 503')
    status = 'degraded'
  }

  const withKey = (url: string): string => {
    if (!key) return url
    const sep = url.includes('?') ? '&' : '?'
    return `${url}${sep}key=${encodeURIComponent(key)}`
  }

  // 1. Fetch and validate TileJSON
  let tileTemplate: string | null = null
  try {
    const res = await fetchFn(withKey(`${baseUrl}/tiles.json`), init)
    if (!res.ok) {
      reasons.push(`TileJSON HTTP ${res.status}`)
      status = 'failed'
    }
    else {
      for (const problem of responseProblems(res, origin, TILEJSON_TYPES)) {
        reasons.push(`TileJSON ${problem}`)
        status = 'failed'
      }
      const tj = await res.json() as Record<string, unknown>
      const hasTiles = Array.isArray(tj.tiles) && tj.tiles.length > 0 && typeof tj.tiles[0] === 'string'
      const hasLayers = Array.isArray(tj.vector_layers)
      if (!hasTiles || !hasLayers) {
        reasons.push('TileJSON missing required tiles or vector_layers fields')
        status = 'failed'
      }
      else {
        tilejsonOk = true
        tileTemplate = String((tj.tiles as string[])[0])
        const presentLayers = new Set(
          (tj.vector_layers as Array<{ id?: string }>).map(l => String(l?.id ?? '')),
        )
        const missing = expectedLayers.filter(l => !presentLayers.has(l))
        if (missing.length > 0) {
          reasons.push(`Missing expected vector layers: ${missing.join(', ')}`)
          status = 'failed'
        }
        else {
          layersOk = true
        }
        planetDate = extractPlanetDate(tj)
        if (planetDate) {
          const parsedMs = Date.parse(`${planetDate}T00:00:00Z`)
          if (Number.isFinite(parsedMs)) {
            ageDays = Math.round(((now.getTime() - parsedMs) / 86_400_000) * 10) / 10
            if (ageDays > maxAgeDays) {
              reasons.push(`Planet tiles are ${ageDays} days old (max ${maxAgeDays} days)`)
              if (status === 'ok') status = 'degraded'
            }
          }
        }
      }
    }
  }
  catch (error) {
    reasons.push(`TileJSON unreachable: ${error instanceof Error ? error.message : String(error)}`)
    status = 'failed'
  }

  // 2. Sample low-zoom and high-zoom tiles
  if (tileTemplate) {
    const fetchSample = async (sample: { z: number, x: number, y: number }, label: string): Promise<number> => {
      const u = withKey(
        tileTemplate!
          .replace('{z}', String(sample.z))
          .replace('{x}', String(sample.x))
          .replace('{y}', String(sample.y)),
      )
      try {
        const res = await fetchFn(u, init)
        if (!res.ok) {
          reasons.push(`${label} sample tile HTTP ${res.status}`)
          status = 'failed'
          return 0
        }
        for (const problem of responseProblems(res, origin, VECTOR_TILE_TYPES)) {
          reasons.push(`${label} sample tile ${problem}`)
          status = 'failed'
        }
        const buf = new Uint8Array(await res.arrayBuffer())
        if (buf.byteLength === 0) {
          reasons.push(`${label} sample tile returned 0 bytes`)
          status = 'failed'
        }
        return buf.byteLength
      }
      catch (error) {
        reasons.push(`${label} sample tile failed: ${error instanceof Error ? error.message : String(error)}`)
        status = 'failed'
        return 0
      }
    }
    lowZoomBytes = await fetchSample(cfg.lowZoomSample, 'Low-zoom')
    highZoomBytes = await fetchSample(cfg.highZoomSample, 'High-zoom')

    // Asked for at once, as a map does: tiles share one archive reader in the
    // Worker, so they can fail together (#238). An empty tile answers 204.
    const view = freshView(cfg.freshSample, options.random)
    const failures = (await Promise.all(view.map(async ({ z, x, y }) => {
      try {
        const res = await fetchFn(withKey(tileTemplate!.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))), init)
        await res.arrayBuffer()
        return res.ok ? null : `HTTP ${res.status}`
      }
      catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    }))).filter(failure => failure !== null)
    if (failures.length > 0) {
      const { z, x, y } = view[0]!
      reasons.push(`${failures.length} of ${view.length} tiles failed in the map view at ${z}/${x}/${y}: ${[...new Set(failures)].join(', ')}`)
      status = 'failed'
    }
  }

  // 3. Optional weekly build-status record (W2)
  if (buildStatusUrl) {
    try {
      const res = await fetchFn(buildStatusUrl)
      if (res.ok) {
        const b = await res.json() as { status?: string, error?: string }
        buildStatus = b.status ?? 'unknown'
        if (buildStatus === 'failed' || buildStatus === 'error') {
          reasons.push(`Weekly planet build reported failure: ${b.error ?? buildStatus}`)
          status = 'failed'
        }
      }
      else {
        buildStatus = `http_${res.status}`
        reasons.push(`Build status endpoint returned HTTP ${res.status}`)
        if (status === 'ok') status = 'degraded'
      }
    }
    catch (error) {
      buildStatus = 'unreachable'
      reasons.push(`Build status unreachable: ${error instanceof Error ? error.message : String(error)}`)
      if (status === 'ok') status = 'degraded'
    }
  }

  const reason = reasons.length ? reasons.join('; ') : 'All tile freshness and sample checks passed'

  // 4. Compare against previous check to raise/clear alerts on transitions
  const allPrev = await TileHealthCheck.all()
  const prev = allPrev.length ? allPrev.sort((a, b) => Number(b.id) - Number(a.id))[0] : undefined
  const wasUnhealthy = Boolean(prev && prev.status !== 'ok')
  let alertState: 'none' | 'raised' | 'cleared' = 'none'
  if (status !== 'ok' && !wasUnhealthy) {
    alertState = 'raised'
    await options.onAlert?.({ kind: 'raised', status, reason })
    log.warn(`[tiles/freshness] alert raised (${status}): ${reason}`)
  }
  else if (status === 'ok' && wasUnhealthy) {
    alertState = 'cleared'
    await options.onAlert?.({ kind: 'cleared', status, reason })
    log.info('[tiles/freshness] alert cleared: tile freshness recovered')
  }

  const row = await TileHealthCheck.create({
    status,
    planetDate: planetDate ?? undefined,
    ageDays: ageDays ?? undefined,
    tilejsonOk,
    layersOk,
    lowZoomBytes,
    highZoomBytes,
    buildStatus: buildStatus ?? undefined,
    reason,
    alertState,
  })

  return {
    status,
    planetDate,
    ageDays,
    tilejsonOk,
    layersOk,
    lowZoomBytes,
    highZoomBytes,
    buildStatus,
    reason,
    alertState,
    checkId: Number(row.id),
  }
}
