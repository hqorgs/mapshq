/**
 * Waits until the API of a deployed commit is ready, and fails when it does
 * not get there: `bun scripts/wait-ready.ts <commit> [url]`.
 *
 * The deploy checks that the site answers, not that searches do. On
 * 2026-12-25 one ended as a success while Typesense was loading and most
 * searches answered 500 (#276). This only reports. The engine is not part of
 * a release, so going back to the one before would not bring it back.
 */
import process from 'node:process'

export const READY_URL = 'https://api.mapshq.org/api/health/ready'
/** Typesense had 15.5 million streets loaded 6 min 36 s after its stop (#276). */
const LIMIT_MS = 10 * 60_000
const PAUSE_MS = 5_000
/** Good answers in a row: one alone may come from a moment between two restarts. */
const IN_A_ROW = 3

interface Readiness {
  status?: string
  release?: string
  services?: Array<{ name: string, status: string, required?: boolean, reason?: string }>
}

export interface WaitOptions {
  limitMs?: number
  /** Told of every change in what is missing. */
  onChange?: (state: string) => void
  /** For tests. */
  fetch?: (url: string) => Promise<Response>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/** What still keeps `commit` from being ready, or null. */
async function missing(url: string, commit: string, ask: (url: string) => Promise<Response>): Promise<string | null> {
  let res: Response
  try {
    res = await ask(url)
  }
  catch (error) {
    return `no answer (${(error as Error).message})`
  }
  // 503 with a body is the API saying what is not ready.
  const body = await res.json().catch(() => null) as Readiness | null
  if (!body?.release)
    return `HTTP ${res.status} without a readiness answer`
  if (!body.release.startsWith(commit))
    return `still serving ${body.release.slice(0, 7)}`
  const failing = (body.services ?? []).filter(s => s.required && s.status !== 'healthy').map(s => s.reason ? `${s.name} (${s.reason})` : s.name)
  if (failing.length)
    return `not ready: ${failing.join(', ')}`
  return res.ok ? null : `HTTP ${res.status}`
}

/** Null once the commit is ready, or what was still missing when the time was up. */
export async function waitReady(url: string, commit: string, options: WaitOptions = {}): Promise<string | null> {
  const ask = options.fetch ?? (u => fetch(u, { signal: AbortSignal.timeout(10_000) }))
  const sleep = options.sleep ?? (ms => Bun.sleep(ms))
  const now = options.now ?? Date.now
  const until = now() + (options.limitMs ?? LIMIT_MS)
  let good = 0
  let last: string | null = null
  for (;;) {
    const state = await missing(url, commit, ask)
    good = state === null ? good + 1 : 0
    if (good >= IN_A_ROW)
      return null
    if (state !== null && state !== last)
      options.onChange?.(state)
    if (state !== null)
      last = state
    if (now() >= until)
      return last ?? 'not ready for long enough'
    await sleep(PAUSE_MS)
  }
}

if (import.meta.main) {
  const [commit, url = READY_URL] = process.argv.slice(2)
  if (!commit || !/^[0-9a-f]{7,40}$/.test(commit)) {
    console.error('usage: bun scripts/wait-ready.ts <commit> [url]')
    process.exit(2)
  }
  const left = await waitReady(url, commit, { onChange: state => console.log(`${new Date().toISOString()} ${state}`) })
  if (left) {
    console.error(`::error::${commit.slice(0, 7)} is deployed, but the API is not ready: ${left}. Nothing was rolled back; see docs/runbooks/restart.md.`)
    process.exit(1)
  }
  console.log(`${commit.slice(0, 7)} is live and ready`)
}
