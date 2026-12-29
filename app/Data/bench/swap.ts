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
import type { MachineSample } from './machine'
import { watchMachine } from './machine'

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

export interface SwapRun { from: string, to: string, rps: number, requests: SwapRequest[], steps: SwapStep[], machine?: MachineSample[] }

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
  const machine = watchMachine()
  let samples: MachineSample[] = []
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
    samples = machine.stop()
    requests = await load.stop()
  }
  return { from: options.from, to: options.to, rps: options.rps, requests, steps, machine: samples }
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

/** Failures this close together have one cause. */
const STALL_GAP_MS = 5_000
/** A report shows the worst of them. */
const MAX_STALLS = 25

export interface SwapStall {
  phase: SwapPhase
  /** When its first failed request was sent and its last one ended, in milliseconds since the load began. */
  from: number
  to: number
  failed: number
  /** All requests sent in that time. */
  requests: number
}

/** The times at which requests failed: a few long halts and failures all along have different causes. */
export function stallsOf(run: SwapRun): SwapStall[] {
  const stalls: SwapStall[] = []
  for (const { phase, sentAt, ms } of run.requests.filter(r => r.status !== 200).sort((a, b) => a.sentAt - b.sentAt)) {
    const last = stalls.at(-1)
    if (last && last.phase === phase && sentAt - last.to <= STALL_GAP_MS) {
      last.to = Math.max(last.to, sentAt + ms)
      last.failed++
    }
    else {
      stalls.push({ phase, from: sentAt, to: sentAt + ms, failed: 1, requests: 0 })
    }
  }
  for (const stall of stalls)
    stall.requests = run.requests.filter(r => r.sentAt >= stall.from && r.sentAt <= stall.to).length
  return stalls
}

const mean = (values: readonly number[]): number => values.reduce((sum, n) => sum + n, 0) / Math.max(1, values.length)

/** Each stall with what the machine did meanwhile, beside its phase as a whole. */
function stallTable(run: SwapRun): string[] {
  const stalls = stallsOf(run)
  if (!stalls.length)
    return []
  const doing = (from: number, to: number): string => {
    const samples = (run.machine ?? []).filter(s => s.at >= from && s.at - 1000 <= to)
    if (!samples.length)
      return '- | - | - | -'
    const of = (key: 'busy' | 'waiting' | 'readMBps' | 'writtenMBps'): number => mean(samples.map(s => s[key]))
    return `${Math.round(of('busy') * 100)}% | ${Math.round(of('waiting') * 100)}% | ${of('readMBps').toFixed(0)} | ${of('writtenMBps').toFixed(0)}`
  }
  const startOf = (phase: SwapPhase): number => run.steps.find(s => s.phase === phase)?.startedAt ?? 0
  const shown = [...stalls].sort((a, b) => b.failed - a.failed).slice(0, MAX_STALLS).sort((a, b) => a.from - b.from)
  const phases = run.steps.filter(step => stalls.some(s => s.phase === step.phase))
  return [
    '',
    `Requests failed at ${stalls.length} separate ${stalls.length === 1 ? 'time' : 'times'}${stalls.length > shown.length ? `; the ${shown.length} with the most` : ''}:`,
    '',
    '| Phase | Into it (s) | Lasted (s) | Failed | Of requests | CPU busy | CPU waiting for disk | Read (MB/s) | Written (MB/s) |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...shown.map(s => `| ${s.phase} | ${((s.from - startOf(s.phase)) / 1000).toFixed(0)} | ${((s.to - s.from) / 1000).toFixed(1)} | ${s.failed} | ${s.requests} | ${doing(s.from, s.to)} |`),
    ...phases.map(step => `| all of ${step.phase} | 0 | ${((step.endedAt - step.startedAt) / 1000).toFixed(0)} | ${run.requests.filter(r => r.phase === step.phase && r.status !== 200).length} | ${run.requests.filter(r => r.phase === step.phase).length} | ${doing(step.startedAt, step.endedAt)} |`),
  ]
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
    ...stallTable(run),
    '',
    `Both releases answered for ${overlap(verdict.overlapMs.publish)} at the publish and ${overlap(verdict.overlapMs.rollback)} at the rollback.`,
    '',
    verdict.passed ? 'Verdict: PASS. No request failed, and none was answered from the wrong release.' : `Verdict: FAIL.\n\n${verdict.reasons.map(r => `- ${r}`).join('\n')}`,
  ].join('\n')
}
