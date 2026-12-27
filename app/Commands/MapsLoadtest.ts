// `buddy maps:loadtest --base-url <url>`: replay typeahead traffic against a running
// API and check the latency budget (#61). Queries are every prefix of the golden
// addresses (tests/golden/<cc>.jsonl), or with --release of the B2 corpus (#6: 20,000
// addresses sampled from it), with a share of typos; profiles set the rate.
import type { LoadQuery, TimedQuery } from '../Search/loadtest'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { configuredChatDriver, notify } from '@stacksjs/notifications'
import { ExitCode } from '@stacksjs/types'
import { B2_ADDRESSES, costByShape, sampleB2Addresses } from '../Data/bench/latency'
import { latencyBudgetExceeded } from '../Notifications/LatencyBudgetExceeded'
import { askAgain, budgetFailures, errorsAllowed, failureReason, mixed, parseServerTiming, prefixStreams, runLoad, slowest, typistsAt, withContexts, withNumberedStreets } from '../Search/loadtest'
import { GOLDEN_DIR, readGoldenFile } from '../Search/goldenSearch'
import { streamStreetDocuments } from '../Search/release'
import { REGION_EXTRACT_BBOXES } from '../Tiles/extracts'

export const LOAD_PROFILES: Readonly<Record<string, { rps: number, durationSec: number }>> = {
  smoke: { rps: 5, durationSec: 20 },
  20: { rps: 20, durationSec: 120 },
  50: { rps: 50, durationSec: 120 },
  100: { rps: 100, durationSec: 120 },
}

/** The slowest searches a run lists. */
const SLOWEST = 40

/** The latency budget of ADR 0001: p50 under 20 ms, p95 under 60 ms. */
export const LATENCY_BUDGET = { p50: 20, p95: 60 }

interface Options { baseUrl: string, profile: string, rps?: string, duration?: string, key?: string, json?: boolean, country?: string, release?: string, seed?: string, notify?: boolean }

/**
 * The addresses a run types: the B2 corpus of a release, spread by a seeded
 * hash so any stretch of it is a mix of countries, or the golden ones in the
 * order of a seed (`mixed`). Either way with and without a country filter and a
 * proximity, as forms send them.
 */
export async function loadAddresses(options: { release?: string, country?: string, seed?: number }): Promise<LoadQuery[]> {
  const only = options.country?.toUpperCase()
  if (options.release) {
    const sampled = await sampleB2Addresses(streamStreetDocuments(options.release), { count: B2_ADDRESSES, dir: options.release })
    return withContexts(sampled.filter(a => !only || a.country === only).map(a => ({ q: a.q, country: a.country })), REGION_EXTRACT_BBOXES)
  }
  const seed = options.seed ?? 1
  const files = readdirSync(GOLDEN_DIR).filter(f => /^[a-z]{2}\.jsonl$/.test(f) && (!only || f === `${only.toLowerCase()}.jsonl`))
  const rows = files.flatMap(f => readGoldenFile(join(GOLDEN_DIR, f))).filter(r => r.class === 'clean')
    .map(r => ({ q: r.q, country: r.country, ...(r.proximity ? { proximity: r.proximity } : {}), ...(r.countries ? { countries: r.countries } : {}) }))
  const typed = mixed(rows, seed)
  return withContexts(!only || only === 'US' ? withNumberedStreets(typed, 10, (seed - 1) * 1000) : typed, REGION_EXTRACT_BBOXES)
}

export default defineCommand((cli) => {
  cli
    .command('maps:loadtest', 'Replay typeahead traffic against a running API and check the latency budget')
    .option('--base-url <url>', 'The API to load, e.g. http://localhost:3008')
    .option('--profile <name>', `Rate and duration: ${Object.keys(LOAD_PROFILES).join(', ')}`, { default: 'smoke' })
    .option('--rps <n>', 'Override the profile rate')
    .option('--duration <s>', 'Override the profile duration, in seconds')
    .option('--key <key>', 'X-MapsHQ-Key to send (an internal, non-billable key)')
    .option('--country <code>', 'Only this country\'s addresses')
    .option('--release <dir>', 'Type 20,000 addresses sampled from this built release instead of the golden ones')
    .option('--seed <n>', 'Which addresses come first, and their typos: another number types others', { default: '1' })
    .option('--notify', 'Send LatencyBudgetExceeded alert when the budget fails')
    .option('--json', 'Print the report as JSON')
    .action(async (options: Options) => {
      try {
        if (!options.baseUrl) throw new Error('--base-url is required')
        const profile = LOAD_PROFILES[options.profile]
        if (!profile) throw new Error(`unknown profile ${options.profile}; one of ${Object.keys(LOAD_PROFILES).join(', ')}`)
        const rps = options.rps ? Number(options.rps) : profile.rps
        const durationSec = options.duration ? Number(options.duration) : profile.durationSec

        const seed = Number(options.seed ?? 1)
        if (!Number.isInteger(seed)) throw new Error(`--seed is a whole number, not ${options.seed}`)
        const addresses = await loadAddresses({ ...options, seed })
        const queries = prefixStreams(addresses, { seed, typists: typistsAt(rps) })
        if (!queries.length) throw new Error(`no addresses in ${options.release ?? GOLDEN_DIR}`)

        const headers: Record<string, string> = options.key ? { 'X-MapsHQ-Key': options.key } : {}
        const timed: TimedQuery[] = []
        const report = await runLoad({
          queries,
          rps,
          durationSec,
          stopAfterErrors: errorsAllowed(rps, durationSec) + 1,
          send: async (query) => {
            const url = new URL('/v1/suggest', options.baseUrl)
            url.searchParams.set('q', query.q)
            if (query.proximity) url.searchParams.set('proximity', `${query.proximity.lat},${query.proximity.lng}`)
            if (query.countries) url.searchParams.set('countries', query.countries.join(','))
            const res = await fetch(url, { headers })
            const body = await res.text()
            const serverTiming = res.headers.get('server-timing')
            if (res.ok && serverTiming)
              timed.push({ query, ms: Object.values(parseServerTiming(serverTiming)).reduce((a, b) => a + b, 0) })
            return { status: res.status, serverTiming, ...(res.status >= 500 ? { reason: failureReason(body) } : {}) }
          },
        })
        const failures = budgetFailures(report, LATENCY_BUDGET)

        if (options.json) {
          console.log(JSON.stringify({ profile: options.profile, budget: LATENCY_BUDGET, report, failures, slowest: slowest(timed, SLOWEST) }, null, 2))
        }
        else {
          const ms = (v: number): string => `${v.toFixed(1)} ms`
          log.info(`seed ${seed}: ${new Set(timed.map(({ query }) => query.q)).size} different texts`)
          log.info(`${report.requests} requests at ${report.rps.achieved.toFixed(1)}/s (target ${rps}/s): p50 ${ms(report.latency.p50)}, p95 ${ms(report.latency.p95)}, p99 ${ms(report.latency.p99)}, errors ${(report.errorRate * 100).toFixed(2)}%, refused ${(report.refusedRate * 100).toFixed(2)}%`)
          if (report.server)
            log.info(`  in the API (Server-Timing): p50 ${ms(report.server.p50)}, p95 ${ms(report.server.p95)}, p99 ${ms(report.server.p99)}`)
          for (const [stage, p] of Object.entries(report.stages)) log.info(`  ${stage}: p50 ${ms(p.p50)}, p95 ${ms(p.p95)}`)
          if (report.cache.hits + report.cache.misses)
            log.info(`  result cache: ${(report.cache.hitRate * 100).toFixed(1)}% hits (${report.cache.hits} of ${report.cache.hits + report.cache.misses}); MAPS_RESULT_CACHE_ENTRIES=0 on the server measures the pipeline alone`)
          if (failures.length && timed.length) {
            log.info('  where the time in the API went:')
            for (const s of costByShape(timed.map(({ query, ms }) => ({ q: query.q, ms }))))
              log.info(`    ${(s.share * 100).toFixed(1)}% ${s.shape}: ${s.answered} searches, p50 ${ms(s.p50Ms)}, p95 ${ms(s.p95Ms)}`)
            log.info('  the slowest searches:')
            for (const { query, ms: took } of slowest(timed, SLOWEST)) log.info(`    ${ms(took)} ${askAgain(query)}`)
          }
          for (const f of report.failed ?? [])
            log.error(`${f.count} x ${f.what}, sent ${(f.fromMs / 1000).toFixed(1)} to ${(f.toMs / 1000).toFixed(1)} s into the run`)
          for (const f of failures) log.error(f)
        }
        if (failures.length && options.notify) {
          const payload = latencyBudgetExceeded({ baseUrl: options.baseUrl, profile: options.profile, budget: LATENCY_BUDGET, report, failures })
          const recipient = config.mapshq.refresh.reportEmail
          const channels: Array<'email' | 'chat'> = []
          if (recipient) channels.push('email')
          if (configuredChatDriver()) channels.push('chat')
          if (channels.length)
            await notify({ ...(recipient ? { email: recipient } : {}) }, payload, channels, { ignorePreferences: true }).catch(e => log.warn(`Failed to send latency alert: ${e instanceof Error ? e.message : String(e)}`))
        }
        process.exitCode = failures.length ? ExitCode.FatalError : ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
