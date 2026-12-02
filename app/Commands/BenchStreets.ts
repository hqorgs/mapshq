// `buddy bench:streets`: benchmark B0 (#4). Counts Tier 1 street documents
// for the launch countries straight from the public Overture addresses theme.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import type { CountryCount, SplitBounds } from '../Data/bench/streets'
import { countsSql, renderReport, splitSql } from '../Data/bench/streets'

interface Options {
  release: string
  splitCountry: string
  out: string
}

async function duckdb<T>(sql: string): Promise<T[]> {
  const bin = path.projectPath('pantry/.bin/duckdb')
  const proc = Bun.spawn([bin, '-json', '-c', `INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'; SET preserve_insertion_order=false; SET temp_directory='${path.projectPath('storage/framework/cache/duckdb')}'; ${sql}`], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code !== 0)
    throw new Error(`duckdb exited ${code}: ${err.trim()}`)
  return JSON.parse(out.trim() || '[]') as T[]
}

export default defineCommand((cli) => {
  cli
    .command('bench:streets', 'Benchmark B0: count street documents per launch country from Overture addresses')
    .option('--release <release>', 'Overture release id, e.g. 2026-11-18.0', { default: '2026-11-18.0' })
    .option('--split-country <code>', 'Country used to measure the 1.5 km split factor', { default: 'FR' })
    .option('--out <file>', 'Report path', { default: 'docs/benchmarks/b0.md' })
    .action(async (options: Options) => {
      try {
        const query = countsSql(options.release)
        const splitQuery = splitSql(options.release, options.splitCountry)
        log.info(`Counting street keys in Overture ${options.release} (reads the needed columns of every file)...`)
        const counts = (await duckdb<CountryCount>(query)).map(c => ({ ...c, addresses: Number(c.addresses), street_keys: Number(c.street_keys), no_street: Number(c.no_street), no_number: Number(c.no_number) }))
        log.info(`Measuring split bounds on ${options.splitCountry}...`)
        const [split] = await duckdb<Omit<SplitBounds, 'country'>>(splitQuery)
        if (!split)
          throw new Error(`No split bounds returned for ${options.splitCountry}`)
        const report = renderReport({
          release: options.release,
          counts,
          split: { country: options.splitCountry, keys: Number(split.keys), keys_fine: Number(split.keys_fine), keys_coarse: Number(split.keys_coarse) },
          query,
          splitQuery,
          measuredAt: new Date().toISOString().slice(0, 10),
        })
        await Bun.write(path.projectPath(options.out), report)
        log.success(`Wrote ${options.out}`)
        { process.exitCode = ExitCode.Success; return }
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
