/**
 * Refresh under load (#41): one release is replaced by the next, and put back,
 * while people keep typing. The real pieces run as they do in production: the
 * API server, `buddy maps:publish`, `buddy maps:rollback` and Typesense, each
 * its own process, with requests arriving at a fixed rate throughout.
 *
 * Then the engine is killed under the same load, which is what an unplanned
 * restart looks like from outside (ADR 0002).
 *
 * `swapStage.ts` starts the processes. This file drives them, judges what the
 * requests saw and writes the report.
 */

import type { LoadQuery } from '../../Search/loadtest'

/** What the API was going through when a request was sent. */
export const SWAP_PHASES = ['before', 'publish', 'published', 'rollback', 'rolled back', 'engine killed', 'engine back'] as const
export type SwapPhase = typeof SWAP_PHASES[number]

export interface SwapAnswer {
  /** 0 when nothing answered. */
  status: number
  /** `X-MapsHQ-Release`: the release that answered. */
  release: string | null
  /** `X-MapsHQ-Degraded`: answered by the fallback, or without house numbers. */
  degraded: boolean
  /** What a failed answer says of itself. */
  reason?: string
}

export interface SwapRequest extends SwapAnswer {
  phase: SwapPhase
  /** The search asked for. */
  q: string
  /** Milliseconds since the load began. */
  sentAt: number
  ms: number
}

export interface SwapStep { phase: SwapPhase, startedAt: number, endedAt: number }

export interface SwapRun { from: string, to: string, rps: number, requests: SwapRequest[], steps: SwapStep[] }

/** What the drive needs of the machine it runs on. */
export interface SwapStage {
  send: (query: LoadQuery) => Promise<SwapAnswer>
  /** Resolve once the API reports the release live, as the commands do. */
  publish: (release: string) => Promise<void>
  rollback: () => Promise<void>
  /** Kill the engine and start it again; resolves when searches are answered in full. */
  killEngine?: () => Promise<void>
}

/**
 * Send `queries` in turn at `rps` until stopped, whatever the answers do: a
 * slow or silent API shows up in the numbers instead of slowing the load.
 */
export function steadyLoad(options: {
  queries: readonly LoadQuery[]
  rps: number
  send: SwapStage['send']
  phase: () => SwapPhase
}): { startedAt: number, stop: () => Promise<SwapRequest[]> } {
  if (!options.queries.length)
    throw new Error('no queries to send')
  const startedAt = performance.now()
  const pending: Array<Promise<SwapRequest>> = []
  let running = true
  const ended = (async () => {
    for (let i = 0; running; i++) {
      const wait = startedAt + i * 1000 / options.rps - performance.now()
      if (wait > 0)
        await Bun.sleep(wait)
      if (!running)
        return
      const phase = options.phase()
      const sent = performance.now()
      const query = options.queries[i % options.queries.length]!
      const done = (answer: SwapAnswer): SwapRequest => ({ ...answer, phase, q: query.q, sentAt: sent - startedAt, ms: performance.now() - sent })
      pending.push(options.send(query).then(done, error => done({ status: 0, release: null, degraded: false, reason: `no answer (${(error as Error)?.name ?? error})` })))
    }
  })()
  return {
    startedAt,
    stop: async () => {
      running = false
      await ended
      return await Promise.all(pending)
    },
  }
}

/** Publish `to` over `from`, go back, and kill the engine, with `steadySec` of plain load before and after each. */
export async function runSwap(options: { from: string, to: string, rps: number, steadySec: number, queries: readonly LoadQuery[], stage: SwapStage, onStep?: (step: SwapStep) => void }): Promise<SwapRun> {
  const { stage } = options
  let phase: SwapPhase = 'before'
  const steps: SwapStep[] = []
  const load = steadyLoad({ queries: options.queries, rps: options.rps, send: stage.send, phase: () => phase })
  const step = async (name: SwapPhase, work: () => Promise<unknown>): Promise<void> => {
    phase = name
    const startedAt = performance.now() - load.startedAt
    await work()
    steps.push({ phase: name, startedAt, endedAt: performance.now() - load.startedAt })
    options.onStep?.(steps.at(-1)!)
  }
  const steady = (): Promise<void> => Bun.sleep(options.steadySec * 1000)
  let requests: SwapRequest[] = []
  try {
    await step('before', steady)
    await step('publish', () => stage.publish(options.to))
    await step('published', steady)
    await step('rollback', stage.rollback)
    await step('rolled back', steady)
    if (stage.killEngine) {
      await step('engine killed', stage.killEngine)
      await step('engine back', steady)
    }
  }
  finally {
    requests = await load.stop()
  }
  return { from: options.from, to: options.to, rps: options.rps, requests, steps }
}

/** The only release a request sent in this phase may be answered from; null while it is changing. */
function releaseOf(run: SwapRun, phase: SwapPhase): string | null {
  if (phase === 'publish' || phase === 'rollback')
    return null
  return phase === 'published' ? run.to : run.from
}

export interface SwapVerdict {
  passed: boolean
  reasons: string[]
  /** How long both releases were answering: from the first request the new one answered to the last the old one did. */
  overlapMs: { publish: number | null, rollback: number | null }
}

/** Every phase but the killed engine has to answer every request, from the right release. */
export function judgeSwap(run: SwapRun): SwapVerdict {
  const reasons: string[] = []
  for (const phase of SWAP_PHASES) {
    const requests = run.requests.filter(r => r.phase === phase)
    if (!requests.length)
      continue
    const failed = requests.filter(r => r.status !== 200)
    if (failed.length && phase !== 'engine killed')
      reasons.push(`${phase}: ${failed.length} of ${requests.length} requests failed (${[...new Set(failed.map(r => r.status || 'no answer'))].join(', ')})`)
    const expected = releaseOf(run, phase)
    const others = requests.filter(r => r.status === 200 && (expected ? r.release !== expected : r.release !== run.from && r.release !== run.to))
    if (others.length)
      reasons.push(`${phase}: ${others.length} requests were answered from ${[...new Set(others.map(r => r.release ?? 'no named release'))].join(', ')}, not ${expected ?? `${run.from} or ${run.to}`}`)
  }
  for (const phase of ['publish', 'rollback'] as const) {
    if (!run.steps.some(s => s.phase === phase))
      reasons.push(`the ${phase} did not finish`)
  }
  const overlap = (phase: SwapPhase, next: string): number | null => {
    const requests = run.requests.filter(r => r.phase === phase && r.status === 200)
    const first = Math.min(...requests.filter(r => r.release === next).map(r => r.sentAt))
    const last = Math.max(...requests.filter(r => r.release !== next).map(r => r.sentAt))
    return Number.isFinite(first) && Number.isFinite(last) ? Math.max(0, last - first) : null
  }
  return { passed: !reasons.length, reasons, overlapMs: { publish: overlap('publish', run.to), rollback: overlap('rollback', run.from) } }
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]! : 0
}

const seconds = (ms: number): string => ms >= 120_000 ? `${(ms / 60_000).toFixed(1)} min` : `${(ms / 1000).toFixed(1)} s`

/** Why requests failed, for how long each had waited, how many of them came in the phase's last minute, and which searches they were. */
function failureTable(run: SwapRun): string[] {
  const failed = Map.groupBy(run.requests.filter(r => r.status !== 200), r => `${r.phase} | ${(r.reason ?? String(r.status)).replaceAll('|', '/')}`)
  if (!failed.size)
    return []
  const rows = [...failed].sort((a, b) => b[1].length - a[1].length).map(([key, requests]) => {
    const end = run.steps.find(s => s.phase === requests[0]!.phase)?.endedAt ?? Infinity
    const searches = [...Map.groupBy(requests, r => r.q)].sort((a, b) => b[1].length - a[1].length).slice(0, 5).map(([q, all]) => `\`${q.replaceAll('|', '/')}\` ${all.length}`)
    return `| ${key} | ${requests.length} | ${percentile(requests.map(r => r.ms), 0.5).toFixed(0)} | ${requests.filter(r => r.sentAt >= end - 60_000).length} | ${searches.join(', ')} |`
  })
  return ['', '| Failed in | Why | Requests | After, median (ms) | In the last minute | Searches |', '|---|---|---:|---:|---:|---|', ...rows]
}

/** The report: a row a phase, what the switch looked like from outside, and the verdict. */
export function formatSwapMarkdown(run: SwapRun, verdict: SwapVerdict, about: readonly string[] = []): string {
  const rows = SWAP_PHASES.flatMap((phase) => {
    const requests = run.requests.filter(r => r.phase === phase)
    if (!requests.length)
      return []
    const step = run.steps.find(s => s.phase === phase)
    const times = requests.filter(r => r.status === 200).map(r => r.ms)
    const count = (of: (r: SwapRequest) => boolean): number => requests.filter(of).length
    return [`| ${[
      phase,
      step ? seconds(step.endedAt - step.startedAt) : 'unfinished',
      requests.length,
      count(r => r.status !== 200),
      count(r => r.status === 200 && r.degraded),
      count(r => r.status === 200 && r.release === run.from),
      count(r => r.status === 200 && r.release === run.to),
      ...[0.5, 0.95, 0.99].map(p => percentile(times, p).toFixed(1)),
    ].join(' | ')} |`]
  })
  const overlap = (ms: number | null): string => ms === null ? 'was not seen' : `${Math.round(ms)} ms`
  return [
    ...about.map(line => `- ${line}`),
    `- Load: ${run.rps} requests a second throughout, ${run.requests.length.toLocaleString('en-US')} in all`,
    `- Releases: ${run.from} is replaced by ${run.to}, then put back`,
    '',
    `| Phase | Took | Requests | Failed | Degraded | From ${run.from} | From ${run.to} | p50 (ms) | p95 (ms) | p99 (ms) |`,
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...rows,
    ...failureTable(run),
    '',
    `Both releases answered for ${overlap(verdict.overlapMs.publish)} at the publish and ${overlap(verdict.overlapMs.rollback)} at the rollback.`,
    '',
    verdict.passed ? 'Verdict: PASS. No request failed, and none was answered from the wrong release.' : `Verdict: FAIL.\n\n${verdict.reasons.map(r => `- ${r}`).join('\n')}`,
  ].join('\n')
}
