import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { conflateCountry, conflatedFile, streetKeysFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import type { House } from '../../app/Data/Misspelt'
import { goesOn, housesInCommon, joinMisspelt } from '../../app/Data/Misspelt'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'

setDefaultTimeout(60_000)

/** Houses along a street that runs north, 10 m apart per number, `east` metres to the side. */
const street = (numbers: readonly number[], east = 0, north = 0): House[] => numbers.map(n => [n, '', 40 + (n * 10 + north) / 111_195, -3 + east / (111_195 * Math.cos(40 * Math.PI / 180))])
const upTo = (n: number, step = 1): number[] => Array.from({ length: n }, (_, i) => 1 + i * step)

describe('one street with a letter wrong for some of its houses (#483)', () => {
  it('goes by the houses: the same buildings, or the numbers the other lacks', () => {
    // Every building twice, a few metres apart.
    expect(housesInCommon(street([1, 3, 5]), street(upTo(9), 5), 'IT')).toBe(3)
    // Its one house stands between those of the other.
    expect(housesInCommon(street([4]), street([1, 2, 3, 5, 6]), 'ES')).toBe(1)
    // Beside each other with the same numbers: Eichenweg and Eschenweg.
    expect(housesInCommon(street(upTo(7)), street(upTo(9), 45), 'ES')).toBe(0)
    // Numbers that go on from the other's, where a register has few letters wrong: Berkenwede and Beukenwede.
    expect(housesInCommon(street([4]), street([1, 2, 3, 5, 6]), 'NL')).toBe(0)
    // American numbers jump: the house is on the line between the ones before and after it, and not in the next street.
    expect(housesInCommon(street([25]), street([1, 13, 39]), 'US')).toBe(1)
    expect(housesInCommon(street([25], 70), street([1, 13, 39]), 'US')).toBe(0)
    // On the other side of the town, and with a number the other has elsewhere.
    expect(housesInCommon(street([4], 5000), street([1, 2, 3, 5, 6]), 'ES')).toBe(0)
    expect(housesInCommon(street([4, 6], 0, 200), street([3, 4, 5, 6]), 'ES')).toBe(0)
  })

  it('knows a Mexican street that goes on under another spelling', () => {
    const [low, high] = [street(upTo(20, 2)), street(upTo(20, 2).map(n => n + 42))]
    expect(housesInCommon(low, high, 'MX')).toBe(1)
    expect(housesInCommon(high, low, 'MX')).toBe(1)
    expect(housesInCommon(low, high, 'ES')).toBe(0)
    // One number far off the others, as a form was misread.
    expect(goesOn([...low, [19_451_945, '', 40, -3]], high)).toBe(true)
    // The next block over, on to another number, and back the way it came.
    expect(goesOn(low, street(upTo(20, 2).map(n => n + 42), 250))).toBe(false)
    expect(goesOn(low, street(upTo(20, 2).map(n => n + 142), 0, -1000))).toBe(false)
    expect(goesOn(low, high.map(([n], i) => [n, '', low[19 - i]![2], -2.9995]))).toBe(false)
    // Round the corner.
    expect(goesOn(low, high.map(([n], i) => [n, '', low[19]![2], -3 + i / 4000]))).toBe(false)
    expect(goesOn(low, high.slice(0, 3))).toBe(false)
  })

  it('joins the one with fewer houses to the one that has most in common with it', () => {
    const houses = new Map<string, readonly House[]>([['1', street([4])], ['2', street([1, 2, 3, 5, 6])], ['3', street([1, 2, 3])], ['4', street([7, 8], 3)]])
    expect([...joinMisspelt([{ a: '1', b: '2', one: 'basero', other: 'rasero' }], houses, 'ES')]).toEqual([['1', '2']])
    // A chain ends at the street with most houses.
    expect(joinMisspelt([{ a: '1', b: '3', one: 'basero', other: 'raseros' }, { a: '2', b: '3', one: 'rasero', other: 'raseros' }], houses, 'ES')).toEqual(new Map([['1', '2'], ['3', '2']]))
    // Two that fit as well, a street without houses, and two words that are both right.
    expect(joinMisspelt([{ a: '1', b: '2', one: 'pino', other: 'pinos' }, { a: '1', b: '3', one: 'pino', other: 'pinar' }], houses, 'ES').size).toBe(0)
    expect(joinMisspelt([{ a: '1', b: '9', one: 'pino', other: 'pinos' }], houses, 'ES').size).toBe(0)
    expect(joinMisspelt([{ a: '1', b: '2', one: 'junio', other: 'julio' }], houses, 'ES').size).toBe(0)
  })

  describe('in a country', () => {
    let root: string
    beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-misspelt-')) })
    afterAll(() => rmSync(root, { recursive: true, force: true }))

    it('gives the houses of a misspelt street the id of the right one, and leaves its neighbour alone', async () => {
      const stage = join(root, 'stage', 'country=ES')
      mkdirSync(stage, { recursive: true })
      const rows = [
        ...street([1, 3, 5, 7, 9]).map(h => ['CALLE PINTOR MIGUEL RASERO', h] as const),
        ...street([11]).map(h => ['CALLE PINTOR MIGUEL BASERO', h] as const),
        ...street(upTo(6), 500).map(h => ['CALLE PRADERAS DE IRAK', h] as const),
        ...street(upTo(5), 545).map(h => ['CALLE PRADERAS DE IRAN', h] as const),
      ]
      const values = rows.map(([name, [number, , lat, lon]], i) =>
        `('reg', 'r${i}', 'ES', 'Córdoba', NULL::VARCHAR, 'Doña Mencía', NULL::VARCHAR, '14860', '${name}', '${number}', NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'rooftop', false, NULL::VARCHAR)`).join(', ')
      await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'reg.parquet')}' (FORMAT parquet)`)
      const { report } = await conflateCountry({ buildDir: root, country: 'ES', sources: sourceTable([{ slug: 'reg', provider: 'national' }]) })
      expect(report).toMatchObject({ rowsIn: 17, addresses: 17, duplicatesRemoved: 0, streets: 3, respelled: 1 })
      const streets = await Array.fromAsync(duckdbRows<{ street_fold: string, houses: number, names: number }>(`SELECT street_fold, count(*)::INTEGER AS houses, count(DISTINCT street)::INTEGER AS names FROM read_parquet('${conflatedFile(root, 'ES')}') GROUP BY 1, street_id ORDER BY 1`))
      expect(streets).toEqual([
        { street_fold: 'calle pintor miguel rasero', houses: 6, names: 2 },
        { street_fold: 'calle praderas de irak', houses: 6, names: 1 },
        { street_fold: 'calle praderas de iran', houses: 5, names: 1 },
      ])
      // The misspelt name has no key of its own left.
      expect(await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*)::INTEGER AS n FROM read_parquet('${streetKeysFile(root, 'ES')}')`))).toEqual([{ n: 3 }])
    })
  })
})
