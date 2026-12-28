import type { Admission } from '@stacksjs/hq/meter'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import type { DeliverabilityReport, VerifiedAddress } from '../../Search/verify'
import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { nextPeriodStart } from '@stacksjs/hq/meter'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import { parseCountries } from '../../Search/params'
import { filterPermanentVerification, parsePermanentFlag, storableSources } from '../../Search/permanent'
import { suggestConfig, suggestDeps } from '../../Search/runtime'
import { assessDeliverability, verifyAddress } from '../../Search/verify'
import { ApiError, invalidParameter, problemResponse, problemResponses, toApiError } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'

interface BulkVerifyRequest {
  _maps?: MapsKeyContext
  _permanent?: boolean
  _billableQuantity?: number
  _admitQuantity?: (quantity: number) => Promise<Admission>
}

interface BulkVerifyItemOutcome {
  index: number
  ok: boolean
  result?: VerifiedAddress | null
  deliverability?: DeliverabilityReport
  error?: { code: string, detail: string, param?: string }
}

function parseField(raw: unknown, name: string, required: boolean, maxLen = 200): string | undefined {
  if (raw === undefined || raw === null) {
    if (required) throw new ApiError('unprocessable', `${name} is required`, { param: name })
    return undefined
  }
  if (typeof raw !== 'string')
    throw new ApiError('unprocessable', `${name} must be a string`, { param: name })
  const trimmed = raw.trim()
  if (!trimmed) {
    if (required) throw new ApiError('unprocessable', `${name} must not be empty`, { param: name })
    return undefined
  }
  if (trimmed.length > maxLen)
    throw new ApiError('unprocessable', `${name} must be at most ${maxLen} characters`, { param: name })
  return trimmed
}

/**
 * `POST /v1/verify/bulk`: synchronous micro-batch structured address verification
 * for up to `config.mapshq.bulk.maxItems` (50) addresses in one HTTP round trip.
 */
export default new Action({
  name: 'BulkVerifyAction',
  description: 'Synchronous micro-batch structured postal address verification (up to 50 items)',
  method: 'POST',

  responses: {
    200: { description: 'Bulk verification results: `{ results, summary: { total, succeeded, failed, matched }, attribution, storage }`' },
    ...problemResponses('invalid_parameter', 'unprocessable', 'plan_not_entitled', 'quota_exceeded', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const req = request as unknown as BulkVerifyRequest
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
        throw invalidParameter('items', 'items must be a non-empty array of addresses to verify')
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

      if (req._admitQuantity) {
        const admission = await req._admitQuantity(body.items.length)
        if (!admission.accept) {
          const resetAt = nextPeriodStart('month', new Date())!
          const remaining = admission.limit === null ? 0 : Math.max(0, admission.limit - admission.used)
          throw new ApiError(
            'quota_exceeded',
            `This bulk verify request of ${body.items.length} items exceeds the ${maps.entitlements.plan} plan's ${remaining} remaining allowance this month`,
            {
              upgradeUrl: upgradeUrl(),
              resetAt,
              retryAfter: Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
            },
          )
        }
      }

      let defaultCountries: string[] | undefined
      if (body.countries !== undefined) {
        const raw = Array.isArray(body.countries) ? body.countries.map(String).join(',') : typeof body.countries === 'string' ? body.countries : null
        if (raw === null)
          throw invalidParameter('countries', 'countries must be an array of ISO 3166-1 alpha-2 codes')
        defaultCountries = parseCountries(name => (name === 'countries' ? raw : undefined), {
          covered: config.mapshq.countries,
          maxCountries: config.mapshq.params.maxCountries,
        })
      }
      const defaultLanguage = typeof body.language === 'string' && body.language.trim() ? body.language.trim().slice(0, 35) : undefined

      const deps = await suggestDeps()
      const cfg = suggestConfig()
      const storable = permanent ? await storableSources() : null

      const items = body.items
      const results = Array.from<BulkVerifyItemOutcome>({ length: items.length })
      let succeeded = 0
      let matched = 0
      const sources = new Set<string>()

      const processItem = async (i: number): Promise<void> => {
        const raw = items[i]
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          results[i] = { index: i, ok: false, error: { code: 'unprocessable', detail: 'Item must be a JSON object', param: `items[${i}]` } }
          return
        }
        const item = raw as Record<string, unknown>
        try {
          const line = parseField(item.line, 'line', true)!
          const unit = parseField(item.unit, 'unit', false, 64)
          const city = parseField(item.city, 'city', true)!
          const postalCode = parseField(item.postalCode ?? item.postal_code, 'postalCode', true)!
          const region = parseField(item.region, 'region', false)
          const country = parseField(item.country, 'country', false, 64)
          const language = parseField(item.language, 'language', false, 35) ?? defaultLanguage

          let countries = defaultCountries
          if (item.countries !== undefined) {
            const rawCountries = Array.isArray(item.countries) ? item.countries.map(String).join(',') : typeof item.countries === 'string' ? item.countries : null
            if (rawCountries === null)
              throw invalidParameter('countries', 'countries must be an array of ISO 3166-1 alpha-2 codes')
            countries = parseCountries(name => (name === 'countries' ? rawCountries : undefined), {
              covered: config.mapshq.countries,
              maxCountries: config.mapshq.params.maxCountries,
            })
          }

          const verifyInput = {
            line,
            ...(unit ? { unit } : {}),
            city,
            postalCode,
            ...(region ? { region } : {}),
            ...(country ? { country } : {}),
            ...(countries ? { countries } : {}),
            ...(language ? { language } : {}),
          }
          const outcome = await verifyAddress(verifyInput, deps, cfg)
          const finalResult = storable
            ? filterPermanentVerification(outcome.result, storable, deps.attribution).result
            : outcome.result
          if (finalResult) {
            matched++
            if (finalResult.source)
              sources.add(finalResult.source)
          }
          results[i] = { index: i, ok: true, result: finalResult, deliverability: assessDeliverability(verifyInput, finalResult) }
          succeeded++
        }
        catch (err) {
          const apiErr = toApiError(err)
          results[i] = {
            index: i,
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
          matched,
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
