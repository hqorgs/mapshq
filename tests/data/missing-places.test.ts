import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbPlan, duckdbRows } from '../../app/Data/duckdb'
import { findMissingPlaces, missingPlacesSql, placedRowsSql } from '../../app/Data/MissingPlaces'
import { quoteSql } from '../../app/Data/Staging'

setDefaultTimeout(60_000)

describe('the places of addresses that name none', () => {
  let root: string
  let rows: string
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'missing-places-'))
    rows = `read_parquet(${quoteSql(join(root, 'rows.parquet'))})`
    // A road along the border of two provinces, a house every 11 metres: one in ten names no town, one in twenty no province either.
    await duckdbExec(`COPY (SELECT i AS id, 'CA' AS country, CASE WHEN i % 20 = 0 THEN NULL WHEN i % 2 = 0 THEN 'AB' ELSE 'SK' END AS region, 'Border Road' AS street,
      CASE WHEN i % 10 = 0 THEN NULL WHEN i % 2 = 0 THEN 'Lloydminster' ELSE 'Maidstone' END AS locality, NULL::VARCHAR AS postal_city, NULL::VARCHAR AS post_town, NULL::VARCHAR AS postcode,
      53.0 + i * 0.0001 AS lat, -110.0 AS lon FROM range(4000) t(i)) TO ${quoteSql(join(root, 'rows.parquet'))} (FORMAT parquet)`)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('come from the neighbour of the same region, or of any where a row names none', async () => {
    const places = join(root, 'places.parquet')
    expect(await findMissingPlaces(rows, places)).toEqual({ missing: 400, placed: 400 })
    const placed = await Array.fromAsync(duckdbRows<{ named: boolean, region: string, locality: string, n: number }>(
      `SELECT id % 20 <> 0 AS named, region, locality, count(*)::INTEGER AS n FROM ${placedRowsSql(rows, places)} WHERE id % 10 = 0 GROUP BY ALL ORDER BY ALL`))
    // Every row that names its province stays in it, though the nearest house is across the border.
    expect(placed.filter(row => row.named)).toEqual([{ named: true, region: 'AB', locality: 'Lloydminster', n: 200 }])
    // The others take town and province of one house, never a mix.
    for (const row of placed.filter(row => !row.named))
      expect(['AB Lloydminster', 'SK Maidstone']).toContain(`${row.region} ${row.locality}`)
  })

  it('are found without comparing every row with every other, which took four hours for the US', async () => {
    const statements = missingPlacesSql(rows, join(root, 'planned.parquet')).split(/;\s*(?:\n|$)/).map(s => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean)
    expect(statements.length).toBeGreaterThan(5)
    for (const [i, statement] of statements.entries()) {
      const plan = await duckdbPlan(`SELECT 1; ${[...statements.slice(0, i), `EXPLAIN ${statement}`].join('; ')}`)
      expect({ statement, comparesAll: /NL_JOIN|NESTED_LOOP_JOIN/.test(plan) }).toEqual({ statement, comparesAll: false })
    }
  })
})
