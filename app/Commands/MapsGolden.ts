// `buddy maps:golden`: the golden-query relevance suite (#59).
// Runs tests/golden/<cc>.jsonl (clean rows, expanded into prefix and one-typo
// variants) against the active release in this process, or against a running
// API with --base-url, prints recall@1, recall@5 and median keystrokes per
// country and class, and exits non-zero below the thresholds or the baseline.
// --sample <n> first writes <n> clean rows for --country from the active release;
// --mode chooses what they are (app/Search/goldenSampler.ts): full addresses,
// streets by name and locality (a street-level country such as Great Britain,
// #26), unit postcodes, or streets and postcodes half each.
// --pois runs tests/golden/poi.jsonl instead: well-known places with types=poi (#145).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import type { GoldenReport } from '../Search/golden'
import { evaluateGolden, expandRows, judgeGolden } from '../Search/golden'
import { GOLDEN_SAMPLE_MODES, sampleGoldenRows } from '../Search/goldenSampler'
import { GOLDEN_BASELINE, GOLDEN_DIR, httpInRelease, httpSearch, localSearch, readGoldenFile } from '../Search/goldenSearch'
import { readPointer } from '../Search/release'
import { closeRuntime } from '../Search/runtime'

const POI_FILE = join(GOLDEN_DIR, 'poi.jsonl')
const POI_BASELINE = join(GOLDEN_DIR, 'poi-baseline.json')

interface Options { country?: string, baseUrl?: string, key?: string, concurrency?: string, json?: boolean, sample?: string, mode?: string, seed?: string, pois?: boolean }

function printReport(r: GoldenReport): void {
  const parts = Object.entries(r.byClass).map(([cls, s]) => `${cls} ${(s!.recallAt1 * 100).toFixed(1)}% @1, ${(s!.recallAt5 * 100).toFixed(1)}% @5 (${s!.rows})`)
  log.info(`${r.country}: ${parts.join('; ')}; median keystrokes ${r.medianKeystrokes ?? 'n/a'}`)
  for (const f of r.failures.slice(0, 10)) log.info(`  miss [${f.class}] ${JSON.stringify(f.q)} rank ${f.rank ?? '-'}, expected ${f.expected ?? '-'}, got ${JSON.stringify(f.got?.map(h => h.text) ?? [])}`)
  if (r.absent?.length) log.info(`  not counted, the release does not have them (${r.absent.length}): ${r.absent.slice(0, 20).join('; ')}`)
}

export default defineCommand((cli) => {
  cli
    .command('maps:golden', 'Run the golden-query relevance suite')
    .option('--country <code>', 'Only this country (tests/golden/<cc>.jsonl)')
    .option('--base-url <url>', 'Query a running API instead of this process')
    .option('--key <key>', 'X-MapsHQ-Key to send with --base-url (an internal, non-billable key)')
    // Half of what the engine works on at once (config/mapshq.ts, typesense.maxInFlight):
    // the rest is for the people searching, who are refused when no slot frees.
    .option('--concurrency <n>', 'Rows searched at once with --base-url', { default: '2' })
    .option('--json', 'Print the reports as JSON')
    .option('--sample <n>', 'First write <n> clean rows for --country from the active release')
    .option('--mode <mode>', 'Sampling mode for --sample: address, street, postcode, street-and-postcode, place', { default: 'address' })
    .option('--seed <n>', 'Seed for sampling and typo variants', { default: '1' })
    .option('--pois', 'Run the points-of-interest rows (tests/golden/poi.jsonl) instead of the address rows')
    .action(async (options: Options) => {
      try {
        const seed = Number(options.seed ?? 1)
        if (options.sample) {
          if (!options.country) throw new Error('--sample needs --country')
          const pointer = readPointer()
          if (!pointer) throw new Error('no active release; run buddy maps:sample --load or buddy maps:load first')
          const mode = GOLDEN_SAMPLE_MODES.find(m => m === (options.mode ?? 'address'))
          if (!mode) throw new Error(`--mode must be one of ${GOLDEN_SAMPLE_MODES.join(', ')}`)
          const rows = await sampleGoldenRows(pointer.dir, { country: options.country, count: Number(options.sample), seed, mode })
          mkdirSync(GOLDEN_DIR, { recursive: true })
          const file = join(GOLDEN_DIR, `${options.country.toLowerCase()}.jsonl`)
          writeFileSync(file, `${rows.map(r => JSON.stringify(r)).join('\n')}\n`)
          log.info(`Wrote ${rows.length} clean rows from release ${pointer.release} to ${file}`)
        }

        const files = options.pois
          ? [POI_FILE]
          : readdirSync(GOLDEN_DIR).filter(f => /^[a-z]{2}\.jsonl$/.test(f))
            .filter(f => !options.country || f === `${options.country.toLowerCase()}.jsonl`)
            .map(f => join(GOLDEN_DIR, f))
        if (!files.length) throw new Error(`no golden files in ${GOLDEN_DIR}${options.country ? ` for ${options.country}` : ''}`)
        const clean = files.flatMap(f => readGoldenFile(f))
          .filter(r => !options.pois || !options.country || r.country === options.country.toUpperCase())
        const rows = expandRows(clean, seed)

        const http = { key: options.key, onDegraded: (q: string) => log.warn(`"${q}" was answered in part only, four times`), onUnreachable: (status: number) => log.warn(`the API could not be reached (HTTP ${status}) at ${new Date().toISOString()}; trying again`) }
        const search = options.baseUrl ? httpSearch(options.baseUrl, http) : await localSearch()
        // The rows may be newer than what a running API serves. A release being built has to have them all.
        const inRelease = options.baseUrl ? httpInRelease(options.baseUrl, http) : undefined
        const concurrency = options.baseUrl ? Number(options.concurrency ?? 2) : 1
        if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error('--concurrency must be a whole number from 1 to 16')
        // Printed as each country is done, so a run that is cut short still says what it found.
        const reports = await evaluateGolden(rows, search, { keystrokes: true, concurrency, inRelease, onReport: options.json ? undefined : printReport })
        const baselineFile = options.pois ? POI_BASELINE : GOLDEN_BASELINE
        const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : {}
        const verdict = judgeGolden(reports, config.mapshq.golden.thresholds, baseline, config.mapshq.golden.tolerance)

        if (options.json) {
          console.log(JSON.stringify({ reports, verdict }, null, 2))
        }
        else {
          for (const reason of verdict.reasons) log.error(reason)
        }
        process.exitCode = verdict.ok ? ExitCode.Success : ExitCode.FatalError
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
      finally {
        await closeRuntime()
      }
    })
})
