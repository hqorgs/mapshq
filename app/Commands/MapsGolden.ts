// `buddy maps:golden`: the golden-query relevance suite (#59).
// Runs tests/golden/<cc>.jsonl (clean rows, expanded into prefix and one-typo
// variants) against the active release in this process, or against a running
// API with --base-url, prints recall@1, recall@5 and median keystrokes per
// country and class, and exits non-zero below the thresholds or the baseline.
// --sample <n> first writes <n> clean rows for --country from the active release.
import type { GoldenHit, GoldenRow, GoldenSearch } from '../Search/golden'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { evaluateGolden, expandRows, judgeGolden } from '../Search/golden'
import { sampleGoldenRows } from '../Search/goldenSampler'
import { readPointer } from '../Search/release'
import { closeRuntime, suggestConfig, suggestDeps } from '../Search/runtime'
import { suggest } from '../Search/suggest'

export const GOLDEN_DIR = 'tests/golden'
const BASELINE = join(GOLDEN_DIR, 'baseline.json')

interface Options { country?: string, baseUrl?: string, json?: boolean, sample?: string, seed?: string }

export function readGoldenFile(file: string): GoldenRow[] {
  return readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l) as GoldenRow)
}

/** Search through the pipeline in this process. */
async function localSearch(): Promise<GoldenSearch> {
  const deps = await suggestDeps()
  const cfg = suggestConfig()
  return async ({ q, proximity, countries }) => {
    const { body } = await suggest({ q, params: { limit: 5, ...(proximity ? { proximity } : {}), ...(countries ? { countries } : {}) } }, deps, cfg)
    return body.results.map(r => ({ id: (r as { id?: string }).id, text: r.text }) as GoldenHit)
  }
}

/** Search through a running API. */
function httpSearch(baseUrl: string): GoldenSearch {
  return async ({ q, proximity, countries }) => {
    const url = new URL('/v1/suggest', baseUrl)
    url.searchParams.set('q', q)
    url.searchParams.set('limit', '5')
    if (proximity) url.searchParams.set('proximity', `${proximity.lat},${proximity.lng}`)
    if (countries) url.searchParams.set('countries', countries.join(','))
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url.pathname}?q=${q}: HTTP ${res.status}`)
    const body = await res.json() as { results: Array<{ id?: string, text: string }> }
    return body.results.map(r => ({ id: r.id, text: r.text }))
  }
}

export default defineCommand((cli) => {
  cli
    .command('maps:golden', 'Run the golden-query relevance suite')
    .option('--country <code>', 'Only this country (tests/golden/<cc>.jsonl)')
    .option('--base-url <url>', 'Query a running API instead of this process')
    .option('--json', 'Print the reports as JSON')
    .option('--sample <n>', 'First write <n> clean rows for --country from the active release')
    .option('--seed <n>', 'Seed for sampling and typo variants', { default: '1' })
    .action(async (options: Options) => {
      try {
        const seed = Number(options.seed ?? 1)
        if (options.sample) {
          if (!options.country) throw new Error('--sample needs --country')
          const pointer = readPointer()
          if (!pointer) throw new Error('no active release; run buddy maps:sample --load or buddy maps:load first')
          const rows = sampleGoldenRows(pointer.dir, { country: options.country, count: Number(options.sample), seed })
          mkdirSync(GOLDEN_DIR, { recursive: true })
          const file = join(GOLDEN_DIR, `${options.country.toLowerCase()}.jsonl`)
          writeFileSync(file, `${rows.map(r => JSON.stringify(r)).join('\n')}\n`)
          log.info(`Wrote ${rows.length} clean rows from release ${pointer.release} to ${file}`)
        }

        const files = readdirSync(GOLDEN_DIR).filter(f => /^[a-z]{2}\.jsonl$/.test(f))
          .filter(f => !options.country || f === `${options.country.toLowerCase()}.jsonl`)
        if (!files.length) throw new Error(`no golden files in ${GOLDEN_DIR}${options.country ? ` for ${options.country}` : ''}`)
        const rows = expandRows(files.flatMap(f => readGoldenFile(join(GOLDEN_DIR, f))), seed)

        const search = options.baseUrl ? httpSearch(options.baseUrl) : await localSearch()
        const reports = await evaluateGolden(rows, search, { keystrokes: true })
        const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}
        const verdict = judgeGolden(reports, config.mapshq.golden.thresholds, baseline, config.mapshq.golden.tolerance)

        if (options.json) {
          console.log(JSON.stringify({ reports, verdict }, null, 2))
        }
        else {
          for (const r of reports) {
            const parts = Object.entries(r.byClass).map(([cls, s]) => `${cls} ${(s!.recallAt1 * 100).toFixed(1)}% @1, ${(s!.recallAt5 * 100).toFixed(1)}% @5 (${s!.rows})`)
            log.info(`${r.country}: ${parts.join('; ')}; median keystrokes ${r.medianKeystrokes ?? 'n/a'}`)
            for (const f of r.failures.slice(0, 10)) log.info(`  miss [${f.class}] ${JSON.stringify(f.q)} rank ${f.rank ?? '-'}`)
          }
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
