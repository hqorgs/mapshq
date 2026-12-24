/**
 * Request logs (#102): one structured line per `/v1` answer, shipped to LogHQ
 * on the `mapshq` channel (config/logging.ts), documented field by field in
 * docs/operations/logging.md.
 *
 * Which answers are logged: every error (400 and up, but 429), every answer
 * slower than `config.mapshq.logging.slowMs`, and one in `1 / sampleRate` of
 * the rest, the limiter's 429s among them. Every answer of a team staff put on
 * `debug-query-logging` is logged too, with the query as typed; any other line
 * carries the query only as `redactQuery`'s keyed hash, length and token shape
 * (#112), never the text. A process sends at most `maxPerMinute` lines a
 * minute; past that, lines are counted as dropped and the count is logged
 * once the minute is over, so a flood costs the log plan nothing.
 *
 * The decision comes first and costs a comparison and a random number; a line
 * is built only when it will be sent, so the request path pays nothing for the
 * lines it does not log.
 */

import type { EndpointMeter } from '../Billing/meter'
import type { UsageSource } from '../Models/UsageDaily'
import type { RequestFailure } from './ApiError'
import { config } from '@stacksjs/config'
import { Feature } from '@stacksjs/feature-flags'
import { log, withLogContext } from '@stacksjs/logging'
import { redactQuery } from './privacy'
import { teamScope } from './features'

/** One answered `/v1` request, as the key context saw it. */
export interface AnsweredRequest {
  requestId: string | null
  method: string
  /** The request URL: the path and the `q` parameter are read from it. */
  url: string
  status: number
  durationMs: number
  endpoint: EndpointMeter
  teamId: number
  projectId: number
  keyId: number
  source: UsageSource
  /** `CF-IPCountry`, as sent. */
  country: string | null
  /** How many results the answer held, when the action said. */
  results?: number
  /** Why it was refused, when it was. */
  failure?: RequestFailure
}

/** Why a line was logged: a query of the logs can tell a sample from a fault. */
export type LogReason = 'error' | 'slow' | 'sampled' | 'debug'

export interface RequestLogLine {
  request_id: string | null
  method: string
  /** The route, with any id after it left out: `/v1/retrieve`, never the address id. */
  path: string
  endpoint: EndpointMeter
  status: number
  duration_ms: number
  team_id: number
  project_id: number
  key_id: number
  source: UsageSource
  country: string | null
  results: number | null
  /** The catalogue's code of a refusal; for a 5xx also the caller's sentence and what was behind it. */
  error_code?: string
  error_detail?: string
  error_cause?: string
  /** Why this line, and the share of such answers that are logged (1 for errors, slow and debug). */
  reason: LogReason
  sample_rate: number
  /** The query as `redactQuery` keeps it: a keyed hash to group repeats, its length, one class per token. */
  query_hash: string | null
  query_length: number | null
  query_shape: string | null
  /** The query as typed: only while the team is on `debug-query-logging`. */
  debug_query?: string
}

function settings(): { sampleRate: number, slowMs: number, maxPerMinute: number } {
  const c = config.mapshq.logging
  return {
    sampleRate: Math.min(1, Math.max(0, Number(c.sampleRate))),
    slowMs: Number.isFinite(Number(c.slowMs)) ? Number(c.slowMs) : 60,
    maxPerMinute: Math.max(0, Math.trunc(Number(c.maxPerMinute))),
  }
}

/** Whether an answer is logged, and why; `null` when it is not. Debug teams are decided by the caller. */
export function logDecision(status: number, durationMs: number, random: number = Math.random()): { reason: LogReason, rate: number } | null {
  const { sampleRate, slowMs } = settings()
  if (status >= 400 && status !== 429)
    return { reason: 'error', rate: 1 }
  if (durationMs > slowMs)
    return { reason: 'slow', rate: 1 }
  return random < sampleRate ? { reason: 'sampled', rate: sampleRate } : null
}

/* -------------------------------------------------------------------------- */
/* The per-team debug flag, read at most every DEBUG_TTL_MS per team          */
/* -------------------------------------------------------------------------- */

const DEBUG_TTL_MS = 30_000
const debugTeams = new Map<number, { on: boolean, until: number }>()

/** Whether the team is on `debug-query-logging`: the flag, cached for 30 seconds so the request path does not read it every time. */
export async function debugLogging(teamId: number, now: number = Date.now()): Promise<boolean> {
  const cached = debugTeams.get(teamId)
  if (cached && cached.until > now)
    return cached.on
  let on = false
  try {
    on = await Feature.active('debug-query-logging', teamScope(teamId))
  }
  catch {
    // An unreadable flag logs as a team without it: no query text.
  }
  if (debugTeams.size > 10_000)
    debugTeams.clear()
  debugTeams.set(teamId, { on, until: now + DEBUG_TTL_MS })
  return on
}

/* -------------------------------------------------------------------------- */
/* The per-process budget                                                     */
/* -------------------------------------------------------------------------- */

let minute = 0
let sentThisMinute = 0
let droppedThisMinute = 0
let droppedTotal = 0
let sentTotal = 0

/** Lines sent and dropped by this process since it started (or `resetRequestLog`). */
export function requestLogCounters(): { sent: number, dropped: number } {
  return { sent: sentTotal, dropped: droppedTotal }
}

function admitLine(now: number): boolean {
  const current = Math.floor(now / 60_000)
  if (current !== minute) {
    if (droppedThisMinute > 0)
      void log.warn(`[request-log] dropped ${droppedThisMinute} request line(s) past the ${settings().maxPerMinute} a minute budget`, { dropped: droppedThisMinute })
    minute = current
    sentThisMinute = 0
    droppedThisMinute = 0
  }
  if (sentThisMinute >= settings().maxPerMinute) {
    droppedThisMinute++
    droppedTotal++
    return false
  }
  sentThisMinute++
  sentTotal++
  return true
}

/** Forget the budget, the counters and the cached debug flags (tests). */
export function resetRequestLog(): void {
  minute = 0
  sentThisMinute = 0
  droppedThisMinute = 0
  droppedTotal = 0
  sentTotal = 0
  debugTeams.clear()
}

/* -------------------------------------------------------------------------- */
/* Building and sending a line                                                */
/* -------------------------------------------------------------------------- */

/** `/v1/<endpoint>` and nothing after it: a retrieve's id names an address. */
export function routePath(url: URL): string {
  return url.pathname.split('/').slice(0, 3).join('/') || '/'
}

/** The line for an answer: the query redacted unless `debug`. */
export function requestLogLine(answer: AnsweredRequest, reason: LogReason, rate: number, debug: boolean): RequestLogLine {
  let url: URL | null = null
  try {
    url = new URL(answer.url, 'http://localhost')
  }
  catch {}
  const q = url?.searchParams.get('q')?.trim() || null
  const key = String(config.mapshq.privacy.queryHashKey ?? '')
  const redacted = q && key ? redactQuery(q, key) : null
  return {
    request_id: answer.requestId,
    method: answer.method.toUpperCase(),
    path: url ? routePath(url) : '',
    endpoint: answer.endpoint,
    status: answer.status,
    duration_ms: Math.round(answer.durationMs * 10) / 10,
    team_id: answer.teamId,
    project_id: answer.projectId,
    key_id: answer.keyId,
    source: answer.source,
    country: answer.country && /^[A-Z]{2}$/i.test(answer.country) ? answer.country.toUpperCase() : null,
    results: answer.results ?? null,
    ...(answer.failure ? { error_code: answer.failure.code } : {}),
    ...(answer.failure?.detail ? { error_detail: answer.failure.detail } : {}),
    ...(answer.failure?.cause ? { error_cause: answer.failure.cause } : {}),
    reason,
    sample_rate: rate,
    query_hash: redacted?.hash ?? null,
    query_length: q ? (redacted?.length ?? [...q].length) : null,
    query_shape: redacted?.shape ?? null,
    ...(debug && q ? { debug_query: q } : {}),
  }
}

/**
 * The message of a line: readable on its own, and naming the team and key so
 * staff who search the logs by request id see the account at once (#127).
 */
export function requestLogMessage(line: RequestLogLine): string {
  return `${line.method} ${line.path} ${line.status} in ${line.duration_ms} ms (team ${line.team_id}, key ${line.key_id})`
}

function writeLine(answer: AnsweredRequest, reason: LogReason, rate: number, debug: boolean): void {
  try {
    const line = requestLogLine(answer, reason, rate, debug)
    const message = requestLogMessage(line)
    const fields = { ...line }
    // The request's id as the line's own (LogHQ's `request` filter), whatever context this runs in.
    void withLogContext(answer.requestId ? { requestId: answer.requestId } : {}, () => line.status >= 500
      ? log.error(message, undefined, fields)
      : reason === 'error' || reason === 'slow'
        ? log.warn(message, fields)
        : log.info(message, fields)).catch(() => {})
  }
  catch {
    // Logging must never fail anything.
  }
}

function decide(answer: AnsweredRequest, debug: boolean, now: number): void {
  const decided = debug ? { reason: 'debug' as const, rate: 1 } : logDecision(answer.status, answer.durationMs)
  if (!decided || !admitLine(now))
    return
  // The router calls this just before it hands the answer back: the line is
  // built and written on a later turn of the event loop, once the answer is out.
  setImmediate(() => writeLine(answer, decided.reason, decided.rate, debug))
}

/**
 * Log an answered request, if the rules above say so. Never throws and never
 * delays the answer: deciding costs a cached flag lookup and a comparison, and
 * a line that is logged is written after the answer has gone.
 */
export function logRequest(answer: AnsweredRequest, now: number = Date.now()): void {
  const cached = debugTeams.get(answer.teamId)
  if (cached && cached.until > now) {
    decide(answer, cached.on, now)
    return
  }
  debugLogging(answer.teamId, now).then(debug => decide(answer, debug, now), () => {})
}
