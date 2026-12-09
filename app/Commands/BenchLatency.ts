// `buddy bench:latency`: Benchmark B2 (#6) single-cell and matrix latency harness.
// Replays keystroke prefixes (3+ chars with ~7% single-char typos) against a running
// API or Typesense search endpoint, measuring p50/p95/p99 and checking the ADR 0001
// latency budget (p50 < 20 ms, p95 < 60 ms at 50 rps including during import).
import type { B2State } from '../Data/bench/latency'
import type { LoadQuery } from '../Search/loadtest'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { B2_STATES, buildB2Queries, formatB2Markdown, runB2Cell } from '../Data/bench/latency'
import { GOLDEN_DIR, readGoldenFile } from '../Search/goldenSearch'

interface Options {
  baseUrl: string
  rps: string
  state: string
  duration: string
  instance: string
  key?: string
  country?: string
  proximity?: boolean
  countries?: boolean
  tier2?: boolean
  out?: string
  json?: boolean
}

export default defineCommand((cli) => {
  cli
    .command('bench:latency', 'Run Benchmark B2 typeahead latency matrix cell (#6)')
    .option('--base-url <url>', 'Target API base URL', { default: 'http://127.0.0.1:3008' })
    .option('--rps <n>', 'Target requests per second (20, 50, or 100)', { default: '50' })
    .option('--state <state>', `Cache/import state: ${B2_STATES.join(', ')}`, { default: 'warm' })
    .option('--duration <s>', 'Duration in seconds', { default: '60' })
    .option('--instance <type>', 'Instance type label for the report', { default: 'local' })
    .option('--key <key>', 'X-MapsHQ-Key header value')
    .option('--country <code>', 'Restrict sampled addresses to one country')
    .option('--proximity', 'Include proximity parameter on queries', { default: false })
    .option('--countries', 'Include countries filter on queries', { default: false })
    .option('--tier2', 'Mark Tier 2 house-number probe as active in the measured path', { default: true })
    .option('--out <file>', 'Write Markdown summary table to a file')
    .option('--json', 'Emit JSON report')
    .action(async (options: Options) => {
      try {
        const state = options.state as B2State
        if (!B2_STATES.includes(state))
          throw new Error(`invalid --state ${options.state}; expected one of ${B2_STATES.join(', ')}`)
        const rps = Number(options.rps)
        const durationSec = Number(options.duration)
        if (!Number.isFinite(rps) || rps <= 0)
          throw new Error(`invalid --rps ${options.rps}`)
        if (!Number.isFinite(durationSec) || durationSec <= 0)
          throw new Error(`invalid --duration ${options.duration}`)

        const files = readdirSync(GOLDEN_DIR).filter(f => /^[a-z]{2}\.jsonl$/.test(f) && (!options.country || f === `${options.country.toLowerCase()}.jsonl`))
        const addresses: LoadQuery[] = files.flatMap(f => readGoldenFile(join(GOLDEN_DIR, f)))
          .filter(r => r.class === 'clean')
          .map(r => ({ q: r.q, ...(r.proximity ? { proximity: r.proximity } : {}), ...(r.countries ? { countries: r.countries } : {}) }))
        if (!addresses.length)
          throw new Error(`no golden addresses found in ${GOLDEN_DIR}`)

        const queries = buildB2Queries(addresses, {
          withProximity: Boolean(options.proximity),
          withCountries: Boolean(options.countries),
        })
        const headers: Record<string, string> = options.key ? { 'X-MapsHQ-Key': options.key } : {}

        const result = await runB2Cell({
          config: {
            instanceType: options.instance,
            rps,
            state,
            durationSec,
            variant: { withProximity: Boolean(options.proximity), withCountries: Boolean(options.countries) },
            tier2Included: options.tier2 !== false,
          },
          queries,
          send: async (query) => {
            const url = new URL('/v1/suggest', options.baseUrl)
            url.searchParams.set('q', query.q)
            if (query.proximity) url.searchParams.set('proximity', `${query.proximity.lat},${query.proximity.lng}`)
            if (query.countries) url.searchParams.set('countries', query.countries.join(','))
            const res = await fetch(url, { headers })
            await res.arrayBuffer()
            return { status: res.status, serverTiming: res.headers.get('server-timing') }
          },
          sampleSystem: async () => ({
            rssMb: process.memoryUsage.rss() / 1_048_576,
            cpuPct: 0,
          }),
        })

        if (options.out)
          writeFileSync(options.out, `${formatB2Markdown([result])}\n`)

        if (options.json) {
          console.log(JSON.stringify(result, null, 2))
        }
        else {
          log.info(formatB2Markdown([result]))
          for (const f of result.failures)
            log.error(f)
        }
        process.exitCode = result.passedTarget ? ExitCode.Success : ExitCode.FatalError
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
