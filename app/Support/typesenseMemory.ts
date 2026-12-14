/**
 * Typesense memory, as systemd enforces it (#96).
 *
 * Typesense runs in ts-cloud's `ts-cloud-typesense` unit on the host MapsHQ
 * runs on, and the unit's cgroup holds the limits `config/cloud.ts` sets
 * (`memoryHigh`, `memoryMax`). The check reads that cgroup, not a copy of the
 * limits, and watches two things:
 *
 * - **Index memory**: the cgroup's anonymous memory (Typesense's in-memory
 *   index, which it cannot give back) against `memory.high`. Page cache is
 *   left out: the kernel reclaims it cheaply at the limit, so the cgroup sits
 *   at `memory.high` whenever an import has filled the cache, and
 *   `memory.events` `high` climbs, without anything being slow.
 * - **Memory stalls**: the share of the last five minutes Typesense waited on
 *   memory (`memory.pressure`, `some avg300`). This is what makes queries
 *   overrun their deadline, so it is alerted on directly.
 *
 * An alert is raised when the severity changes, not every five minutes; the
 * last severity is kept in the shared cache so a deploy does not repeat it.
 */

import type { InfrastructureAlert } from '../Notifications/InfrastructureAlert'
import type { AlertStateStore } from '../Ops/alertState'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { typesenseMemoryAlertPayload } from '../Notifications/TypesenseMemoryAlert'
import { cachedAlertState } from '../Ops/alertState'

export type MemoryAlertSeverity = 'ok' | 'warning' | 'critical'

/** The ts-cloud Typesense unit's cgroup (cgroup v2). */
export const TYPESENSE_CGROUP = '/sys/fs/cgroup/system.slice/ts-cloud-typesense.service'

export const DEFAULT_WARN_RATIO = 0.8
export const DEFAULT_CRITICAL_RATIO = 0.9
/** Percent of the last five minutes stalled on memory. */
export const DEFAULT_STALL_WARN_PERCENT = 5
export const DEFAULT_STALL_CRITICAL_PERCENT = 20

export interface TypesenseCgroupReading {
  /** Anonymous memory: the index. */
  anonBytes: number
  /** Page cache charged to the unit. */
  fileBytes: number
  /** `memory.high`, or `memory.max` when no high mark is set; null when neither is. */
  limitBytes: number | null
  /** Percent of the last five minutes at least one Typesense thread was stalled on memory. */
  stalledPercent: number
  /** Times the cgroup reached `memory.high` since Typesense started. */
  highEvents: number
}

export interface TypesenseMemoryEvaluation {
  severity: MemoryAlertSeverity
  anonMiB: number
  fileMiB: number
  limitMiB: number | null
  /** Index memory as a percent of the limit; null with no limit. */
  percentUsed: number | null
  stalledPercent: number
  highEvents: number
  /** Which signals are over their thresholds. */
  reasons: string[]
  summary: string
}

function limitValue(text: string | undefined): number | null {
  const value = text?.trim()
  if (!value || value === 'max') return null
  const bytes = Number(value)
  return Number.isFinite(bytes) && bytes > 0 ? bytes : null
}

/** Parse the cgroup's files; exported for tests. */
export function parseTypesenseCgroup(files: { stat: string, high?: string, max?: string, pressure?: string, events?: string }): TypesenseCgroupReading {
  const statField = (name: string): number => Number(new RegExp(`^${name} (\\d+)$`, 'm').exec(files.stat)?.[1] ?? 0)
  const stalled = Number(/^some avg10=[\d.]+ avg60=[\d.]+ avg300=([\d.]+)/m.exec(files.pressure ?? '')?.[1] ?? 0)
  return {
    anonBytes: statField('anon'),
    fileBytes: statField('file'),
    limitBytes: limitValue(files.high) ?? limitValue(files.max),
    stalledPercent: Number.isFinite(stalled) ? stalled : 0,
    highEvents: Number(/^high (\d+)$/m.exec(files.events ?? '')?.[1] ?? 0),
  }
}

/** Read the unit's cgroup; null where Typesense does not run here under ts-cloud. */
export function readTypesenseCgroup(dir = TYPESENSE_CGROUP): TypesenseCgroupReading | null {
  if (!existsSync(join(dir, 'memory.stat'))) return null
  const read = (name: string): string | undefined => {
    try { return readFileSync(join(dir, name), 'utf8') }
    catch { return undefined }
  }
  return parseTypesenseCgroup({
    stat: read('memory.stat') ?? '',
    high: read('memory.high'),
    max: read('memory.max'),
    pressure: read('memory.pressure'),
    events: read('memory.events'),
  })
}

export interface EvaluateOptions {
  /** Overrides the cgroup's limit, to drill the alert. */
  limitBytes?: number
  warnRatio?: number
  criticalRatio?: number
  stallWarnPercent?: number
  stallCriticalPercent?: number
}

const MiB = 1024 * 1024

export function evaluateTypesenseMemory(reading: TypesenseCgroupReading, options: EvaluateOptions = {}): TypesenseMemoryEvaluation {
  const limit = options.limitBytes ?? reading.limitBytes
  const warnRatio = options.warnRatio ?? DEFAULT_WARN_RATIO
  const criticalRatio = options.criticalRatio ?? DEFAULT_CRITICAL_RATIO
  const stallWarn = options.stallWarnPercent ?? DEFAULT_STALL_WARN_PERCENT
  const stallCritical = options.stallCriticalPercent ?? DEFAULT_STALL_CRITICAL_PERCENT

  const ratio = limit ? reading.anonBytes / limit : null
  const percentUsed = ratio === null ? null : Math.round(ratio * 1000) / 10
  const anonMiB = Math.round(reading.anonBytes / MiB)
  const limitMiB = limit ? Math.round(limit / MiB) : null
  const stalled = Math.round(reading.stalledPercent * 100) / 100

  const rank = { ok: 0, warning: 1, critical: 2 } as const
  let severity: MemoryAlertSeverity = 'ok'
  const reasons: string[] = []
  const raise = (level: MemoryAlertSeverity, reason: string): void => {
    reasons.push(reason)
    if (rank[level] > rank[severity]) severity = level
  }
  if (ratio !== null && ratio >= warnRatio)
    raise(ratio >= criticalRatio ? 'critical' : 'warning', `index memory ${anonMiB} MiB is ${percentUsed}% of memoryHigh ${limitMiB} MiB`)
  if (stalled >= stallWarn)
    raise(stalled >= stallCritical ? 'critical' : 'warning', `stalled on memory ${stalled}% of the last five minutes`)

  const usage = limitMiB === null ? `${anonMiB} MiB index, no limit set` : `${anonMiB} / ${limitMiB} MiB index (${percentUsed}%)`
  const summary = severity === 'ok'
    ? `Typesense memory is healthy: ${usage}, stalled ${stalled}% of the last five minutes.`
    : `Typesense memory ${severity}: ${reasons.join('; ')}.`

  return {
    severity,
    anonMiB,
    fileMiB: Math.round(reading.fileBytes / MiB),
    limitMiB,
    percentUsed,
    stalledPercent: stalled,
    highEvents: reading.highEvents,
    reasons,
    summary,
  }
}

export interface RunTypesenseMemoryCheckOptions extends EvaluateOptions {
  reading?: TypesenseCgroupReading | null
  onAlert?: (evaluation: TypesenseMemoryEvaluation, payload: ReturnType<typeof typesenseMemoryAlertPayload>) => void | Promise<void>
  /** Where the last severity is kept; the shared cache by default. */
  state?: AlertStateStore<{ severity: MemoryAlertSeverity }>
  /** How an alert is raised; app/Ops/alerts by default. */
  raise?: (alert: InfrastructureAlert) => Promise<unknown>
}

/**
 * Scheduled check (#96): raises an alert (ops email, Discord, BugHQ) when the
 * severity changes, including the all-clear.
 */
export async function checkTypesenseMemory(options: RunTypesenseMemoryCheckOptions = {}): Promise<TypesenseMemoryEvaluation | null> {
  const reading = options.reading !== undefined ? options.reading : readTypesenseCgroup()
  if (!reading)
    return null

  const evaluation = evaluateTypesenseMemory(reading, options)
  const payload = typesenseMemoryAlertPayload(evaluation)
  if (options.onAlert) {
    if (evaluation.severity !== 'ok') await options.onAlert(evaluation, payload)
    return evaluation
  }

  const store = options.state ?? cachedAlertState<{ severity: MemoryAlertSeverity }>('typesense-memory')
  const previous = (await store.read())?.severity ?? 'ok'
  await store.write({ severity: evaluation.severity })
  if (previous === evaluation.severity)
    return evaluation

  const raise = options.raise ?? (await import('../Ops/alerts')).raiseAlert
  await raise({
    source: 'host',
    state: evaluation.severity === 'ok' ? 'ok' : 'alarm',
    name: 'typesense-memory',
    title: evaluation.severity === 'ok'
      ? `Typesense memory back to normal (was ${previous})`
      : `Typesense memory ${evaluation.severity}: ${evaluation.reasons.join('; ')}`,
    detail: String(payload.body ?? evaluation.summary).split('\n').filter(line => line && !line.startsWith('Runbook:')),
    runbook: 'alerts.md#typesense-memory',
    data: {
      severity: evaluation.severity,
      anonMiB: evaluation.anonMiB,
      fileMiB: evaluation.fileMiB,
      limitMiB: evaluation.limitMiB,
      percentUsed: evaluation.percentUsed,
      stalledPercent: evaluation.stalledPercent,
      highEvents: evaluation.highEvents,
    },
  })
  return evaluation
}
