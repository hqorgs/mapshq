// `buddy bench:recall --release <id>`: ask a release for addresses it was not
// built from, and say how many it finds in each country (#319).
import type { RecallAddress, RecallAnswer, RecallRow } from '../Data/bench/recall'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { benchKey } from '../Data/bench/benchKey'
import { BENCH_PORT } from '../Data/bench/localTypesense'
import { askAgainAfter, engineMs, isClose, judgeRecall, judgeReverse, mapNear, recallMarkdown, recallQuery, recallSampleSql, reverseHasHouse, sameAddressFar, showsStreet, streetFound, typedSoFar } from '../Data/bench/recall'
import { LocalSwapStage } from '../Data/bench/swapStage'
import { duckdbExec } from '../Data/duckdb'

/** Rows between two writes of the report, so a run cut short still says what it found. */
const WRITE_EVERY = 500
/** One in this many addresses is typed letter by letter (#445): each takes several searches. */
const TYPE_ONE_IN = 3

/** What the API answers to the address as `country` or `worldwide`, at the business's position (`reverse`), or to what is `typed` of it so far with the map nearby. */
async function ask(baseUrl: string, key: string, address: RecallAddress, how: 'country' | 'worldwide' | 'reverse' | { typed: string }): Promise<{ results: RecallAnswer[] | null, engineMs: number | null, degraded: boolean }> {
  const url = new URL(how === 'reverse' ? '/v1/reverse' : typeof how === 'object' ? '/v1/suggest' : '/v1/search', baseUrl)
  url.search = new URLSearchParams(how === 'reverse'
    ? { lat: String(address.lat), lng: String(address.lng), limit: '5' }
    : typeof how === 'object' ? { q: how.typed, limit: '5', proximity: mapNear(address) } : { q: recallQuery(address), limit: '5', ...(how === 'country' ? { countries: address.country.toLowerCase() } : {}) }).toString()
  const get = (): Promise<Response> => fetch(url, { headers: { 'X-MapsHQ-Key': key }, signal: AbortSignal.timeout(15_000) })
  let response = await get()
  for (let tries = 1; ; tries++) {
    const wait = askAgainAfter(response.status, response.headers.get('Retry-After'), tries)
    if (wait === null)
      break
    if (response.status === 429)
      log.warn(`"${recallQuery(address)}" answered 429, asking again in ${wait} ms: ${await response.text()}`)
    await Bun.sleep(wait)
    response = await get()
  }
  // One search in ten thousand that runs into its time limit is a result, not the end of the run.
  if (response.status === 503)
    return { results: null, engineMs: null, degraded: false }
  if (!response.ok)
    throw new Error(`"${recallQuery(address)}" answered ${response.status}: ${await response.text()}`)
  return { results: (await response.json() as { results: RecallAnswer[] }).results, engineMs: engineMs(response.headers.get('Server-Timing')), degraded: response.headers.get('X-MapsHQ-Degraded') === '1' }
}

/** After how many letters the address's street is suggested, null when it never is. */
async function lettersToStreet(baseUrl: string, key: string, address: RecallAddress, searched: string | undefined): Promise<number | null> {
  for (const typed of typedSoFar(address)) {
    const { results } = await ask(baseUrl, key, address, { typed })
    if (results && showsStreet(address, results, searched))
      return typed.length
  }
  return null
}

export default defineCommand((cli) => {
  cli
    .command('bench:recall', 'Ask a release for real addresses it was not built from, on this machine')
    .option('--release <id>', 'Release id, a directory under config.mapshq.artifacts.path')
    .option('--overture <release>', 'Overture release the addresses are drawn from; config.mapshq.build.overtureRelease by default')
    .option('--per-country <n>', 'Addresses of each country, five times that for the United States', { default: 300 })
    .option('--out <file>', 'Write every address and its verdict to a JSON file, and the table beside it as .md')
    .action(async (options: { release?: string, overture?: string, perCountry?: number | string, out?: string }) => {
      const dir = join(tmpdir(), `mapshq-recall-${Date.now()}`)
      let stage: LocalSwapStage | null = null
      try {
        if (!options.release)
          throw new Error('--release is required')
        const perCountry = Number(options.perCountry ?? 300)
        if (!Number.isInteger(perCountry) || perCountry < 1)
          throw new Error(`--per-country is a whole number above zero, not ${options.perCountry}`)
        mkdirSync(dir, { recursive: true })
        const sampleFile = join(dir, 'sample.jsonl')
        await duckdbExec(recallSampleSql(options.overture ?? config.mapshq.build.overtureRelease, { perCountry, out: sampleFile }), { s3: true })
        const sample = (await Bun.file(sampleFile).text()).split('\n').filter(Boolean).map(line => JSON.parse(line) as RecallAddress)
        log.info(`${sample.length} addresses drawn`)
        const key = await benchKey('bench:recall')
        stage = new LocalSwapStage({ dir, releases: resolve(config.mapshq.artifacts.path), port: BENCH_PORT + 20, key })
        await stage.open(options.release, 'load')
        log.info(`the API serves ${options.release}`)
        const rows: RecallRow[] = []
        const write = (): string => {
          const report = recallMarkdown(rows, options.release!)
          if (options.out) {
            writeFileSync(options.out, JSON.stringify(rows))
            writeFileSync(options.out.replace(/(\.json)?$/, '.md'), report)
          }
          return report
        }
        for (const [i, address] of sample.entries()) {
          const asked = await ask(stage.baseUrl, key, address, 'country')
          const worldwide = await ask(stage.baseUrl, key, address, 'worldwide')
          const reverse = (await ask(stage.baseUrl, key, address, 'reverse')).results
          const verdict = asked.results ? judgeRecall(address, asked.results) : 'unanswered'
          const searched = streetFound(address, asked.results ?? [])
          const letters = i % TYPE_ONE_IN === 0 ? { letters: await lettersToStreet(stage.baseUrl, key, address, searched) } : {}
          const sameAddress = verdict !== 'house' && !!asked.results && sameAddressFar(address, asked.results)
          rows.push({ ...address, ...letters, reverse: reverse ? judgeReverse(address, reverse, searched) : 'unanswered', reverseAmong: reverseHasHouse(address, reverse ?? [], searched), gotReverse: reverse?.[0]?.text ?? null, verdict, worldwide: worldwide.results ? judgeRecall(address, worldwide.results) : 'unanswered', sameAddress, close: isClose(address, asked.results ?? []), got: asked.results?.[0]?.text ?? null, gotWorldwide: worldwide.results?.[0]?.text ?? null, engineMs: asked.engineMs, engineMsWorldwide: worldwide.engineMs, degraded: asked.degraded, degradedWorldwide: worldwide.degraded })
          if (rows.length % WRITE_EVERY === 0) {
            write()
            log.info(`${rows.length} of ${sample.length} addresses asked`)
          }
        }
        console.log(write())
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
      finally {
        await stage?.close().catch(() => {})
        rmSync(dir, { recursive: true, force: true })
      }
    })
})
