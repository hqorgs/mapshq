/**
 * The website's and the API's memory, as systemd enforces it (#96).
 *
 * Each runs in its own cgroup with the `memoryHigh` that `config/cloud.ts`
 * sets. Past it the kernel does not stop the process: it moves its memory to
 * swap and makes it wait, so `free`, the host alarms and the error log all look
 * normal while pages take seconds. On 24 December 2026 the website needed 472
 * MiB, was allowed 256, and pages timed out for over an hour at a time.
 *
 * So the check counts what a process *needs* (anonymous memory, in RAM or
 * swapped out) against its limit, and the time it spent waiting on memory.
 */

import type { InfrastructureAlert } from '../Notifications/InfrastructureAlert'
import type { AlertStateStore } from '../Ops/alertState'
import type { MemoryAlertSeverity, TypesenseCgroupReading } from './typesenseMemory'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cachedAlertState } from '../Ops/alertState'
import { DEFAULT_STALL_CRITICAL_PERCENT, DEFAULT_STALL_WARN_PERCENT, readTypesenseCgroup } from './typesenseMemory'

/** The sites `config/cloud.ts` gives a `memoryHigh`, by unit name. */
export const SITES = ['main', 'api'] as const
export type SiteName = typeof SITES[number]

const SYSTEM_SLICE = '/sys/fs/cgroup/system.slice'

/** Percent of `memoryHigh` a site needs: close to its limit, and past it, where it swaps. */
export const NEED_WARN_PERCENT = 85
export const NEED_CRITICAL_PERCENT = 100

export interface SiteMemoryReading extends TypesenseCgroupReading {
  site: SiteName
  swapBytes: number
}

export interface SiteMemoryEvaluation {
  site: SiteName
  severity: MemoryAlertSeverity
  /** Anonymous memory in RAM and in swap. */
  neededMiB: number
  swappedMiB: number
  limitMiB: number | null
  percentNeeded: number | null
  stalledPercent: number
  reasons: string[]
}

/**
 * One reading per running release of each site: during a deploy the old and the
 * new release run side by side. A template unit (`mapshq-main@<release>`) lives
 * in a slice systemd names with an escaped dash. Empty where none runs here.
 */
export function readSiteMemory(slice = SYSTEM_SLICE): SiteMemoryReading[] {
  const readings: SiteMemoryReading[] = []
  for (const site of SITES) {
    const dir = join(slice, `system-mapshq\\x2d${site}.slice`)
    if (!existsSync(dir)) continue
    for (const unit of readdirSync(dir)) {
      if (!unit.startsWith(`mapshq-${site}@`) || !unit.endsWith('.service')) continue
      const reading = readTypesenseCgroup(join(dir, unit))
      if (!reading) continue
      let swapBytes = 0
      try { swapBytes = Number(readFileSync(join(dir, unit, 'memory.swap.current'), 'utf8')) || 0 }
      catch {}
      readings.push({ ...reading, site, swapBytes })
    }
  }
  return readings
}

const MiB = 1024 * 1024

export function evaluateSiteMemory(reading: SiteMemoryReading): SiteMemoryEvaluation {
  const needed = reading.anonBytes + reading.swapBytes
  const percentNeeded = reading.limitBytes ? Math.round(needed / reading.limitBytes * 100) : null
  const neededMiB = Math.round(needed / MiB)
  const limitMiB = reading.limitBytes ? Math.round(reading.limitBytes / MiB) : null
  const reasons: string[] = []
  let severity: MemoryAlertSeverity = 'ok'
  if (percentNeeded !== null && percentNeeded >= NEED_WARN_PERCENT) {
    severity = percentNeeded >= NEED_CRITICAL_PERCENT ? 'critical' : 'warning'
    reasons.push(`needs ${neededMiB} MiB, ${percentNeeded}% of its ${limitMiB} MiB memoryHigh`)
  }
  if (reading.stalledPercent >= DEFAULT_STALL_WARN_PERCENT) {
    if (reading.stalledPercent >= DEFAULT_STALL_CRITICAL_PERCENT) severity = 'critical'
    else if (severity === 'ok') severity = 'warning'
    reasons.push(`stalled on memory ${reading.stalledPercent}% of the last five minutes`)
  }
  return { site: reading.site, severity, neededMiB, swappedMiB: Math.round(reading.swapBytes / MiB), limitMiB, percentNeeded, stalledPercent: reading.stalledPercent, reasons }
}

export interface CheckSiteMemoryOptions {
  readings?: SiteMemoryReading[]
  state?: AlertStateStore<Partial<Record<SiteName, MemoryAlertSeverity>>>
  /** How an alert is raised; app/Ops/alerts by default. */
  raise?: (alert: InfrastructureAlert) => Promise<unknown>
}

const RANK = { ok: 0, warning: 1, critical: 2 } as const

/** Scheduled check: one alert per site when its severity changes, the all-clear included. */
export async function checkSiteMemory(options: CheckSiteMemoryOptions = {}): Promise<SiteMemoryEvaluation[]> {
  const worst = new Map<SiteName, SiteMemoryEvaluation>()
  for (const reading of options.readings ?? readSiteMemory()) {
    const evaluation = evaluateSiteMemory(reading)
    const seen = worst.get(evaluation.site)
    if (!seen || RANK[evaluation.severity] > RANK[seen.severity]) worst.set(evaluation.site, evaluation)
  }
  const evaluations = [...worst.values()]
  if (evaluations.length === 0) return evaluations

  const store = options.state ?? cachedAlertState<Partial<Record<SiteName, MemoryAlertSeverity>>>('site-memory')
  const before = await store.read() ?? {}
  await store.write({ ...before, ...Object.fromEntries(evaluations.map(e => [e.site, e.severity])) })

  const changed = evaluations.filter(e => e.severity !== (before[e.site] ?? 'ok'))
  if (changed.length === 0) return evaluations
  const raise = options.raise ?? (await import('../Ops/alerts')).raiseAlert
  for (const evaluation of changed) {
    const ok = evaluation.severity === 'ok'
    await raise({
      source: 'host',
      state: ok ? 'ok' : 'alarm',
      name: `site-memory-${evaluation.site}`,
      title: ok
        ? `mapshq-${evaluation.site} memory back to normal (was ${before[evaluation.site]})`
        : `mapshq-${evaluation.site} memory ${evaluation.severity}: ${evaluation.reasons.join('; ')}`,
      detail: [
        `Needs ${evaluation.neededMiB} MiB, ${evaluation.swappedMiB} MiB of it in swap. Limit: ${evaluation.limitMiB === null ? 'none set' : `${evaluation.limitMiB} MiB`}.`,
        `Stalled on memory: ${evaluation.stalledPercent}% of the last five minutes.`,
      ],
      runbook: 'memory.md#4-the-bun-processes',
      data: { ...evaluation },
    })
  }
  return evaluations
}
