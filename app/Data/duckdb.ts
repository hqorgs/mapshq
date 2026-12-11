/**
 * The project's DuckDB (`pantry/.bin/duckdb`), driven as a child process.
 *
 * `duckdbExec` runs statements for their effect (COPY, CREATE); `duckdbRows`
 * streams a query's rows as objects without holding the result in memory,
 * which is how the builders read tens of millions of rows. BIGINT columns
 * that may exceed 2^53 (street ids) must be cast to VARCHAR in the query:
 * rows arrive as JSON.
 */

import { existsSync, mkdirSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { path } from '@stacksjs/path'

export interface DuckDbOptions {
  /** Load httpfs and point it at Overture's bucket region. Default false. */
  s3?: boolean
}

/**
 * Cap on DuckDB's spill files. A query that would spill more fails instead
 * of filling the disk; the build machine's working set is sized for it.
 */
export const DUCKDB_MAX_TEMP = '2GB'

/**
 * Memory per DuckDB process. Left to DuckDB's default (80% of RAM) a large
 * sort pushes the OS into swap, and swap files take free disk outside the
 * build directory; with a limit DuckDB spills to `temp_directory` instead,
 * where `DUCKDB_MAX_TEMP` bounds it. Scaled to 1 GB on <= 8 GiB hosts.
 */
export const DUCKDB_MEMORY_LIMIT = totalmem() <= 9 * 1024 * 1024 * 1024 ? '1GB' : '2GB'
/** Worker threads per DuckDB process; scaled to host CPUs (capped at 4) so 2-vCPU boxes hold half as many buffers. */
export const DUCKDB_THREADS = Math.max(1, Math.min(4, availableParallelism()))

/**
 * The Overture bucket is public and read anonymously. A secret without a key
 * is not enough: DuckDB then signs with whatever AWS_ACCESS_KEY_ID the process
 * has, and Overture's bucket refuses a key from another account (the index
 * builder holds the artifacts writer's key, #38). Empty credentials, scoped to
 * that bucket, keep its reads unsigned whatever the environment holds.
 */
export const OVERTURE_SECRET = 'CREATE OR REPLACE SECRET overture (TYPE s3, KEY_ID \'\', SECRET \'\', REGION \'us-west-2\', SCOPE \'s3://overturemaps-us-west-2\');'

function prelude(options: DuckDbOptions): string {
  const tmp = path.projectPath('storage/framework/cache/duckdb')
  mkdirSync(tmp, { recursive: true })
  const s3 = options.s3 ? `INSTALL httpfs; LOAD httpfs; ${OVERTURE_SECRET} ` : ''
  // json reads the NDJSON id maps Bun writes for the builders.
  // Disable the progress bar before INSTALL/LOAD so DuckDB 2.x never emits ANSI sequences into stdout.
  return `SET enable_progress_bar=false; INSTALL json; LOAD json; ${s3}SET preserve_insertion_order=false; SET temp_directory='${tmp}'; SET max_temp_directory_size='${DUCKDB_MAX_TEMP}'; SET memory_limit='${DUCKDB_MEMORY_LIMIT}'; SET threads=${DUCKDB_THREADS};`
}

function binary(): string {
  const local = path.projectPath('pantry/.bin/duckdb')
  if (existsSync(local))
    return local
  return Bun.which('duckdb') ?? local
}

/** Run statements; throws with DuckDB's message on failure. */
export async function duckdbExec(sql: string, options: DuckDbOptions = {}): Promise<void> {
  const proc = Bun.spawn([binary(), '-cmd', '.output /dev/null', '-cmd', prelude(options), '-cmd', '.output', '-c', sql], { stdout: 'ignore', stderr: 'pipe' })
  const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  if (code !== 0)
    throw new Error(`duckdb exited ${code}: ${err.trim()}`)
}

/** Stream the rows of one query. */
export async function* duckdbRows<T>(sql: string, options: DuckDbOptions = {}): AsyncGenerator<T> {
  // Run the prelude with `.output /dev/null` so `CREATE SECRET` never emits `{"Success":true}` before the query's rows.
  const proc = Bun.spawn([binary(), '-cmd', '.output /dev/null', '-cmd', prelude(options), '-cmd', '.output', '-jsonlines', '-c', sql], { stdout: 'pipe', stderr: 'pipe' })
  const stderr = new Response(proc.stderr).text()
  const decoder = new TextDecoder()
  let rest = ''
  let finished = false
  try {
    for await (const chunk of proc.stdout) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (line) yield JSON.parse(line) as T
      }
    }
    if (rest.trim()) yield JSON.parse(rest) as T
    finished = true
  }
  finally {
    if (!finished) proc.kill()
    const code = await proc.exited
    if (finished && code !== 0)
      throw new Error(`duckdb exited ${code}: ${(await stderr).trim()}`)
  }
}
