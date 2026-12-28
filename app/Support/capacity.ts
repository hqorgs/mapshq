/**
 * Capacity & headroom evaluation (#98): inspects local host memory, optional
 * Typesense active memory, and on-disk release/Tier 2 artifact footprint
 * against the ADR 0001 memory budget and scaling triggers.
 */

import type { HostReading } from '../Ops/hostResources'
import { existsSync, readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { readHost } from '../Ops/hostResources'

/** When it is time to scale (docs/operations/capacity-and-cost.md): each is a trigger of the report. */
export const SCALING = {
  /** Available memory below this share of the host. */
  memoryHeadroomPercent: 15,
  /** A volume fuller than this. */
  diskPercent: 70,
  /** Typesense's share of the host's memory. */
  typesensePercent: 75,
  /** ADR 0001's budget for Typesense, in GB. */
  typesenseBudgetGb: 3,
  /** Fewest suggests a latency judgement needs. */
  minSuggests: 200,
} as const

/**
 * Monthly cost estimate for running the optional EU replica (#99), at list prices on demand in
 * eu-central-1 on 2026-12-27. It has 16 GiB because Typesense needs up to 5.4 GB during a refresh and
 * the address files are 5.6 GB, and 100 GB of disk because it keeps two releases of 18.5 GB each.
 */
export const EU_REPLICA_COST_USD = {
  /** $0.1955 an hour. */
  computeM7gXlarge: 143,
  ebsGp3100Gb: 10,
  publicIpv4: 4,
  cloudflareLoadBalancing: 20,
  crossRegionTransfer: 5,
} as const

export function multiRegionCostSummary(): {
  singleBoxMonthlyUsd: number
  euReplicaDeltaUsd: number
  twoBoxMonthlyUsd: number
  breakdown: typeof EU_REPLICA_COST_USD
} {
  // The shared HQ host on its savings plan, with its volumes, snapshots and address
  // (docs/operations/capacity-and-cost.md). MapsHQ is one of its tenants.
  const singleBoxMonthlyUsd = 140
  const euReplicaDeltaUsd = Object.values(EU_REPLICA_COST_USD).reduce((sum, n) => sum + n, 0)
  return {
    singleBoxMonthlyUsd,
    euReplicaDeltaUsd,
    twoBoxMonthlyUsd: singleBoxMonthlyUsd + euReplicaDeltaUsd,
    breakdown: EU_REPLICA_COST_USD,
  }
}

export type TriggerLevel = 'ok' | 'warn' | 'action' | 'unknown'

export interface CapacityTrigger {
  id: 'memory-headroom' | 'typesense-memory' | 'data-disk' | 'suggest-p95'
  /** `unknown` when its source could not be read: that is not the same as fine. */
  level: TriggerLevel
  detail: string
  /** What to do when it is reached. */
  next: string
}

export interface ComponentMemory {
  component: 'typesense' | 'postgres' | 'redis' | 'mapshq' | 'other bun'
  processes: number
  residentBytes: number
}

/** `/v1/suggest` over the measured span, as the SLO reads it. */
export interface SuggestReading { count: number, p95Ms: number | null, p95Over: boolean, budgetMs: number }

export interface CapacitySnapshot {
  capturedAt: string
  host: {
    totalMemoryBytes: number
    /** What a new process could use without swapping. */
    availableMemoryBytes: number
    /** File data the kernel keeps in memory, the Tier 2 files among it; null where /proc is missing. */
    pageCacheBytes: number | null
    volumes: HostReading[]
  }
  components: ComponentMemory[]
  typesense: {
    reachable: boolean
    activeMemoryBytes: number | null
  }
  storage: {
    artifactsPath: string
    artifactsBytes: number
    /** Each release on the volume, largest first: the growth a new one brings. */
    releases: Array<{ release: string, bytes: number }>
    storePath: string
    storeBytes: number
  }
  suggest: SuggestReading | null
  triggers: CapacityTrigger[]
}

/**
 * Resident memory by component from `ps -axo pid=,rss=,args=`. The box is
 * shared by the HQ apps, so a Bun process counts as MapsHQ's only when it
 * runs from this app's directory (`cwd`). Postgres's processes share their
 * buffers and each counts them, so its sum reads high.
 */
export function componentMemory(ps: string, app: { root: string, cwd: (pid: number) => string | null }): ComponentMemory[] {
  const sums = new Map<ComponentMemory['component'], ComponentMemory>()
  // A deploy serves from <root>/releases/<id> through a symlink; both are this app.
  const mine = (path: string): boolean => path === app.root || path.startsWith(`${app.root}/`)
  for (const line of ps.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line)
    if (!match)
      continue
    const [, pid, rss, args] = match as unknown as [string, string, string, string]
    const program = args.split(/\s/)[0]!.split('/').pop()!.replace(/:$/, '')
    const component = program === 'typesense-server'
      ? 'typesense'
      : program === 'postgres' || program === 'postmaster'
        ? 'postgres'
        : program === 'redis-server' || program === 'valkey-server'
          ? 'redis'
          : program === 'bun'
            ? (mine(app.cwd(Number(pid)) ?? '') ? 'mapshq' : 'other bun')
            : null
    if (!component)
      continue
    const sum = sums.get(component) ?? { component, processes: 0, residentBytes: 0 }
    sum.processes++
    sum.residentBytes += Number(rss) * 1024
    sums.set(component, sum)
  }
  return [...sums.values()].sort((a, b) => b.residentBytes - a.residentBytes)
}

/** Total, available and page-cache bytes: from /proc/meminfo where there is one, else what the OS answers. */
export function hostMemory(meminfo: string | null): { total: number, available: number, pageCache: number | null } {
  const field = (name: string): number | null => {
    const match = meminfo && new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(meminfo)
    return match ? Number(match[1]) * 1024 : null
  }
  return { total: field('MemTotal') ?? totalmem(), available: field('MemAvailable') ?? freemem(), pageCache: field('Cached') }
}

function processCwd(pid: number): string | null {
  try {
    return readlinkSync(`/proc/${pid}/cwd`)
  }
  catch {
    return null
  }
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

/** The Tier 2 address files at `path`, a release directory or one such file; the release's other files are not Tier 2. */
export function storeSizeBytes(path: string): number {
  if (!path || !existsSync(path))
    return 0
  if (statSync(path).isFile())
    return statSync(path).size
  return readdirSync(path).filter(name => /^addr-.+\.sqlite$/.test(name)).reduce((sum, name) => sum + statSync(join(path, name)).size, 0)
}

const gb = (b: number): string => `${(b / 1e9).toFixed(2)} GB`

/** The measured figures against the scaling triggers of #98. */
export function evaluateCapacityTriggers(input: {
  totalMemoryBytes: number
  availableMemoryBytes: number
  typesenseActiveBytes: number | null
  volumes: readonly HostReading[]
  suggest: SuggestReading | null
}): CapacityTrigger[] {
  const headroom = input.totalMemoryBytes > 0 ? input.availableMemoryBytes / input.totalMemoryBytes * 100 : 0
  const memory: CapacityTrigger = {
    id: 'memory-headroom',
    level: headroom < SCALING.memoryHeadroomPercent ? 'action' : 'ok',
    detail: `${gb(input.availableMemoryBytes)} of ${gb(input.totalMemoryBytes)} available (${headroom.toFixed(1)}%, trigger below ${SCALING.memoryHeadroomPercent}%).`,
    next: 'Move to an instance with twice the memory (r7g for m7g), or move Postgres off the box.',
  }

  const active = input.typesenseActiveBytes
  const share = active !== null && input.totalMemoryBytes > 0 ? active / input.totalMemoryBytes * 100 : 0
  const typesense: CapacityTrigger = {
    id: 'typesense-memory',
    level: active === null ? 'unknown' : share >= SCALING.typesensePercent ? 'action' : active > SCALING.typesenseBudgetGb * 1e9 ? 'warn' : 'ok',
    detail: active === null
      ? 'Typesense did not answer /metrics.json.'
      : `${gb(active)} active, ${share.toFixed(1)}% of the host (trigger ${SCALING.typesensePercent}%, ADR 0001 budget ${SCALING.typesenseBudgetGb} GB).`,
    next: 'Move to an instance with twice the memory, or put North America and Europe on a box each (#99).',
  }

  const fullest = [...input.volumes].sort((a, b) => b.percent - a.percent)[0]
  const disk: CapacityTrigger = {
    id: 'data-disk',
    level: !fullest ? 'unknown' : fullest.percent >= SCALING.diskPercent ? 'action' : 'ok',
    detail: fullest ? `${fullest.resource} is ${fullest.percent}% full: ${fullest.detail} (trigger ${SCALING.diskPercent}%).` : 'No volume could be read.',
    next: 'Drop superseded releases, then grow the volume.',
  }

  const s = input.suggest
  const suggest: CapacityTrigger = {
    id: 'suggest-p95',
    level: !s || s.p95Ms === null || s.count < SCALING.minSuggests ? 'unknown' : s.p95Over || s.p95Ms >= s.budgetMs ? 'action' : 'ok',
    detail: !s
      ? 'The request windows could not be read.'
      : s.count < SCALING.minSuggests
        ? `${s.count} suggests in the span, fewer than the ${SCALING.minSuggests} a judgement needs.`
        : `p95 ${s.p95Over ? 'over ' : ''}${s.p95Ms} ms over ${s.count.toLocaleString('en-US')} suggests (budget ${s.budgetMs} ms).`,
    next: 'Follow docs/runbooks/memory.md. If it is steady load, move search to a dedicated or larger instance; if it is European traffic, add the EU replica (#99).',
  }
  return [memory, typesense, disk, suggest]
}

/** Measures the box this runs on: memory by component, page cache, volumes, releases on disk and the triggers. */
export async function collectCapacitySnapshot(options: {
  artifactsPath: string
  storePath: string
  typesenseUrl?: string
  typesenseApiKey?: string
  /** This app's directory, the parent of its releases on a deployed host. */
  appRoot?: string
  /** `/v1/suggest`'s latency over a span; a failure to read it is reported as unknown. */
  suggest?: () => Promise<SuggestReading>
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

  const memory = hostMemory(existsSync('/proc/meminfo') ? readFileSync('/proc/meminfo', 'utf8') : null)
  const ps = Bun.spawnSync(['ps', '-axo', 'pid=,rss=,args=']).stdout.toString()
  const root = options.appRoot ?? process.cwd().replace(/\/releases\/[^/]+$/, '')
  const volumes = readHost().filter(reading => reading.resource !== 'memory')
  const suggest = await options.suggest?.().catch(() => null) ?? null
  const releases = existsSync(options.artifactsPath)
    ? readdirSync(options.artifactsPath, { withFileTypes: true }).filter(e => e.isDirectory())
        .map(e => ({ release: e.name, bytes: directorySizeBytes(join(options.artifactsPath, e.name)) }))
        .sort((a, b) => b.bytes - a.bytes)
    : []

  return {
    capturedAt: new Date().toISOString(),
    host: { totalMemoryBytes: memory.total, availableMemoryBytes: memory.available, pageCacheBytes: memory.pageCache, volumes },
    components: componentMemory(ps, { root, cwd: pid => pid === process.pid ? process.cwd() : processCwd(pid) }),
    typesense: { reachable, activeMemoryBytes },
    storage: {
      artifactsPath: options.artifactsPath,
      artifactsBytes: directorySizeBytes(options.artifactsPath),
      releases,
      storePath: options.storePath,
      storeBytes: storeSizeBytes(options.storePath),
    },
    suggest,
    triggers: evaluateCapacityTriggers({
      totalMemoryBytes: memory.total,
      availableMemoryBytes: memory.available,
      typesenseActiveBytes: activeMemoryBytes,
      volumes,
      suggest,
    }),
  }
}

/** A capacity snapshot as Markdown. */
export function formatCapacityMarkdown(s: CapacitySnapshot): string {
  return [
    `# Capacity snapshot (${s.capturedAt})`,
    '',
    '| Memory | Measured |',
    '|---|---:|',
    `| Host total | ${gb(s.host.totalMemoryBytes)} |`,
    `| Host available | ${gb(s.host.availableMemoryBytes)} |`,
    `| Page cache (Tier 2 files among it) | ${s.host.pageCacheBytes !== null ? gb(s.host.pageCacheBytes) : 'n/a'} |`,
    ...s.components.map(c => `| ${c.component} (${c.processes} ${c.processes === 1 ? 'process' : 'processes'}, resident) | ${gb(c.residentBytes)} |`),
    `| Typesense index (active) | ${s.typesense.activeMemoryBytes !== null ? gb(s.typesense.activeMemoryBytes) : 'n/a'} |`,
    '',
    '| Disk | Measured |',
    '|---|---:|',
    ...s.host.volumes.map(v => `| ${v.resource} | ${v.percent}% (${v.detail}) |`),
    `| Releases (${s.storage.artifactsPath}) | ${gb(s.storage.artifactsBytes)} |`,
    ...s.storage.releases.map(r => `| Release ${r.release} | ${gb(r.bytes)} |`),
    `| Tier 2 store (${s.storage.storePath}) | ${gb(s.storage.storeBytes)} |`,
    '',
    '## Scaling triggers',
    ...s.triggers.map(t => `- **[${t.level.toUpperCase()}]** \`${t.id}\`: ${t.detail}${t.level === 'action' ? ` Next: ${t.next}` : ''}`),
  ].join('\n')
}
