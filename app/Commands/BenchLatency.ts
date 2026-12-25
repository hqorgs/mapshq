// `buddy bench:latency`: Benchmark B2 (#6), suggest latency while people type.
// Loads a release into a throwaway Typesense and runs the cells asked for
// through the search pipeline, or with --base-url measures a running API.
// One value each for --rps, --state and --context is one cell; lists are the matrix.
import type { B2CellResult, B2QueryVariant, B2State } from '../Data/bench/latency'
import type { B2Engine } from '../Data/bench/latencyTarget'
import type { LoadQuery } from '../Search/loadtest'
import { writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { B2_ADDRESSES, B2_RATES, B2_STATES, buildB2Queries, formatB2Markdown, runB2Cell, sampleB2Addresses } from '../Data/bench/latency'
import { B2_ENGINES, B2Target, benchDocuments, releaseProblem } from '../Data/bench/latencyTarget'
import { BENCH_PORT } from '../Data/bench/localTypesense'

const CONTEXTS: Record<string, B2QueryVariant> = {
  none: { withProximity: false, withCountries: false },
  proximity: { withProximity: true, withCountries: false },
  countries: { withProximity: false, withCountries: true },
  both: { withProximity: true, withCountries: true },
}

interface Options {
  release?: string
  engine: string
  docs: string
  baseUrl?: string
  key?: string
  addresses: string
  rps: string
  state: string
  context: string
  duration: string
  warmup: string
  instance: string
  out?: string
  json?: boolean
}

const list = (value: string): string[] => String(value).split(',').map(v => v.trim()).filter(Boolean)

function positive(value: string, name: string): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0)
    throw new Error(`invalid --${name} ${value}`)
  return n
}

function oneOf<T extends string>(values: string[], allowed: readonly T[], name: string): T[] {
  const wrong = values.find(v => !allowed.includes(v as T))
  if (wrong !== undefined || !values.length)
    throw new Error(`invalid --${name} ${wrong ?? ''}; expected ${allowed.join(', ')}`)
  return values as T[]
}

function httpSend(baseUrl: string, key?: string) {
  const headers: Record<string, string> = key ? { 'X-MapsHQ-Key': key } : {}
  return async (query: LoadQuery): Promise<{ status: number, serverTiming: string | null }> => {
    const url = new URL('/v1/suggest', baseUrl)
    url.searchParams.set('q', query.q)
    if (query.proximity) url.searchParams.set('proximity', `${query.proximity.lat},${query.proximity.lng}`)
    if (query.countries) url.searchParams.set('countries', query.countries.join(','))
    const res = await fetch(url, { headers })
    await res.arrayBuffer()
    return { status: res.status, serverTiming: res.headers.get('server-timing') }
  }
}

const ENGINE_NOTES: Record<B2Engine, string> = {
  'typesense': 'Typesense',
  'sqlite': 'SQLite, whose memory is the whole process with the load generator',
  'sqlite-prefix': 'the index on disk, which corrects one mistake a word, whose memory is the whole process with the load generator',
  'disk-first': 'the index on disk, with Typesense for the readings it finds nothing for; the memory is Typesense and the whole process with the load generator',
}

export default defineCommand((cli) => {
  cli
    .command('bench:latency', 'Run Benchmark B2: typeahead latency by load, index state and query form (#6)')
    .option('--release <dir>', 'A built release directory to load and take addresses from; without one, made-up streets')
    .option('--engine <name>', `The engine to load it into: ${B2_ENGINES.join(' or ')}. the SQLite ones take the file the release ships, or build one`, { default: 'typesense' })
    .option('--docs <n>', 'How many made-up streets to load without --release', { default: '20000' })
    .option('--base-url <url>', 'Measure this running API instead; its addresses come from --release or made-up streets, and only the warm state is possible')
    .option('--key <key>', 'X-MapsHQ-Key to send with --base-url')
    .option('--addresses <n>', 'Addresses to sample', { default: String(B2_ADDRESSES) })
    .option('--rps <list>', `Requests per second; the matrix is ${B2_RATES.join(',')}`, { default: '50' })
    .option('--state <list>', `Index states: ${B2_STATES.join(',')}`, { default: 'warm' })
    .option('--context <list>', `What a query carries: ${Object.keys(CONTEXTS).join(',')}`, { default: 'none' })
    .option('--duration <s>', 'Seconds per cell', { default: '60' })
    .option('--warmup <s>', 'Seconds of unmeasured typing before a cell that is not cold', { default: '10' })
    .option('--instance <type>', 'Instance type, for the report', { default: 'local' })
    .option('--out <file>', 'Write the Markdown report to a file')
    .option('--json', 'Print the cells as JSON')
    .action(async (options: Options) => {
      let target: B2Target | null = null
      try {
        const rates = list(options.rps).map(v => positive(v, 'rps'))
        const states = oneOf<B2State>(list(options.state), B2_STATES, 'state')
        const contexts = oneOf(list(options.context), Object.keys(CONTEXTS), 'context')
        const engine = oneOf<B2Engine>([options.engine], B2_ENGINES, 'engine')[0]!
        const durationSec = positive(options.duration, 'duration')
        const warmupSec = positive(options.warmup, 'warmup')
        const wanted = positive(options.addresses, 'addresses')
        if (!rates.length)
          throw new Error('no --rps given')
        if (options.baseUrl && states.some(s => s !== 'warm'))
          throw new Error('--base-url measures a server as it stands: only --state warm. Run without it, on the machine to measure, for cold and importing.')
        if (engine.startsWith('sqlite') && states.includes('importing'))
          throw new Error(`--engine ${engine} has no importing state: a host on SQLite takes a finished file`)
        const problem = options.release ? releaseProblem(options.release) : null
        if (problem)
          throw new Error(problem)
        const source = options.release ? { release: options.release } : { docs: positive(options.docs, 'docs') }

        const addresses = await sampleB2Addresses(benchDocuments(source), { count: wanted, dir: options.release })
        if (!addresses.length)
          throw new Error('no addresses could be sampled')
        if (!options.baseUrl)
          target = await B2Target.open(source, { dir: join(tmpdir(), `mapshq-b2-${Date.now()}`), port: BENCH_PORT + 4, engine })
        const send = target?.send ?? httpSend(options.baseUrl!, options.key)

        const results: B2CellResult[] = []
        let from = 0
        let typed = 0
        const typing = (context: string, seconds: number, rps: number): LoadQuery[] => {
          const built = buildB2Queries(addresses, CONTEXTS[context]!, { requests: Math.ceil(seconds * rps), from, seed: 1 + from })
          from += built.addresses
          return built.queries
        }
        for (const state of states) {
          for (const rps of rates) {
            for (const context of contexts) {
              const warmup = { queries: typing(context, warmupSec, rps), rps, durationSec: warmupSec }
              await target?.enter(state, warmup)
              const before = from
              const queries = typing(context, durationSec, rps)
              typed += from - before
              const result = await runB2Cell({
                config: { instanceType: options.instance, rps, state, durationSec, variant: CONTEXTS[context]!, tier2Included: target ? target.tier2 : null },
                queries,
                send,
                sampleSystem: target?.sampleSystem,
                inProcess: target !== null,
              })
              result.importedDocuments = await target?.leave() ?? null
              results.push(result)
              const latency = result.report.server ?? result.report.latency
              if (!options.json)
                log.info(`${state}, ${rps} requests a second, ${context}: p50 ${latency.p50.toFixed(1)} ms, p95 ${latency.p95.toFixed(1)} ms`)
            }
          }
        }

        const markdown = formatB2Markdown(results, [
          `Machine: ${options.instance}, ${availableParallelism()} CPUs, ${(totalmem() / 2 ** 30).toFixed(0)} GiB of memory${options.baseUrl ? ' (the load generator; the server is elsewhere)' : ''}`,
          `Index: ${target ? `${target.documents.toLocaleString('en-US')} documents, ${options.release ? 'a built release' : 'made-up streets'}, in ${ENGINE_NOTES[engine]}, through the search pipeline in process, without the HTTP server or the result cache` : 'a running API'}`,
          `Typing: ${addresses.length.toLocaleString('en-US')} addresses sampled, ${Math.min(typed, addresses.length).toLocaleString('en-US')} typed in the measured cells, every prefix from three characters, about 7% with one typo`,
          `Each cell: ${durationSec} seconds. The budget is p50 under 20 ms and p95 under 60 ms.`,
        ])
        if (options.out)
          writeFileSync(options.out, `# Benchmark B2: typeahead latency\n\n${markdown}\n`)
        if (options.json)
          console.log(JSON.stringify(results, null, 2))
        else
          log.info(markdown)
        process.exitCode = results.every(r => r.passedTarget) ? ExitCode.Success : ExitCode.FatalError
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
      finally {
        await target?.close().catch(() => {})
      }
    })
})
