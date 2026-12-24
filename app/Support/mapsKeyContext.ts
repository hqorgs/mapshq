/**
 * The context a `/v1` action runs with once a key is accepted: the key, its
 * project and team, the team's plan, and whether enumeration tightened the
 * key's limit. Built the same way whether the key came in a request header
 * (app/Middleware/RequireMapsKey.ts) or was chosen in the dashboard playground
 * (app/Middleware/PlaygroundKey.ts), so the limiter, the meter, the actions
 * and the logs cannot tell the two apart except by `source`.
 */

import type { ApiKeyRecord } from '@stacksjs/auth'
import type { MapsEntitlements } from '../Billing/entitlements'
import type { UsageSource } from '../Models/UsageDaily'
import type { EndpointMeter } from '../Billing/meter'
import type { RequestFailure } from './ApiError'
import { noteFirstRequest } from '../Analytics/first-request'
import { entitlementsFor } from '../Billing/entitlements'
import { recordRequest } from '../Billing/request-stats'
import { errorContext as errorTags } from '@stacksjs/error-handling'
import { getTraceId } from '@stacksjs/router'
import { Context } from '@stacksjs/utils'
import { ENDPOINT_METERS } from '../Models/UsageDaily'
import { isKeyThrottled } from '../Security/abuse'
import { isDemoKey } from './demoKey'
import { projectTeamId } from './projects'
import { logRequest, routePath } from './requestLog'
import { teamSuspension } from './suspension'

/** The verified key, its project and team, and the team's plan: for actions, the limiter, metering (#75) and logging. */
export interface MapsKeyContext {
  key: ApiKeyRecord
  projectId: number
  teamId: number
  entitlements: MapsEntitlements
  /** The key's limit is tightened after enumeration was detected (#67, app/Security/abuse.ts). */
  throttled: boolean
  /** Where the request came from: a client of `/v1`, or the dashboard playground (#124). */
  source: UsageSource
  /** The home page's shared demo key (#115, app/Support/demoKey.ts): budgeted per visitor, and its sessions counted. */
  demo?: boolean
}

/** Why a key that verified still cannot be used. */
export type MapsKeyRefusal =
  | { reason: 'no_project' }
  | { reason: 'team_suspended', detail: string }

/**
 * The context for a key that passed verification, or why it cannot serve:
 * its project is gone (a key outlives nothing), or its team is suspended.
 */
export async function buildMapsKeyContext(key: ApiKeyRecord, source: UsageSource): Promise<{ ok: true, context: MapsKeyContext } | { ok: false, refusal: MapsKeyRefusal }> {
  const projectId = Number(key.ownerId)
  const teamId = key.ownerType === 'Project' ? await projectTeamId(projectId) : null
  if (teamId === null)
    return { ok: false, refusal: { reason: 'no_project' } }
  const suspension = await teamSuspension(teamId)
  if (suspension)
    return { ok: false, refusal: { reason: 'team_suspended', detail: suspension.reason } }
  const [entitlements, throttled, demo] = await Promise.all([entitlementsFor(teamId), isKeyThrottled(key.id), isDemoKey(key.id)])
  return { ok: true, context: { key, projectId, teamId, entitlements, throttled, source, ...(demo ? { demo } : {}) } }
}

/** Put an accepted key on the request, where the router's limiter, the meter and the actions read it. */
export function attachMapsKey(request: object, context: MapsKeyContext): void {
  Object.assign(request, {
    _apiKey: context.key,
    _apiKeyOwner: { type: context.key.ownerType, id: context.key.ownerId },
    _maps: context,
  })
  Context.add(errorContext(request as ObservableRequest, context))
  // Indexed in BugHQ, so an account's errors can be listed (app/Admin/customers.ts).
  errorTags.setTags({ team: context.teamId, plan: context.entitlements.plan })
  observeRequest(request as ObservableRequest, context)
}

/**
 * Who made the request, for every log line and error report for the rest of it
 * (#100): the route without the address id after it, the team, project and plan,
 * and the key by its id, never the key itself. The request id travels already,
 * as the report's `trace_id`. The router gives each request its own `Context`,
 * so one request never sees another's, and a job this request dispatches
 * carries the same fields into its own logs and failure report.
 */
export function errorContext(request: { url?: string }, context: MapsKeyContext): Record<string, string | number> {
  let route = ''
  try {
    route = routePath(new URL(request.url ?? '', 'http://localhost'))
  }
  catch {}
  return {
    ...(route ? { route } : {}),
    team_id: context.teamId,
    project_id: context.projectId,
    key_id: context.key.id,
    plan: context.entitlements.plan,
    source: context.source,
  }
}

interface ObservableRequest {
  method?: string
  url?: string
  headers?: Headers
  _requestId?: string
  _middlewareParams?: Record<string, unknown>
  _afterResponse?: Array<(outcome: { status: number, durationMs: number }) => void>
  /** How many results the answer held, set by the action that built it (#102). */
  _resultCount?: number
  /** Why it was refused, set by `problemResponse`. */
  _failure?: RequestFailure
}

/**
 * Count the answer this request gets, whatever it is (#121): a success, the
 * limiter's 429, a quota refusal or an error, with its time and the caller's
 * country, and log it when the request-log rules say so (#102,
 * app/Support/requestLog.ts). Only metered routes (`meter:<endpoint>`) are
 * counted, under the endpoint meter the route names; a request is counted
 * once, whatever it is billed as.
 */
function observeRequest(request: ObservableRequest, context: MapsKeyContext): void {
  const meter = String(request._middlewareParams?.meter ?? '').split(',')[0]!.trim()
  if (!(ENDPOINT_METERS as readonly string[]).includes(meter))
    return
  const endpoint = meter as EndpointMeter
  const country = request.headers?.get?.('cf-ipcountry') ?? null
  const requestId = request._requestId ?? getTraceId() ?? null
  let route = ''
  try {
    route = routePath(new URL(request.url ?? '', 'http://localhost'))
  }
  catch {}
  ;(request._afterResponse ??= []).push(({ status, durationMs }) => {
    recordRequest({
      teamId: context.teamId,
      projectId: context.projectId,
      keyId: context.key.id,
      endpoint,
      status,
      durationMs,
      country,
      source: context.source,
      ...(route ? { route } : {}),
    })
    void noteFirstRequest({ teamId: context.teamId, endpoint, status, source: context.source })
    logRequest({
      requestId,
      method: request.method ?? 'GET',
      url: request.url ?? '',
      status,
      durationMs,
      endpoint,
      teamId: context.teamId,
      projectId: context.projectId,
      keyId: context.key.id,
      source: context.source,
      country,
      results: request._resultCount,
      failure: request._failure,
    })
  })
}
