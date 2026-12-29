import { describe, expect, it } from 'bun:test'
import { duckdbRows } from '../../app/Data/duckdb'
import { meanSql } from '../../app/Data/Staging'

describe('the mean of a column of degrees (#369)', () => {
  it('does not depend on the order of the rows, as a sum of fractions does', async () => {
    const degrees = Array.from({ length: 999 }, (_, i) => (43.2 + Math.sin(i) / 7).toFixed(7))
    const mean = async (values: string[]): Promise<{ even: number, plain: number }> =>
      (await Array.fromAsync(duckdbRows<{ even: number, plain: number }>(`SET threads = 1; SELECT ${meanSql('lat')} AS even, avg(lat) AS plain FROM (VALUES ${values.map(v => `(${v}::DOUBLE)`).join(', ')}) t(lat)`)))[0]!
    const there = await mean(degrees)
    const back = await mean([...degrees].reverse())
    expect(back.even).toBe(there.even)
    expect(there.even).toBeCloseTo(there.plain, 9)
  })
})
