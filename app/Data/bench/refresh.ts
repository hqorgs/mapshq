/**
 * Benchmark B4 (#7): Typesense refresh swap cycles, RSS reclamation after
 * dropping superseded collections, and cold-start / crash-restart durations.
 *
 * Acceptance gates from #7:
 *  - Peak RSS across 10 consecutive swap cycles stays below 13 GB on a 16 GiB box
 *  - Settled RSS 5 minutes after dropping the old collection stays <= 1.15x baseline
 *  - Clean cold-start and `kill -9` crash-restart durations are recorded in minutes
 */

export const B4_MODES = ['whole', 'sharded'] as const
export type B4Mode = typeof B4_MODES[number]

export const B4_LIMITS = {
  maxPeakGb: 13,
  maxRetentionRatio: 1.15,
} as const

export interface B4CycleSample {
  cycle: number
  mode: B4Mode
  shards: number
  beforeBytes: number
  peakBytes: number
  afterDropBytes: number
  settledBytes: number
  /** The longest a collection of this cycle took to drop. */
  dropMs: number
  durationMs: number
}

export interface B4RestartSample {
  kind: 'clean' | 'crash'
  /** Documents the engine held and had to load. */
  documents: number
  /** Process start to the first search that found something. */
  durationMs: number
  readyAfterMinutes: number
}

export interface B4Verdict {
  passed: boolean
  baselineBytes: number
  maxPeakBytes: number
  maxSettledRatio: number
  reasons: string[]
}

export interface B4Driver {
  readMemoryBytes: () => Promise<number>
  createAndImport: (collection: string, shardIndex: number) => Promise<void>
  swapAlias: (alias: string, collection: string) => Promise<void>
  dropCollection: (collection: string) => Promise<void>
  waitSettle?: () => Promise<void>
}

/** How often memory is read while a collection imports: the peak is during an import, not after it. */
const PEAK_SAMPLE_MS = 250

/** Runs `work` and answers the highest memory read before, during or after it. */
async function peakDuring(read: () => Promise<number>, work: () => Promise<void>): Promise<number> {
  let peak = await read()
  let done = false
  const sampling = (async () => {
    while (!done) {
      await Bun.sleep(PEAK_SAMPLE_MS)
      // One late answer from a busy engine is a gap in the trace, not the end of the run.
      peak = Math.max(peak, await read().catch(() => 0))
    }
  })()
  try {
    await work()
  }
  finally {
    done = true
    await sampling
  }
  return peak
}

/** Runs `cycles` consecutive swap-and-drop cycles in whole-collection or per-shard mode. */
export async function runRefreshCycles(options: {
  driver: B4Driver
  mode: B4Mode
  shards: number
  cycles: number
  aliasPrefix?: string
  /** Told each cycle as it ends: a full run takes hours, and a stop must not lose what it measured. */
  onCycle?: (samples: readonly B4CycleSample[]) => void
}): Promise<B4CycleSample[]> {
  const shardCount = options.mode === 'whole' ? 1 : Math.max(1, options.shards)
  const prefix = options.aliasPrefix ?? 'bench_b4'
  const active = new Map<number, string>()
  const samples: B4CycleSample[] = []

  // Seed initial active collection(s) before cycle 1 so every cycle performs a true swap.
  for (let s = 0; s < shardCount; s++) {
    const col = `${prefix}_s${s}_c0`
    await options.driver.createAndImport(col, s)
    await options.driver.swapAlias(`${prefix}_s${s}`, col)
    active.set(s, col)
  }

  for (let cycle = 1; cycle <= options.cycles; cycle++) {
    const started = performance.now()
    const beforeBytes = await options.driver.readMemoryBytes()
    let peakBytes = beforeBytes
    let dropMs = 0

    for (let s = 0; s < shardCount; s++) {
      const nextCol = `${prefix}_s${s}_c${cycle}`
      const prevCol = active.get(s)
      peakBytes = Math.max(peakBytes, await peakDuring(options.driver.readMemoryBytes, () => options.driver.createAndImport(nextCol, s)))
      await options.driver.swapAlias(`${prefix}_s${s}`, nextCol)
      if (prevCol) {
        const dropping = performance.now()
        await options.driver.dropCollection(prevCol)
        dropMs = Math.max(dropMs, Math.round(performance.now() - dropping))
      }
      active.set(s, nextCol)
    }

    const afterDropBytes = await options.driver.readMemoryBytes()
    if (options.driver.waitSettle)
      await options.driver.waitSettle()
    const settledBytes = await options.driver.readMemoryBytes()

    samples.push({
      cycle,
      mode: options.mode,
      shards: shardCount,
      beforeBytes,
      peakBytes,
      afterDropBytes,
      settledBytes,
      dropMs,
      durationMs: Math.round(performance.now() - started),
    })
    options.onCycle?.(samples)
  }

  return samples
}

/** Evaluates B4 cycle samples against the peak-memory and post-drop retention gates. */
export function judgeB4(
  samples: readonly B4CycleSample[],
  limits: { maxPeakGb?: number, maxRetentionRatio?: number } = {},
): B4Verdict {
  const maxPeakBytesLimit = (limits.maxPeakGb ?? B4_LIMITS.maxPeakGb) * 1_000_000_000
  const maxRetentionRatio = limits.maxRetentionRatio ?? B4_LIMITS.maxRetentionRatio
  if (!samples.length)
    return { passed: false, baselineBytes: 0, maxPeakBytes: 0, maxSettledRatio: 0, reasons: ['no cycles recorded'] }

  const baselineBytes = samples[0]!.beforeBytes
  let maxPeakBytes = 0
  let maxSettledRatio = 0
  const reasons: string[] = []

  for (const s of samples) {
    maxPeakBytes = Math.max(maxPeakBytes, s.peakBytes)
    const ratio = baselineBytes > 0 ? s.settledBytes / baselineBytes : 1
    maxSettledRatio = Math.max(maxSettledRatio, ratio)
  }

  if (maxPeakBytes >= maxPeakBytesLimit)
    reasons.push(`peak RSS ${(maxPeakBytes / 1e9).toFixed(2)} GB >= ${(maxPeakBytesLimit / 1e9).toFixed(2)} GB ceiling`)
  if (maxSettledRatio > maxRetentionRatio)
    reasons.push(`post-drop settled RSS ratio ${maxSettledRatio.toFixed(3)}x > ${maxRetentionRatio.toFixed(2)}x baseline`)

  return {
    passed: reasons.length === 0,
    baselineBytes,
    maxPeakBytes,
    maxSettledRatio: Number(maxSettledRatio.toFixed(4)),
    reasons,
  }
}

/** Formats B4 cycles and restart timings as Markdown for `docs/benchmarks/b4.md`. */
export function formatB4Markdown(samples: readonly B4CycleSample[], verdict: B4Verdict, restarts: readonly B4RestartSample[] = []): string {
  const mb = (b: number): string => `${(b / 1_000_000).toFixed(1)}`
  const lines = [
    '| Cycle | Mode | Shards | Before (MB) | Peak (MB) | After drop (MB) | Settled (MB) | Ratio | Longest drop (ms) | Duration (ms) |',
    '|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ]
  for (const s of samples) {
    const ratio = verdict.baselineBytes > 0 ? (s.settledBytes / verdict.baselineBytes).toFixed(3) : '1.000'
    lines.push(`| ${s.cycle} | ${s.mode} | ${s.shards} | ${mb(s.beforeBytes)} | ${mb(s.peakBytes)} | ${mb(s.afterDropBytes)} | ${mb(s.settledBytes)} | ${ratio}x | ${s.dropMs} | ${s.durationMs} |`)
  }
  lines.push('')
  lines.push(`Verdict: **${verdict.passed ? 'PASS' : 'FAIL'}** (peak ${(verdict.maxPeakBytes / 1e9).toFixed(2)} GB, max post-drop ${verdict.maxSettledRatio.toFixed(3)}x baseline)`)
  if (restarts.length) {
    lines.push('')
    lines.push('| Restart kind | Documents loaded | First search answered (ms) | Minutes |')
    lines.push('|---|---:|---:|---:|')
    for (const r of restarts)
      lines.push(`| ${r.kind} | ${r.documents.toLocaleString('en-US')} | ${r.durationMs} | ${r.readyAfterMinutes.toFixed(2)} |`)
  }
  return lines.join('\n')
}
