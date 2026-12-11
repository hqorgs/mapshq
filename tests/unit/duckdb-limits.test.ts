import { afterEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { DUCKDB_MAX_TEMP, DUCKDB_MEMORY_LIMIT, DUCKDB_THREADS, duckdbLimits } from '../../app/Data/duckdb'

const build = config.mapshq.build as { duckdb: { memoryLimit: string, maxTemp: string, threads: string } }
const saved = { ...build.duckdb }
afterEach(() => { build.duckdb = { ...saved } })

describe('DuckDB limits', () => {
  it('keeps the small-host defaults when nothing is set', () => {
    build.duckdb = { memoryLimit: '', maxTemp: '', threads: '' }
    expect(duckdbLimits()).toEqual({ memoryLimit: DUCKDB_MEMORY_LIMIT, maxTemp: DUCKDB_MAX_TEMP, threads: DUCKDB_THREADS })
  })

  it('takes the machine\'s own limits on the index builder (#38)', () => {
    // A full build's large countries ran out of 2 GB on a 64 GB builder.
    build.duckdb = { memoryLimit: '24GB', maxTemp: '350GB', threads: '16' }
    expect(duckdbLimits()).toEqual({ memoryLimit: '24GB', maxTemp: '350GB', threads: 16 })
  })

  it('ignores a thread count that is not a positive whole number', () => {
    build.duckdb = { memoryLimit: '', maxTemp: '', threads: 'many' }
    expect(duckdbLimits().threads).toBe(DUCKDB_THREADS)
  })
})
