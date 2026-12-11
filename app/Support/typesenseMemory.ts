/**
 * Typesense resident memory budget monitor (#96).
 *
 * Compares Typesense resident memory (`typesense_memory_active_bytes` /
 * `system_memory_used_bytes`) against the 3.0 GiB budget from ADR 0001 and
 * `config/cloud.ts` (before systemd's 3.3 GiB `memoryHigh` / 3.8 GiB
 * `memoryMax`), raising alerts via CommsHQ email and BugHQ before the process
 * hits its ceiling.
 */

import { streetIndex } from '../Search/engine'
import { typesenseMemoryAlertPayload } from '../Notifications/TypesenseMemoryAlert'

export type MemoryAlertSeverity = 'ok' | 'warning' | 'critical'

export interface TypesenseMemoryEvaluation {
  severity: MemoryAlertSeverity
  residentBytes: number
  residentMiB: number
  budgetBytes: number
  budgetMiB: number
  ratio: number
  percentUsed: number
  summary: string
}

/** 3.0 GiB budget from ADR 0001 / config/cloud.ts (systemd memoryHigh is 3.3 GiB). */
export const DEFAULT_TYPESENSE_BUDGET_BYTES = 3 * 1024 * 1024 * 1024
export const DEFAULT_WARN_RATIO = 0.8
export const DEFAULT_CRITICAL_RATIO = 0.9

/** Evaluates Typesense resident size against its memory budget. */
export function evaluateTypesenseMemory(input: {
  residentBytes: number
  budgetBytes?: number
  warnRatio?: number
  criticalRatio?: number
}): TypesenseMemoryEvaluation {
  const budgetBytes = Math.max(1, input.budgetBytes ?? DEFAULT_TYPESENSE_BUDGET_BYTES)
  const warnRatio = input.warnRatio ?? DEFAULT_WARN_RATIO
  const criticalRatio = input.criticalRatio ?? DEFAULT_CRITICAL_RATIO
  const residentBytes = Math.max(0, Number.isFinite(input.residentBytes) ? input.residentBytes : 0)
  const ratio = residentBytes / budgetBytes
  const percentUsed = Math.round(ratio * 1000) / 10
  const residentMiB = Math.round(residentBytes / (1024 * 1024))
  const budgetMiB = Math.round(budgetBytes / (1024 * 1024))

  let severity: MemoryAlertSeverity = 'ok'
  if (ratio >= criticalRatio)
    severity = 'critical'
  else if (ratio >= warnRatio)
    severity = 'warning'

  const summary = severity === 'ok'
    ? `Typesense resident memory is healthy (${residentMiB} MiB / ${budgetMiB} MiB, ${percentUsed}%).`
    : `Typesense resident memory ${severity}: ${residentMiB} MiB / ${budgetMiB} MiB (${percentUsed}% of budget).`

  return {
    severity,
    residentBytes,
    residentMiB,
    budgetBytes,
    budgetMiB,
    ratio: Math.round(ratio * 10000) / 10000,
    percentUsed,
    summary,
  }
}

/** Reads Typesense memory bytes from the search-engine driver metrics/stats when available. */
export async function readTypesenseResidentBytes(): Promise<number | null> {
  try {
    const idx = streetIndex() as unknown as {
      driver?: { metrics?: () => Promise<Record<string, unknown>> }
      stats?: () => Promise<Record<string, unknown>>
    }
    if (typeof idx.driver?.metrics === 'function') {
      const m = await idx.driver.metrics()
      const active = Number(m?.typesense_memory_active_bytes ?? m?.memoryBytes ?? m?.residentBytes)
      if (Number.isFinite(active) && active > 0)
        return active
    }
    if (typeof idx.stats === 'function') {
      const s = await idx.stats()
      const bytes = Number(s?.memoryBytes ?? s?.residentBytes)
      if (Number.isFinite(bytes) && bytes > 0)
        return bytes
    }
  }
  catch {
    return null
  }
  return null
}

export interface RunTypesenseMemoryCheckOptions {
  residentBytes?: number | null
  budgetBytes?: number
  warnRatio?: number
  criticalRatio?: number
  onAlert?: (evaluation: TypesenseMemoryEvaluation, payload: ReturnType<typeof typesenseMemoryAlertPayload>) => void | Promise<void>
  /** Where the last severity is kept, so one breach alerts once. */
  statePath?: string
}

/** Record `severity`, answering whether it differs from the last check's. */
async function severityChanged(severity: string, statePath = 'storage/framework/runtime/typesense-memory.json'): Promise<boolean> {
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs')
  const { dirname } = await import('node:path')
  let previous = 'ok'
  try { if (existsSync(statePath)) previous = String(JSON.parse(readFileSync(statePath, 'utf8')).severity ?? 'ok') }
  catch {}
  mkdirSync(dirname(statePath), { recursive: true })
  writeFileSync(statePath, `${JSON.stringify({ severity })}\n`)
  return previous !== severity
}

/**
 * Scheduled check (#96): evaluates Typesense resident size and mirrors any
 * warning or critical breach into BugHQ (and ops email when configured).
 */
export async function checkTypesenseMemory(options: RunTypesenseMemoryCheckOptions = {}): Promise<TypesenseMemoryEvaluation | null> {
  const bytes = options.residentBytes !== undefined ? options.residentBytes : await readTypesenseResidentBytes()
  if (bytes === null)
    return null

  const evaluation = evaluateTypesenseMemory({
    residentBytes: bytes,
    budgetBytes: options.budgetBytes,
    warnRatio: options.warnRatio,
    criticalRatio: options.criticalRatio,
  })

  if (evaluation.severity === 'ok') {
    if (!options.onAlert) await severityChanged('ok', options.statePath)
    return evaluation
  }

  const payload = typesenseMemoryAlertPayload(evaluation)
  if (options.onAlert) {
    await options.onAlert(evaluation, payload)
  }
  else if (await severityChanged(evaluation.severity, options.statePath)) {
    // Mailed to ops through CommsHQ and reported to BugHQ (app/Ops/alerts.ts),
    // once per new severity rather than every five minutes.
    const { raiseAlert } = await import('../Ops/alerts')
    await raiseAlert({
      source: 'host',
      state: 'alarm',
      name: 'typesense-memory',
      title: `Typesense resident memory ${evaluation.severity}: ${evaluation.percentUsed}% (${evaluation.residentMiB} / ${evaluation.budgetMiB} MiB)`,
      detail: String(payload.body ?? evaluation.summary).split('\n').filter(line => !line.startsWith('Runbook:')),
      runbook: 'alerts.md#typesense-memory',
      data: { severity: evaluation.severity, residentMiB: evaluation.residentMiB, budgetMiB: evaluation.budgetMiB, percentUsed: evaluation.percentUsed },
    })
  }

  return evaluation
}
