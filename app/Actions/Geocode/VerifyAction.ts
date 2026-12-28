import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { getTraceId } from '@stacksjs/router'
import { parseCountries } from '../../Search/params'
import { filterPermanentVerification, parsePermanentFlag, storableSources } from '../../Search/permanent'
import { suggestConfig, suggestDeps } from '../../Search/runtime'
import { serverTiming } from '../../Search/suggest'
import { assessDeliverability, verifyAddress } from '../../Search/verify'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'

function parseStringField(raw: unknown, name: string, required: boolean, maxLen = 200): string | undefined {
  if (raw === undefined || raw === null) {
    if (required)
      throw new ApiError('unprocessable', `${name} is required`, { param: name })
    return undefined
  }
  if (typeof raw !== 'string')
    throw new ApiError('unprocessable', `${name} must be a string`, { param: name })
  const trimmed = raw.trim()
  if (!trimmed) {
    if (required)
      throw new ApiError('unprocessable', `${name} must not be empty`, { param: name })
    return undefined
  }
  if (trimmed.length > maxLen)
    throw new ApiError('unprocessable', `${name} must be at most ${maxLen} characters`, { param: name })
  return trimmed
}

function parseBboxField(raw: unknown): [number, number, number, number] | undefined {
  if (raw === undefined || raw === null)
    return undefined
  const parts = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',').map(v => v.trim())
      : null
  if (!parts || parts.length !== 4)
    throw invalidParameter('bbox', 'bbox must be [west, south, east, north]')
  const nums = parts.map((v) => {
    if (typeof v === 'number')
      return v
    if (typeof v === 'string' && v.trim() !== '')
      return Number(v.trim())
    return Number.NaN
  })
  if (nums.some(n => !Number.isFinite(n)))
    throw invalidParameter('bbox', 'bbox must be [west, south, east, north]')
  const [w, s, e, n] = nums as [number, number, number, number]
  if (w < -180 || w > 180 || e < -180 || e > 180 || s < -90 || s > 90 || n < -90 || n > 90 || s >= n || w === e)
    throw invalidParameter('bbox', 'bbox coordinates are out of range')
  return [w, s, e, n]
}

/**
 * `POST /v1/verify` (ADR 0004): structured postal address verification.
 *
 * Requires a secret API key with the `verify` scope and counts against the
 * `verify_requests` meter. Answers `{ result: VerifiedAddress | null, attribution }`.
 */
export default new Action({
  name: 'VerifyAction',
  description: 'Verify and normalize a structured postal address',
  method: 'POST',

  responses: {
    200: { description: 'Verified address: `{ result: VerifiedAddress | null, attribution, storage }`' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'unprocessable', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'Server-Timing': { description: 'Duration of each pipeline stage' },
    'X-MapsHQ-Release': { description: 'The data release that answered' },
    'X-MapsHQ-Degraded': { description: '`1` when house numbers could not be resolved and results are street level' },
    'X-MapsHQ-Storage': { description: '`permanent` when results may be stored indefinitely (`permanent=true`), else `temporary` (#144)' },
  },

  async handle(request) {
    try {
      let body: Record<string, unknown>
      try {
        const parsed = await request.json()
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new ApiError('unprocessable', 'Request body must be a JSON object')
        body = parsed as Record<string, unknown>
      }
      catch (err) {
        if (err instanceof ApiError)
          throw err
        throw new ApiError('invalid_parameter', 'Request body must be valid JSON')
      }

      const line = parseStringField(body.line, 'line', true)!
      const unit = parseStringField(body.unit, 'unit', false, 64)
      const city = parseStringField(body.city, 'city', true)!
      const postalCode = parseStringField(body.postalCode ?? body.postal_code, 'postalCode', true)!
      const region = parseStringField(body.region, 'region', false)
      const country = parseStringField(body.country, 'country', false, 64)
      const language = parseStringField(body.language, 'language', false, 35)
      const bbox = parseBboxField(body.bbox)

      let countries: string[] | undefined
      if (body.countries !== undefined) {
        const raw = Array.isArray(body.countries)
          ? body.countries.map(c => String(c)).join(',')
          : typeof body.countries === 'string'
            ? body.countries
            : null
        if (raw === null)
          throw invalidParameter('countries', 'countries must be an array of ISO 3166-1 alpha-2 codes')
        countries = parseCountries(name => (name === 'countries' ? raw : undefined), {
          covered: config.mapshq.countries,
          maxCountries: config.mapshq.params.maxCountries,
        })
      }

      const permanent = Boolean((request as { _permanent?: boolean })._permanent) || parsePermanentFlag(body.permanent)
      const deps = await suggestDeps()
      const verifyInput = {
        line,
        ...(unit ? { unit } : {}),
        city,
        postalCode,
        ...(region ? { region } : {}),
        ...(country ? { country } : {}),
        ...(bbox ? { bbox } : {}),
        ...(countries ? { countries } : {}),
        ...(language ? { language } : {}),
      }
      const outcome = await verifyAddress(verifyInput, deps, suggestConfig())

      const base = permanent
        ? { ...filterPermanentVerification(outcome.result, await storableSources(), deps.attribution), storage: 'permanent' as const }
        : { result: outcome.result, attribution: outcome.attribution, storage: 'temporary' as const }
      const payload = {
        ...base,
        deliverability: assessDeliverability(verifyInput, base.result),
      }

      const headers = new Headers({
        'Content-Type': 'application/json',
        'Server-Timing': serverTiming(outcome.timings),
        'X-MapsHQ-Storage': permanent ? 'permanent' : 'temporary',
        'Cache-Control': 'no-store',
      })
      if (outcome.release)
        headers.set('X-MapsHQ-Release', outcome.release)
      if (outcome.degraded)
        headers.set('X-MapsHQ-Degraded', '1')

      return new Response(JSON.stringify(payload), { status: 200, headers })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
