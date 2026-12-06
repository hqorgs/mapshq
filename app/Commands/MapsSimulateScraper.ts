// `buddy maps:simulate-scraper --key <key> [--kind sweep|walk|proximity] [--count n]`:
// send scraper-shaped traffic to an instance (#67), to see detection act on it.
// Use a key made for the drill: it will be throttled and may be suspended.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { houseNumberWalk, prefixSweep, proximitySweep } from '../Security/simulate'

interface Options { key?: string, kind: string, count: string, baseUrl: string, street: string }

export default defineCommand((cli) => {
  cli
    .command('maps:simulate-scraper', 'Send scraper-shaped traffic to an instance, to test enumeration detection')
    .option('--key <key>', 'API key to send it with (it will be throttled)')
    .option('--kind <kind>', 'sweep (alphabetical prefixes), walk (house numbers on one street) or proximity (bias dragged across a map)', { default: 'sweep' })
    .option('--count <n>', 'Requests to send', { default: '300' })
    .option('--street <text>', 'Street for --kind walk', { default: 'rue de rivoli' })
    .option('--base-url <url>', 'The API, up to /v1', { default: 'http://localhost:3008/v1' })
    .action(async (options: Options) => {
      try {
        if (!options.key)
          throw new Error('--key is required')
        const count = Math.max(1, Number(options.count) || 300)
        const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'
        const queries: Array<Record<string, string>> = options.kind === 'walk'
          ? houseNumberWalk(options.street, count).map(q => ({ q }))
          : options.kind === 'proximity'
            ? proximitySweep(count, { west: -5, south: 42, east: 8, north: 51 }).map(p => ({ q: 'rue de la', lat: String(p.lat), lng: String(p.lng) }))
            : prefixSweep(count).map(q => ({ q }))
        const statuses = new Map<number, number>()
        for (const params of queries) {
          const response = await fetch(`${options.baseUrl.replace(/\/+$/, '')}/suggest?${new URLSearchParams(params)}`, { headers: { [header]: options.key } })
          statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1)
          await response.body?.cancel()
          if (response.status === 429)
            await Bun.sleep(Math.min(5000, Number(response.headers.get('retry-after') ?? 1) * 1000))
        }
        log.info(`Sent ${queries.length} ${options.kind} requests: ${[...statuses].map(([s, n]) => `${n} × ${s}`).join(', ')}`)
        log.info(`DetectEnumerationJob scores the window once it closes (config.mapshq.abuse.windowMinutes); then see the abuse_signals table.`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
