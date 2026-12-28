import type { Admission } from '@stacksjs/hq/meter'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import type { MapsHqResult } from '../../Search/types'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { nextPeriodStart } from '@stacksjs/hq/meter'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { parseGeoParams } from '../../Search/params'
import { filterPermanentResults, parsePermanentFlag, storableSources } from '../../Search/permanent'
import { asksForPois, effectiveTypes, poiEntitled } from '../../Search/poiAccess'
import { DEFAULT_REVERSE_CONFIG, reverse } from '../../Search/reverse'
import { reverseDeps, suggestConfig, suggestDeps } from '../../Search/runtime'
import { suggest } from '../../Search/suggest'
import { ApiError, invalidParameter, problemResponse, problemResponses, toApiError } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'

interface BulkGeocodeRequest {
  _maps?: MapsKeyContext
  _permanent?: boolean
  _billableQuantity?: number
  _admitQuantity?: (quantity: number) => Promise<Admission>
}

interface BulkGeocodeItemOutcome {
  index: number
  mode: 'search' | 'reverse'
  ok: boolean
  results?: MapsHqResult[]
  precision?: string
  error?: { code: string, detail: string, param?: string }
}

function finiteNumber(raw: unknown): number | null {
  if (typeof raw === 'number')
    return Number.isFinite(raw) ? raw : null
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed)
      return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function listParam(raw: unknown): string | undefined {
  if (Array.isArray(raw))
    return raw.map(v => String(v).trim()).filter(Boolean).join(',') || undefined
  if (typeof raw === 'string' && raw.trim())
    return raw.trim()
  return undefined
}

function proximityParam(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim())
    return raw.trim()
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as { lat?: unknown, lng?: unknown }
    if (obj.lat !== undefined && obj.lng !== undefined)
      return `${obj.lat},${obj.lng}`
  }
  return undefined
}

function bboxParam(raw: unknown): string | undefined {
  if (Array.isArray(raw))
    return raw.map(String).join(',')
  if (typeof raw === 'string' && raw.trim())
    return raw.trim()
  return undefined
}

/**
 * `POST /v1/geocode/bulk`: synchronous micro-batch forward and reverse geocoding
 * for up to `config.mapshq.bulk.maxItems` (50) items in one HTTP round trip.
 *
 * Admits the batch size up front via `_admitQuantity`, returns per-item
 * partial-failure results, and bills only succeeded items.
 */
export default new Action({
  name: 'BulkGeocodeAction',
  description: 'Synchronous micro-batch forward and reverse geocoding (up to 50 items)',
  method: 'POST',

  responses: {
    200: { description: 'Bulk results: `{ results, summary: { total, succeeded, failed }, attribution, storage }`' },
    ...problemResponses('invalid_parameter', 'unprocessable', 'plan_not_entitled', 'quota_exceeded', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const req = request as unknown as BulkGeocodeRequest
      const maps = req._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      let body: Record<string, unknown>
      try {
        const parsed = await request.json()
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new ApiError('unprocessable', 'Request body must be a JSON object')
        body = parsed as Record<string, unknown>
      }
      catch (err) {
        if (err instanceof ApiError) throw err
        throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
      }

      if (!Array.isArray(body.items) || body.items.length === 0)
        throw invalidParameter('items', 'items must be a non-empty array of geocode queries')
      const maxItems = config.mapshq.bulk.maxItems
      if (body.items.length > maxItems)
        throw invalidParameter('items', `items must contain at most ${maxItems} entries; use POST /v1/batch for larger jobs`)

      const permanent = Boolean(req._permanent) || parsePermanentFlag(body.permanent)
      if (permanent && !maps.entitlements.permanentGeocoding) {
        throw new ApiError(
          'plan_not_entitled',
          `The ${maps.entitlements.plan} plan does not include permanent geocoding; upgrade to store results indefinitely`,
          { upgradeUrl: upgradeUrl() },
        )
      }

      const defaultCountries = listParam(body.countries)
      const defaultLanguage = typeof body.language === 'string' && body.language.trim() ? body.language.trim() : undefined
      const defaultLimit = body.limit !== undefined ? String(body.limit) : undefined

      // Check POI entitlement upfront before admitting quota.
      if (config.mapshq.poi.enabled && !poiEntitled(maps.entitlements)) {
        for (const item of body.items) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const obj = item as Record<string, unknown>
            if (asksForPois(listParam(obj.types), listParam(obj.categories))) {
              throw new ApiError(
                'plan_not_entitled',
                `The ${maps.entitlements.plan} plan does not include points of interest; they are available on paid plans`,
                { upgradeUrl: upgradeUrl() },
              )
            }
          }
        }
      }

      if (req._admitQuantity) {
        const admission = await req._admitQuantity(body.items.length)
        if (!admission.accept) {
          const resetAt = nextPeriodStart('month', new Date())!
          const remaining = admission.limit === null ? 0 : Math.max(0, admission.limit - admission.used)
          throw new ApiError(
            'quota_exceeded',
            `This bulk request of ${body.items.length} items exceeds the ${maps.entitlements.plan} plan's ${remaining} remaining allowance this month`,
            {
              upgradeUrl: upgradeUrl(),
              resetAt,
              retryAfter: Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
            },
          )
        }
      }

      const deps = await suggestDeps()
      const revDeps = await reverseDeps()
      const cfg = suggestConfig()
      const storable = permanent ? await storableSources() : null
      const { params: limits, countries: covered, reverse: reverseCfg } = config.mapshq

      const items = body.items
      const results = Array.from<BulkGeocodeItemOutcome>({ length: items.length })
      let succeeded = 0
      const sources = new Set<string>()

      const processItem = async (i: number): Promise<void> => {
        const raw = items[i]
        const item = typeof raw === 'string' ? { q: raw } : (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null)
        if (!item) {
          results[i] = { index: i, mode: 'search', ok: false, error: { code: 'invalid_parameter', detail: 'Item must be a string or JSON object', param: `items[${i}]` } }
          return
        }

        const isReverse = item.lat !== undefined && item.lng !== undefined && item.q === undefined
        try {
          if (isReverse) {
            const lat = finiteNumber(item.lat)
            const lng = finiteNumber(item.lng)
            if (lat === null || lat < -90 || lat > 90)
              throw invalidParameter('lat', 'lat must be a number from -90 to 90')
            if (lng === null || lng < -180 || lng > 180)
              throw invalidParameter('lng', 'lng must be a number from -180 to 180')

            const geo = parseGeoParams(
              (name) => {
                if (name === 'language') return (typeof item.language === 'string' ? item.language : defaultLanguage)
                if (name === 'limit') return item.limit !== undefined ? String(item.limit) : defaultLimit
                if (name === 'types') return listParam(item.types)
                if (name === 'categories') return listParam(item.categories)
                return undefined
              },
              { covered, maxCountries: limits.maxCountries, maxLimit: limits.maxLimit, defaultLimit: limits.defaultLimit, poi: config.mapshq.poi.enabled },
            )
            const radius = item.radius !== undefined ? finiteNumber(item.radius) : reverseCfg.defaultRadiusMeters
            if (radius === null || radius <= 0 || radius > reverseCfg.maxRadiusMeters)
              throw invalidParameter('radius', `radius must be a number from 1 to ${reverseCfg.maxRadiusMeters}`)

            const revOut = await reverse({ lat, lng }, geo.limit, revDeps, {
              ...DEFAULT_REVERSE_CONFIG,
              radiusMeters: radius,
              streetFallbackMeters: reverseCfg.streetFallbackMeters,
              maxMeters: reverseCfg.placeFallbackMeters,
              ...(geo.types ? { types: geo.types } : {}),
              ...(geo.categories ? { categories: geo.categories } : {}),
              ...(geo.language ? { language: geo.language } : {}),
            })
            const itemResults = storable
              ? filterPermanentResults(revOut.results, storable, deps.attribution).results
              : revOut.results
            for (const r of itemResults) {
              if (typeof r.properties?.source === 'string' && r.properties.source)
                sources.add(r.properties.source)
            }
            results[i] = { index: i, mode: 'reverse', ok: true, precision: revOut.precision, results: itemResults }
            succeeded++
          }
          else {
            const q = String(item.q ?? '').trim()
            if (!q)
              throw invalidParameter('q', 'q must be a non-empty string')
            if (q.length > config.mapshq.suggest.maxLength)
              throw invalidParameter('q', `q must be at most ${config.mapshq.suggest.maxLength} characters`)

            const geo = parseGeoParams(
              (name) => {
                if (name === 'countries') return listParam(item.countries) ?? defaultCountries
                if (name === 'language') return typeof item.language === 'string' ? item.language : defaultLanguage
                if (name === 'limit') return item.limit !== undefined ? String(item.limit) : defaultLimit
                if (name === 'proximity') return proximityParam(item.proximity)
                if (name === 'bbox') return bboxParam(item.bbox)
                if (name === 'types') return listParam(item.types)
                if (name === 'categories') return listParam(item.categories)
                return undefined
              },
              { covered, maxCountries: limits.maxCountries, maxLimit: limits.maxLimit, defaultLimit: limits.defaultLimit, poi: config.mapshq.poi.enabled },
            )
            const types = effectiveTypes(geo.types, maps.entitlements)
            if (types) geo.types = types

            const outcome = await suggest({ q, params: geo, complete: true }, deps, cfg)
            const filtered = storable
              ? filterPermanentResults(outcome.body.results, storable, deps.attribution)
              : outcome.body
            for (const r of filtered.results) {
              if (typeof r.properties?.source === 'string' && r.properties.source)
                sources.add(r.properties.source)
            }
            results[i] = { index: i, mode: 'search', ok: true, results: filtered.results }
            succeeded++
          }
        }
        catch (err) {
          const apiErr = toApiError(err)
          results[i] = {
            index: i,
            mode: isReverse ? 'reverse' : 'search',
            ok: false,
            error: { code: apiErr.code, detail: apiErr.message, ...(apiErr.param ? { param: apiErr.param } : {}) },
          }
        }
      }

      const concurrency = Math.max(1, Math.min(items.length, config.mapshq.bulk.concurrency || 8))
      let cursor = 0
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (cursor < items.length) {
          const next = cursor++
          await processItem(next)
        }
      }))

      req._billableQuantity = succeeded
      const payload = {
        results,
        summary: {
          total: body.items.length,
          succeeded,
          failed: body.items.length - succeeded,
        },
        attribution: deps.attribution([...sources]),
        storage: permanent ? 'permanent' : 'temporary',
      }
      return await commitIdempotentResponse(request, new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-MapsHQ-Storage': permanent ? 'permanent' : 'temporary',
          'Cache-Control': 'no-store',
        },
      }))
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
