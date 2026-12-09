/**
 * Capacity & headroom evaluation (#98): inspects local host memory, optional
 * Typesense active memory, and on-disk release/Tier 2 artifact footprint
 * against the ADR 0001 memory budget and scaling triggers.
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

export const CAPACITY_BUDGET = {
  typesenseMaxGb: 3.0,
  typesenseTriggerRatio: 0.75,
  bunMaxGb: 0.83,
  tier2ExpectedGb: 2.8,
  diskWarningGb: 80,
} as const

/** Monthly cost delta estimate for running the optional EU replica (#99). */
export const EU_REPLICA_COST_USD = {
  computeM7gLarge: 60,
  ebsGp330Gb: 3,
  cloudflareLoadBalancing: 20,
  crossRegionTransfer: 5,
} as const

export function multiRegionCostSummary(): {
  singleBoxMonthlyUsd: number
  euReplicaDeltaUsd: number
  twoBoxMonthlyUsd: number
  breakdown: typeof EU_REPLICA_COST_USD
} {
  const singleBoxMonthlyUsd = 70
  const euReplicaDeltaUsd = Object.values(EU_REPLICA_COST_USD).reduce((sum, n) => sum + n, 0)
  return {
    singleBoxMonthlyUsd,
    euReplicaDeltaUsd,
    twoBoxMonthlyUsd: singleBoxMonthlyUsd + euReplicaDeltaUsd,
    breakdown: EU_REPLICA_COST_USD,
  }
}

export interface CapacitySnapshot {
  capturedAt: string
  host: {
    totalMemoryBytes: number
    freeMemoryBytes: number
    processRssBytes: number
  }
  typesense: {
    reachable: boolean
    activeMemoryBytes: number | null
  }
  storage: {
    artifactsPath: string
    artifactsBytes: number
    storePath: string
    storeBytes: number
  }
  triggers: Array<{ id: string, level: 'ok' | 'warn' | 'action', detail: string }>
}

/** Recursively sums file sizes under `dir` (0 when missing). */
export function directorySizeBytes(dir: string): number {
  if (!dir || !existsSync(dir))
    return 0
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory())
      total += directorySizeBytes(full)
    else if (entry.isFile())
      total += statSync(full).size
  }
  return total
}

/** Evaluates measured host/Typesense/disk figures against #98 scaling triggers. */
export function evaluateCapacityTriggers(input: {
  totalMemoryBytes: number
  typesenseActiveBytes: number | null
  artifactsBytes: number
  storeBytes: number
}): CapacitySnapshot['triggers'] {
  const triggers: CapacitySnapshot['triggers'] = []
  const gb = (b: number): string => `${(b / 1e9).toFixed(2)} GB`

  if (input.typesenseActiveBytes !== null) {
    const budgetBytes = CAPACITY_BUDGET.typesenseMaxGb * 1e9
    const shareOfHost = input.totalMemoryBytes > 0 ? input.typesenseActiveBytes / input.totalMemoryBytes : 0
    if (shareOfHost >= CAPACITY_BUDGET.typesenseTriggerRatio) {
      triggers.push({
        id: 'typesense-ram',
        level: 'action',
        detail: `Typesense active memory ${gb(input.typesenseActiveBytes)} is ${(shareOfHost * 100).toFixed(1)}% of host RAM (>= 75% trigger); promote instance or shard NA/EU.`,
      })
    }
    else if (input.typesenseActiveBytes > budgetBytes) {
      triggers.push({
        id: 'typesense-ram',
        level: 'warn',
        detail: `Typesense active memory ${gb(input.typesenseActiveBytes)} exceeds ${CAPACITY_BUDGET.typesenseMaxGb.toFixed(1)} GB ADR 0001 budget.`,
      })
    }
    else {
      triggers.push({
        id: 'typesense-ram',
        level: 'ok',
        detail: `Typesense active memory ${gb(input.typesenseActiveBytes)} within ${CAPACITY_BUDGET.typesenseMaxGb.toFixed(1)} GB budget.`,
      })
    }
  }
  else {
    triggers.push({ id: 'typesense-ram', level: 'ok', detail: 'Typesense metrics endpoint not queried or unreachable.' })
  }

  const totalDiskBytes = input.artifactsBytes + input.storeBytes
  if (totalDiskBytes >= CAPACITY_BUDGET.diskWarningGb * 1e9) {
    triggers.push({
      id: 'data-disk',
      level: 'warn',
      detail: `Release artifacts + Tier 2 store occupy ${gb(totalDiskBytes)} (>= ${CAPACITY_BUDGET.diskWarningGb} GB); prune superseded releases.`,
    })
  }
  else {
    triggers.push({
      id: 'data-disk',
      level: 'ok',
      detail: `Release artifacts (${gb(input.artifactsBytes)}) and active Tier 2 store (${gb(input.storeBytes)}) within disk budget.`,
    })
  }

  return triggers
}

/** Collects a live capacity snapshot from OS metrics, optional Typesense `/metrics.json`, and local storage dirs. */
export async function collectCapacitySnapshot(options: {
  artifactsPath: string
  storePath: string
  typesenseUrl?: string
  typesenseApiKey?: string
  fetch?: typeof fetch
}): Promise<CapacitySnapshot> {
  let reachable = false
  let activeMemoryBytes: number | null = null

  if (options.typesenseUrl && options.typesenseApiKey) {
    try {
      const doFetch = options.fetch ?? fetch
      const res = await doFetch(`${options.typesenseUrl.replace(/\/$/, '')}/metrics.json`, {
        headers: { 'X-TYPESENSE-API-KEY': options.typesenseApiKey },
        signal: AbortSignal.timeout(3000),
      })
      if (res.ok) {
        const metrics = await res.json() as Record<string, string | number>
        reachable = true
        const val = Number(metrics.typesense_memory_active_bytes)
        if (Number.isFinite(val))
          activeMemoryBytes = val
      }
    }
    catch {}
  }

  const totalMemoryBytes = totalmem()
  const freeMemoryBytes = freemem()
  const processRssBytes = process.memoryUsage.rss()
  const artifactsBytes = directorySizeBytes(options.artifactsPath)
  const storeBytes = directorySizeBytes(options.storePath)

  return {
    capturedAt: new Date().toISOString(),
    host: { totalMemoryBytes, freeMemoryBytes, processRssBytes },
    typesense: { reachable, activeMemoryBytes },
    storage: {
      artifactsPath: options.artifactsPath,
      artifactsBytes,
      storePath: options.storePath,
      storeBytes,
    },
    triggers: evaluateCapacityTriggers({
      totalMemoryBytes,
      typesenseActiveBytes: activeMemoryBytes,
      artifactsBytes,
      storeBytes,
    }),
  }
}

/** Formats a capacity snapshot as a Markdown summary table. */
export function formatCapacityMarkdown(s: CapacitySnapshot): string {
  const gb = (b: number): string => `${(b / 1e9).toFixed(2)} GB`
  const lines = [
    `# Capacity Snapshot (${s.capturedAt})`,
    '',
    '| Metric | Measured |',
    '|---|---:|',
    `| Host total RAM | ${gb(s.host.totalMemoryBytes)} |`,
    `| Host free RAM | ${gb(s.host.freeMemoryBytes)} |`,
    `| Bun process RSS | ${gb(s.host.processRssBytes)} |`,
    `| Typesense active memory | ${s.typesense.activeMemoryBytes !== null ? gb(s.typesense.activeMemoryBytes) : 'n/a'} |`,
    `| Release artifacts (${s.storage.artifactsPath}) | ${gb(s.storage.artifactsBytes)} |`,
    `| Active Tier 2 store (${s.storage.storePath}) | ${gb(s.storage.storeBytes)} |`,
    '',
    '## Scaling triggers',
    ...s.triggers.map(t => `- **[${t.level.toUpperCase()}]** \`${t.id}\`: ${t.detail}`),
  ]
  return lines.join('\n')
}
