/**
 * Asks the live API once a second, while a deploy swaps it, whether it is ready
 * and for suggestions. `bun scripts/watch-deploy.ts` runs until it is
 * told to stop (SIGTERM) and prints what failed, for the run's summary (#491).
 *
 * The status checks run every five minutes, so a gap of seconds at the switch
 * went unseen. Searches need `MAPSHQ_KEY`, the internal key: without it only
 * readiness is asked. This reports and never fails a deploy.
 */
import process from 'node:process'

export const API_URL = 'https://api.mapshq.org'
const EVERY_MS = 1_000
const TIMEOUT_MS = 10_000
/** A deploy that hangs is ended by its job after an hour. */
const LIMIT_MS = 55 * 60_000
/** Failures listed one by one; a longer outage is clear from the counts. */
const LISTED = 20

/** What people type, in several countries, so that answers don't all come from one cache entry. */
const TYPED = ['unter den linden', 'avenue des champs', 'piccadilly', 'main street', 'calle de alcala', 'via roma', 'bahnhofstr', 'rue de la republique', 'kerkstraat', 'broadway', 'marszalkowska', 'karlovo namesti']

export interface Answer { at: number, what: 'ready' | 'suggest', status: number, ms: number, release?: string, problem?: string }

/** What a response lacks to count as an answer, or undefined. */
export function problemOf(what: Answer['what'], status: number, body: unknown): string | undefined {
  const { services, features } = (body ?? {}) as { services?: Array<{ name: string, status: string, required?: boolean }>, features?: unknown[] }
  if (status !== 200)
    return services?.filter(s => s.required && s.status !== 'healthy').map(s => s.name).join(', ') || `HTTP ${status}`
  return what === 'suggest' && !features?.length ? 'no suggestions' : undefined
}

async function ask(what: Answer['what'], url: string, headers: Record<string, string>, fetcher: typeof fetch): Promise<Answer> {
  const at = Date.now()
  try {
    const res = await fetcher(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body = await res.json().catch(() => null) as { release?: string } | null
    return { at, what, status: res.status, ms: Date.now() - at, release: body?.release, problem: problemOf(what, res.status, body) }
  }
  catch (error) {
    return { at, what, status: 0, ms: Date.now() - at, problem: (error as Error).name === 'TimeoutError' ? 'no answer in 10 s' : (error as Error).message }
  }
}

const clock = (at: number): string => new Date(at).toISOString().slice(11, 19)

/** The watch as markdown: how many were asked, failed and how slow, when the version changed, and each failure. */
export function watchMarkdown(answers: readonly Answer[]): string {
  const sorted = [...answers].sort((a, b) => a.at - b.at)
  const lines = ['### The API while it was deployed', '', '| Asked | Requests | Failed | Median | Slowest |', '|---|---|---|---|---|']
  for (const [what, name] of [['ready', 'Readiness'], ['suggest', 'Suggestions']] as const) {
    const of = sorted.filter(answer => answer.what === what)
    const times = of.map(answer => answer.ms).sort((a, b) => a - b)
    if (of.length)
      lines.push(`| ${name} | ${of.length} | ${of.filter(answer => answer.problem).length} | ${times[Math.floor(times.length / 2)]} ms | ${times.at(-1)} ms |`)
  }
  const named = sorted.filter(answer => answer.release)
  const changes = named.flatMap((answer, i) => i && named[i - 1]!.release !== answer.release ? [`${clock(answer.at)} UTC ${named[i - 1]!.release!.slice(0, 7)} → ${answer.release!.slice(0, 7)}`] : [])
  // Both versions answer on one port for a moment, so there can be several changes.
  lines.push('', changes.length ? `Version: ${changes.slice(0, 6).join(', ')}${changes.length > 6 ? ` and ${changes.length - 6} more changes` : ''}` : 'The version did not change while it was watched.')
  const failed = sorted.filter(answer => answer.problem)
  if (failed.length)
    lines.push('', ...failed.slice(0, LISTED).map(answer => `- ${clock(answer.at)} UTC ${answer.what}: ${answer.problem} (${answer.ms} ms)`), ...(failed.length > LISTED ? [`- and ${failed.length - LISTED} more`] : []))
  return `${lines.join('\n')}\n`
}

export interface WatchOptions { url?: string, key?: string, everyMs?: number, limitMs?: number, fetch?: typeof fetch }

/** Asks until `stop` is aborted, and waits for what is still under way. */
export async function watchDeploy(stop: AbortSignal, options: WatchOptions = {}): Promise<Answer[]> {
  const { url = API_URL, key, everyMs = EVERY_MS, limitMs = LIMIT_MS, fetch: fetcher = fetch } = options
  const headers = { 'user-agent': 'mapshq-watch-deploy' }
  const under: Array<Promise<Answer>> = []
  const start = Date.now()
  for (let i = 0; !stop.aborted && Date.now() - start < limitMs; i++) {
    under.push(ask('ready', `${url}/api/health/ready`, headers, fetcher))
    if (key)
      under.push(ask('suggest', `${url}/v1/suggest?q=${encodeURIComponent(TYPED[i % TYPED.length]!)}&limit=5`, { ...headers, authorization: `Bearer ${key}` }, fetcher))
    await Bun.sleep(Math.max(0, start + (i + 1) * everyMs - Date.now()))
  }
  return Promise.all(under)
}

if (import.meta.main) {
  const stop = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => stop.abort())
  const answers = await watchDeploy(stop.signal, { url: process.env.API_URL || undefined, key: process.env.MAPSHQ_KEY || undefined })
  console.log(watchMarkdown(answers))
}
