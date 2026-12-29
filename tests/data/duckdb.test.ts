import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbPlan, duckdbRows } from '../../app/Data/duckdb'

describe('DuckDB as a child process (#457)', () => {
  // Linux takes no single argument over 128 KB.
  const long = 'x'.repeat(300_000)

  it('runs a query longer than a command line may be', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-duckdb-'))
    try {
      const file = join(dir, 'length.txt')
      await duckdbExec(`CREATE TABLE t AS SELECT length('${long}') AS n; COPY t TO '${file}' (HEADER false)`)
      expect(readFileSync(file, 'utf8').trim()).toBe('300000')
      expect(await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT length('${long}') AS n`))).toEqual([{ n: 300_000 }])
      expect(await duckdbPlan(`SELECT length('${long}') AS n`)).toContain('PROJECTION')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('gives only the rows of the query, whatever is in its strings and comments', async () => {
    const sql = `-- don't stop; here
      SELECT 'a;
.quit
b' AS s, 1 AS n
      UNION ALL SELECT 'it''s -- text', 2 ORDER BY n -- the end`
    expect(await Array.fromAsync(duckdbRows(sql))).toEqual([{ s: 'a;\n.quit\nb', n: 1 }, { s: 'it\'s -- text', n: 2 }])
  })

  it('stops at the first statement that fails, and says why', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-duckdb-'))
    try {
      const file = join(dir, 'after.txt')
      await expect(duckdbExec(`SELECT * FROM nowhere; COPY (SELECT 1) TO '${file}'`)).rejects.toThrow(/nowhere/)
      expect(await Bun.file(file).exists()).toBe(false)
      await expect(Array.fromAsync(duckdbRows('SELECT * FROM nowhere'))).rejects.toThrow(/nowhere/)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
