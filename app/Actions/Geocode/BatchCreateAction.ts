import type { Admission } from '@stacksjs/hq/meter'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { Action } from '@stacksjs/actions/runtime'
import { apiKeyHasScopes } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { dayPeriod, nextPeriodStart } from '@stacksjs/hq/meter'
import { getTraceId } from '@stacksjs/router'
import { upgradeUrl } from '../../Billing/policy'
import type { BatchMode, BatchNotify } from '../../Search/batch'
import { activeBatchCount, assertVerifiableRows, batchMaxRows, createBatchJob, normalizeBatchRow, parseBatchCsv, parseBatchMode, parseBatchNotify, projectBatchNotify } from '../../Search/batch'
import { parseCountries } from '../../Search/params'
import { parsePermanentFlag } from '../../Search/permanent'
import { ApiError, invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { commitIdempotentResponse } from '../../Support/idempotency'

interface BatchRequest {
  _maps?: MapsKeyContext
  _permanent?: boolean
  _billableQuantity?: number
  /** Set by app/Middleware/MeterUsage.ts for a billed key. */
  _admitQuantity?: (quantity: number) => Promise<Admission>
}

/**
 * `POST /v1/batch` (ADR 0004, #142): submit up to 100,000 rows for
 * asynchronous batch geocoding as JSON or `text/csv`.
 *
 * Requires a secret API key with the `batch` scope; `mode: "verify"`, which
 * checks each row like `POST /v1/verify`, needs the `verify` scope too. Every row is metered
 * under `batch_rows` (the `requests` billing meter) and admitted before the
 * job is accepted, all or none: a Free team whose remaining allowance is
 * smaller than the batch is refused with 429 and nothing is counted. A team
 * may have `batch.maxActivePerTeam` jobs queued or running at once.
 *
 * There is no per-request callback address: the team's webhook endpoints
 * subscribed to `batch.completed` and `batch.failed` hear about the job.
 */
export default new Action({
  name: 'BatchCreateAction',
  description: 'Submit a batch geocoding job (up to 100,000 rows)',
  method: 'POST',

  responses: {
    202: { description: 'Batch job accepted: `{ id, mode, status, rows, processed, result_url, storage }`' },
    ...problemResponses('invalid_parameter', 'plan_not_entitled', 'unprocessable', 'scope_not_allowed', 'rate_limited', 'quota_exceeded', 'unavailable', 'internal_error'),
  },

  async handle(request) {
    try {
      const req = request as unknown as BatchRequest
      const maps = req._maps
      if (!maps)
        throw new ApiError('missing_key', 'API key required')

      const contentType = (request.headers.get('content-type') ?? '').toLowerCase()
      let rows
      let countries: string[] | undefined
      let language: string | undefined
      let notify: BatchNotify
      let mode: BatchMode
      let permanent = Boolean(req._permanent)
      const defaults = await projectBatchNotify(maps.projectId)

      if (contentType.includes('text/csv')) {
        const reqAny = request as unknown as { _rawBody?: string, text?: () => Promise<string>, raw?: Request, body?: unknown }
        const text = typeof reqAny._rawBody === 'string'
          ? reqAny._rawBody
          : typeof reqAny.text === 'function'
            ? await reqAny.text()
            : reqAny.raw && typeof reqAny.raw.text === 'function'
              ? await reqAny.raw.text()
              : typeof reqAny.body === 'string'
                ? reqAny.body
                : ''
        rows = parseBatchCsv(text)
        mode = parseBatchMode(request.get('mode'))
        // A CSV body has no room for options: `notify_email` and `notify_webhook` ride in the query.
        const flag = (name: 'email' | 'webhook'): boolean | undefined => {
          const raw = request.get(`notify_${name}`)
          if (raw === undefined || raw === null || raw === '')
            return undefined
          if (raw === 'true' || raw === true)
            return true
          if (raw === 'false' || raw === false)
            return false
          throw invalidParameter(`notify_${name}`, `notify_${name} must be true or false`)
        }
        const email = flag('email')
        const webhook = flag('webhook')
        notify = parseBatchNotify({ ...(email !== undefined ? { email } : {}), ...(webhook !== undefined ? { webhook } : {}) }, defaults)
        const rawCountries = request.get('countries')
        if (rawCountries) {
          countries = parseCountries(name => (name === 'countries' ? String(rawCountries) : undefined), {
            covered: config.mapshq.countries,
            maxCountries: config.mapshq.params.maxCountries,
          })
        }
        const rawLang = request.get('language')
        if (typeof rawLang === 'string' && rawLang.trim())
          language = rawLang.trim().slice(0, 35)
        if (request.get('webhook_url') !== undefined)
          throw webhookUrlRefused()
      }
      else {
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

        if (body.webhook_url !== undefined)
          throw webhookUrlRefused()
        if (!Array.isArray(body.rows) || body.rows.length === 0)
          throw new ApiError('unprocessable', 'rows must be a non-empty array', { param: 'rows' })
        const maxRows = batchMaxRows()
        if (body.rows.length > maxRows)
          throw new ApiError('unprocessable', `Batch cannot exceed ${maxRows} rows`, { param: 'rows' })
        rows = body.rows.map((r, i) => normalizeBatchRow(r, i))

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
        if (typeof body.language === 'string' && body.language.trim())
          language = body.language.trim().slice(0, 35)
        notify = parseBatchNotify(body.notify, defaults)
        mode = parseBatchMode(body.mode)
        if (body.permanent !== undefined)
          permanent = parsePermanentFlag(body.permanent)
      }

      if (permanent && !maps.entitlements.permanentGeocoding) {
        throw new ApiError(
          'plan_not_entitled',
          `The ${maps.entitlements.plan} plan does not include permanent geocoding; upgrade to store results indefinitely`,
          { upgradeUrl: upgradeUrl() },
        )
      }

      // Verifying in bulk is still verifying: a key that may not call POST /v1/verify may not do it by the thousand.
      if (mode === 'verify') {
        if (!apiKeyHasScopes(maps.key, ['verify']))
          throw new ApiError('scope_not_allowed', 'mode "verify" needs a key with the verify scope as well as batch', { param: 'mode' })
        // Before anything is admitted or counted.
        assertVerifiableRows(rows)
      }

      const maxActive = Number(config.mapshq.batch.maxActivePerTeam || 3)
      if (await activeBatchCount(maps.teamId) >= maxActive)
        throw new ApiError('rate_limited', `A team may have ${maxActive} batch jobs queued or running at once; wait for one to finish or cancel one`, { retryAfter: 60 })

      // Every row, admitted before the job exists: all of them or none.
      const admission = req._admitQuantity ? await req._admitQuantity(rows.length) : null
      if (admission && !admission.accept) {
        const resetAt = nextPeriodStart('month', new Date())!
        const remaining = admission.limit === null ? 0 : Math.max(0, admission.limit - admission.used)
        throw new ApiError('quota_exceeded', `This batch of ${rows.length} rows is more than the ${maps.entitlements.plan} plan's ${remaining} requests left this month; upgrade, send fewer rows, or wait until ${resetAt.toISOString().slice(0, 10)}`, {
          upgradeUrl: upgradeUrl(),
          resetAt,
          retryAfter: Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
        })
      }

      const job = await createBatchJob({
        teamId: maps.teamId,
        projectId: maps.projectId,
        rows,
        mode,
        permanent,
        ...(countries ? { countries } : {}),
        ...(language ? { language } : {}),
        billing: { apiKeyId: maps.key.id, admission, billedDay: dayPeriod() },
        notify,
      })

      req._billableQuantity = rows.length
      return await commitIdempotentResponse(request, new Response(JSON.stringify({ ...job, storage: permanent ? 'permanent' : 'temporary' }), {
        status: 202,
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

/** `webhook_url` was a per-request callback; completion now goes to the team's signed endpoints. */
function webhookUrlRefused(): ApiError {
  return invalidParameter('webhook_url', 'webhook_url is not accepted: register a webhook endpoint for batch.completed and batch.failed (dashboard, or POST /api/webhooks) and every batch is reported to it, signed')
}
