/**
 * Service-level objectives and their alerts (#111, docs/operations/slo.md).
 *
 * The SLI is per five-minute window. A window is wholly bad when the API site
 * was not ready or did not answer when `EvaluateSloJob` asked, or when no
 * evaluation was recorded for it at all: the scheduler, and the box it runs
 * on, were not there to look. Otherwise its badness is its share of 5xx
 * answers, once it had `minRequests` (fewer is too little to judge by). The
 * availability of a period is one minus the mean badness of its windows.
 *
 * Burn rate is that badness as a multiple of the error budget: at 1 the
 * budget lasts exactly the month. The alerts follow the multiwindow rule: a
 * fast burn pages when both the last hour and the last five minutes spend at
 * 14.4 times the budget (2% of the month's budget in an hour), a slow burn
 * when both the last six hours and the last 30 minutes spend at 6.
 */

import type { NotificationPayload } from '@stacksjs/notifications'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { checkQueueHealth } from '@stacksjs/queue'
import { flushRequestStats, quantileFromBuckets, windowStart } from '../Billing/request-stats'
import { sendToOps } from '../Data/BuildReport'
import { LATENCY_COLUMNS } from '../Models/RequestStat'
import SloCheck from '../Models/SloCheck'
import { deleted } from '../Support/retention'
import { siteUrl } from '../Support/seo'

export type SloAlertName = 'fast-burn' | 'slow-burn' | 'not-ready' | 'suggest-p95' | 'queue-backlog'

/** `page` is for whoever is on call now; `ticket` waits for working hours (docs/operations/slo.md). */
export interface SloAlert {
  name: SloAlertName
  severity: 'page' | 'ticket'
  detail: string
}

export interface Readiness {
  ready: boolean
  /** The failing readiness probes, or `unreachable` / `timeout` / `http <status>` when the API did not answer usefully. */
  failing: string[]
}

export interface WindowSample {
  windowStart: string
  /** An evaluation was recorded for this window. */
  evaluated: boolean
  ready: boolean
  count: number
  errors: number
}

export interface Latency {
  count: number
  p50Ms: number | null
  p95Ms: number | null
  /** The p95 fell past the last latency bucket (over a second). */
  p95Over: boolean
}

interface SloSettings {
  readinessUrl: string
  readinessTimeoutMs: number
  windowMinutes: number
  availabilityTarget: number
  suggestP95Ms: number
  suggestP50Ms: number
  burn: Record<'fast' | 'slow', { rate: number, longMinutes: number, shortMinutes: number }>
  minRequests: number
  latencyMinutes: number
  latencyMinRequests: number
  queueBacklogMinutes: number
  retentionDays: number
}

const SUGGEST_ROUTE = '/v1/suggest'

export function sloSettings(): SloSettings {
  return config.mapshq.slo as SloSettings
}

/** The share of requests the objective lets fail: 0.005 for 99.5%. */
export function errorBudget(target: number = sloSettings().availabilityTarget): number {
  return Math.max(1e-6, (100 - target) / 100)
}

/* -------------------------------------------------------------------------- */
/* The arithmetic                                                             */
/* -------------------------------------------------------------------------- */

/** How bad a window was, from 0 (all good) to 1 (down or not looked at). */
export function windowBadness(window: WindowSample, minRequests: number): number {
  if (!window.evaluated || !window.ready)
    return 1
  if (window.count < Math.max(1, minRequests))
    return 0
  return Math.min(1, window.errors / window.count)
}

/** The mean badness of some windows; 0 for none. */
export function meanBadness(windows: readonly WindowSample[], minRequests: number): number {
  if (windows.length === 0)
    return 0
  return windows.reduce((sum, w) => sum + windowBadness(w, minRequests), 0) / windows.length
}

/** The rate at which these windows spend the error budget: 1 spends it in exactly the period. */
export function burnRate(windows: readonly WindowSample[], budget: number, minRequests: number): number {
  return meanBadness(windows, minRequests) / budget
}

/** Every window start from `from` to `to`, both included, `minutes` apart. */
export function windowStarts(from: string, to: string, minutes: number): string[] {
  const step = Math.max(1, Math.trunc(minutes)) * 60_000
  const end = Date.parse(`${to}:00Z`)
  const out: string[] = []
  for (let at = Date.parse(`${from}:00Z`); at <= end; at += step)
    out.push(new Date(at).toISOString().slice(0, 16))
  return out
}

/** The window `minutes` before the window `start`, so a span of `minutes` ends with `start`'s window. */
function spanStart(start: string, minutes: number, windowMinutes: number): string {
  const back = Math.max(0, minutes - windowMinutes) * 60_000
  return new Date(Date.parse(`${start}:00Z`) - back).toISOString().slice(0, 16)
}

/* -------------------------------------------------------------------------- */
/* What is measured                                                           */
/* -------------------------------------------------------------------------- */

/** The readiness URL in config, or this site's own when none is set (one process, as in development). */
export function readinessUrl(): string {
  return sloSettings().readinessUrl || `${siteUrl()}/api/health/ready`
}

/** Ask the API site whether it is ready, as StatusHQ does: 200 is ready, 503 names what failed. */
export async function probeReadiness(url: string = readinessUrl(), timeoutMs: number = sloSettings().readinessTimeoutMs, fetcher: typeof fetch = fetch): Promise<Readiness> {
  let response: Response
  try {
    response = await fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(Math.max(100, timeoutMs)) })
  }
  catch (error) {
    const name = (error as { name?: string })?.name
    return { ready: false, failing: [name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable'] }
  }
  if (response.status === 200)
    return { ready: true, failing: [] }
  const body = await response.json().catch(() => null) as { services?: Array<{ name?: string, status?: string }> } | null
  const failing = (body?.services ?? []).filter(s => s?.status === 'failing' && s.name).map(s => String(s.name))
  return { ready: false, failing: failing.length ? failing : [`http ${response.status}`] }
}

/** How long the oldest runnable job has waited, in minutes, from the framework's queue health. */
export async function queueWaitMinutes(): Promise<number> {
  try {
    const health = await checkQueueHealth()
    const oldest = Math.max(0, ...health.queues.map(q => q.oldestJobAge ?? 0))
    return Math.floor(oldest / 60)
  }
  catch (error) {
    log.warn(`[slo] queue health unavailable, backlog not judged: ${(error as Error)?.message ?? error}`)
    return 0
  }
}

/**
 * The windows from `from` to `to` with what was recorded for each. Windows
 * before the first evaluation ever recorded are left out: they predate the
 * SLO, and counting them as unobserved would report an outage that never was.
 */
export async function loadWindows(from: string, to: string): Promise<WindowSample[]> {
  const first = await db.selectFrom('slo_checks').select(['window_start']).orderBy('window_start', 'asc').limit(1).executeTakeFirst() as { window_start?: string } | undefined
  if (!first?.window_start)
    return []
  const start = first.window_start > from ? first.window_start : from
  if (start > to)
    return []

  const checks = await db.selectFrom('slo_checks').select(['window_start', 'ready']).where('window_start', '>=', start).where('window_start', '<=', to).execute() as Array<{ window_start: string, ready: unknown }>
  const requests = await db.selectFrom('request_windows').select(['window_start', 'count', 'errors']).where('window_start', '>=', start).where('window_start', '<=', to).execute() as Array<{ window_start: string, count: unknown, errors: unknown }>

  const ready = new Map(checks.map(c => [c.window_start, c.ready === true || c.ready === 1 || c.ready === '1']))
  const counts = new Map<string, { count: number, errors: number }>()
  for (const row of requests) {
    const at = counts.get(row.window_start) ?? { count: 0, errors: 0 }
    at.count += Number(row.count) || 0
    at.errors += Number(row.errors) || 0
    counts.set(row.window_start, at)
  }
  return windowStarts(start, to, sloSettings().windowMinutes).map(w => ({
    windowStart: w,
    evaluated: ready.has(w),
    ready: ready.get(w) ?? false,
    count: counts.get(w)?.count ?? 0,
    errors: counts.get(w)?.errors ?? 0,
  }))
}

/** `/v1/suggest`'s server-side latency over the windows from `from` to `to`. */
export async function suggestLatency(from: string, to: string): Promise<Latency> {
  const rows = await db.selectFrom('request_windows').select(['count', ...LATENCY_COLUMNS]).where('route', '=', SUGGEST_ROUTE).where('window_start', '>=', from).where('window_start', '<=', to).execute() as Array<Record<string, unknown>>
  const buckets = LATENCY_COLUMNS.map(column => rows.reduce((sum, row) => sum + (Number(row[column]) || 0), 0))
  const count = rows.reduce((sum, row) => sum + (Number(row.count) || 0), 0)
  const p95 = quantileFromBuckets(buckets, 0.95)
  return { count, p50Ms: quantileFromBuckets(buckets, 0.5).ms, p95Ms: p95.ms, p95Over: p95.over }
}

/* -------------------------------------------------------------------------- */
/* Deciding                                                                   */
/* -------------------------------------------------------------------------- */

export interface SloInputs {
  burn: Record<'fast' | 'slow', { long: number, short: number }>
  readiness: Readiness
  /** The evaluation before this one also found the API not ready. */
  previouslyNotReady: boolean
  latency: Latency
  queueWaitMinutes: number
}

const times = (rate: number): string => `${Math.round(rate * 10) / 10}x`

/** The alerts these measurements fire, by the rules in config.mapshq.slo. */
export function decideAlerts(inputs: SloInputs, settings: SloSettings = sloSettings()): SloAlert[] {
  const alerts: SloAlert[] = []
  for (const kind of ['fast', 'slow'] as const) {
    const rule = settings.burn[kind]
    const burn = inputs.burn[kind]
    if (burn.long >= rule.rate && burn.short >= rule.rate) {
      alerts.push({
        name: kind === 'fast' ? 'fast-burn' : 'slow-burn',
        severity: kind === 'fast' ? 'page' : 'ticket',
        detail: `The error budget is burning at ${times(burn.long)} over the last ${rule.longMinutes} minutes and ${times(burn.short)} over the last ${rule.shortMinutes} (alert at ${rule.rate}x, objective ${settings.availabilityTarget}%).`,
      })
    }
  }
  // Two evaluations in a row, so a restart that is over in a minute pages nobody.
  if (!inputs.readiness.ready && inputs.previouslyNotReady) {
    alerts.push({
      name: 'not-ready',
      severity: 'page',
      detail: `The API has not been ready for two evaluations: ${inputs.readiness.failing.join(', ') || 'no reason given'}.`,
    })
  }
  const latency = inputs.latency
  if (latency.count >= settings.latencyMinRequests && latency.p95Ms !== null && (latency.p95Over || latency.p95Ms > settings.suggestP95Ms)) {
    alerts.push({
      name: 'suggest-p95',
      severity: 'ticket',
      detail: `/v1/suggest p95 was ${latency.p95Over ? 'over 1000' : latency.p95Ms} ms over the last ${settings.latencyMinutes} minutes (${latency.count} requests; objective ${settings.suggestP95Ms} ms).`,
    })
  }
  if (inputs.queueWaitMinutes > settings.queueBacklogMinutes) {
    alerts.push({
      name: 'queue-backlog',
      severity: 'ticket',
      detail: `The oldest runnable job has waited ${inputs.queueWaitMinutes} minutes (alert after ${settings.queueBacklogMinutes}).`,
    })
  }
  return alerts
}

const TITLES: Record<SloAlertName, string> = {
  'fast-burn': 'error budget burning fast',
  'slow-burn': 'error budget burning slowly',
  'not-ready': 'API not ready',
  'suggest-p95': 'suggest latency over objective',
  'queue-backlog': 'queue backlog',
}

const RUNBOOKS: Record<SloAlertName, string> = {
  'fast-burn': 'docs/runbooks/restart.md, then docs/runbooks/rollback.md',
  'slow-burn': 'docs/operations/slo.md',
  'not-ready': 'docs/runbooks/restart.md',
  'suggest-p95': 'docs/runbooks/memory.md',
  'queue-backlog': 'docs/runbooks/traffic.md (payment webhook backlog)',
}

/** The mail for an alert that started firing, or one that stopped. */
export function sloAlertMail(alert: SloAlert, state: 'raised' | 'resolved'): NotificationPayload {
  const title = TITLES[alert.name]
  return state === 'raised'
    ? {
        subject: `[${alert.severity}] MapsHQ: ${title}`,
        body: [alert.detail, `Readiness now: ${siteUrl()}/api/health/ready`, `Runbook: ${RUNBOOKS[alert.name]}`].join('\n\n'),
        data: { ...alert, state },
      }
    : {
        subject: `MapsHQ: ${title} resolved`,
        body: `The ${title} alert stopped firing at the latest SLO evaluation.`,
        data: { ...alert, state },
      }
}

/* -------------------------------------------------------------------------- */
/* The evaluation                                                             */
/* -------------------------------------------------------------------------- */

export interface SloEvaluation {
  windowStart: string
  readiness: Readiness
  queueWaitMinutes: number
  burn: SloInputs['burn']
  latency: Latency
  firing: SloAlert[]
  raised: SloAlert[]
  resolved: SloAlert[]
}

export interface EvaluateOptions {
  now?: Date
  probe?: () => Promise<Readiness>
  queueWait?: () => Promise<number>
  /** Deliver alert mail (default: to the ops address, `sendToOps`). */
  deliver?: (payload: NotificationPayload) => Promise<unknown>
}

function names(list: string | null | undefined): string[] {
  return String(list ?? '').split(',').map(s => s.trim()).filter(Boolean)
}

/**
 * One evaluation: record the window's readiness, compute the burn rates and
 * latency, and mail each alert once when it starts and once when it stops.
 */
export async function evaluateSlo(options: EvaluateOptions = {}): Promise<SloEvaluation> {
  const settings = sloSettings()
  const now = options.now ?? new Date()
  const start = windowStart(now, settings.windowMinutes)
  const deliver = options.deliver ?? sendToOps

  // This process's own answers count too: write what it has buffered first.
  await flushRequestStats()
  const [readiness, wait] = await Promise.all([
    (options.probe ?? (() => probeReadiness()))(),
    (options.queueWait ?? queueWaitMinutes)(),
  ])

  const previous = await db.selectFrom('slo_checks').select(['window_start', 'ready', 'firing']).where('window_start', '<', start).orderBy('window_start', 'desc').limit(1).executeTakeFirst() as { window_start: string, ready: unknown, firing: string | null } | undefined
  const existing = await SloCheck.where('window_start', start).first()
  const fields = { ready: readiness.ready, failing: readiness.failing.join(', ').slice(0, 500), queueWaitMinutes: wait }
  if (existing)
    await SloCheck.where('id', existing.id).update(fields)
  else
    await SloCheck.create({ windowStart: start, ...fields })

  // Requests are judged over windows that have closed: the one that opened
  // with this evaluation has barely any yet. Readiness is judged now.
  const closed = new Date(Date.parse(`${start}:00Z`) - settings.windowMinutes * 60_000).toISOString().slice(0, 16)
  const budget = errorBudget(settings.availabilityTarget)
  const burnOver = async (minutes: number): Promise<number> => burnRate(await loadWindows(spanStart(closed, minutes, settings.windowMinutes), closed), budget, settings.minRequests)
  const burn = {
    fast: { long: await burnOver(settings.burn.fast.longMinutes), short: await burnOver(settings.burn.fast.shortMinutes) },
    slow: { long: await burnOver(settings.burn.slow.longMinutes), short: await burnOver(settings.burn.slow.shortMinutes) },
  }
  const latency = await suggestLatency(spanStart(closed, settings.latencyMinutes, settings.windowMinutes), closed)
  const previouslyNotReady = Boolean(previous) && !(previous!.ready === true || previous!.ready === 1 || previous!.ready === '1')

  const firing = decideAlerts({ burn, readiness, previouslyNotReady, latency, queueWaitMinutes: wait }, settings)
  const wasFiring = new Set(names(existing?.firing ?? previous?.firing))
  const raised = firing.filter(a => !wasFiring.has(a.name))
  const firingNow = new Set(firing.map(a => a.name))
  const resolved = [...wasFiring].filter(n => !firingNow.has(n as SloAlertName)).map(n => ({ name: n as SloAlertName, severity: 'ticket' as const, detail: '' }))

  await SloCheck.where('window_start', start).update({ firing: firing.map(a => a.name).join(',') })

  for (const alert of raised) {
    log.warn(`[slo] ${alert.name}: ${alert.detail}`)
    await deliver(sloAlertMail(alert, 'raised'))
  }
  for (const alert of resolved) {
    log.info(`[slo] ${alert.name} resolved`)
    await deliver(sloAlertMail(alert, 'resolved'))
  }

  return { windowStart: start, readiness, queueWaitMinutes: wait, burn, latency, firing, raised, resolved }
}

/* -------------------------------------------------------------------------- */
/* A month                                                                    */
/* -------------------------------------------------------------------------- */

export interface MonthlySlo {
  month: string
  /** Percent, or null when nothing was measured in the month. */
  availability: number | null
  windows: number
  badWindows: number
  suggest: Latency
}

/** Availability and suggest latency for a calendar month (`YYYY-MM`, UTC), up to the last closed window for the current one. */
export async function monthlySlo(month: string, now: Date = new Date()): Promise<MonthlySlo> {
  const settings = sloSettings()
  const from = `${month}-01T00:00`
  const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1))
  const lastOfMonth = windowStart(new Date(next.getTime() - 60_000), settings.windowMinutes)
  // Up to the last window that has closed: the one in progress is still counting.
  const lastClosed = windowStart(new Date(now.getTime() - settings.windowMinutes * 60_000), settings.windowMinutes)
  const to = lastOfMonth < lastClosed ? lastOfMonth : lastClosed
  const windows = await loadWindows(from, to)
  const suggest = await suggestLatency(from, to)
  if (windows.length === 0)
    return { month, availability: null, windows: 0, badWindows: 0, suggest }
  const badness = meanBadness(windows, settings.minRequests)
  return {
    month,
    availability: Math.round((1 - badness) * 100_000) / 1000,
    windows: windows.length,
    badWindows: windows.filter(w => windowBadness(w, settings.minRequests) >= 1).length,
    suggest,
  }
}

/** Delete request windows and SLO checks older than `retentionDays`. */
export async function pruneSloData(now: Date = new Date()): Promise<number> {
  const cutoff = windowStart(new Date(now.getTime() - sloSettings().retentionDays * 86_400_000), sloSettings().windowMinutes)
  const windows = await db.deleteFrom('request_windows').where('window_start', '<', cutoff).executeTakeFirst()
  const checks = await db.deleteFrom('slo_checks').where('window_start', '<', cutoff).executeTakeFirst()
  return deleted(windows) + deleted(checks)
}
