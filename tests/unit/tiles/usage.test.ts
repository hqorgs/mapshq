import { describe, expect, it } from 'bun:test'
import { collectionWindow, floorHour, hourKey, readTileUsage, tileUsageQuery } from '../../../app/Tiles/usage'

const SETTINGS = { lookbackHours: 3, settleMinutes: 5, maxHoursPerRun: 72 }
const at = (iso: string) => new Date(iso)
const iso = (window: { from: Date, to: Date, cursor: Date }) => ({ from: window.from.toISOString(), to: window.to.toISOString(), cursor: window.cursor.toISOString() })
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

describe('the hours a collection reads (#160)', () => {
  it('reads the look-back up to a few minutes ago, and comes back for the open hour', () => {
    expect(iso(collectionWindow(at('2026-12-07T10:20:00Z'), null, SETTINGS))).toEqual({
      from: '2026-12-07T07:00:00.000Z',
      to: '2026-12-07T10:15:00.000Z',
      cursor: '2026-12-07T10:00:00.000Z',
    })
  })

  it('starts at the cursor when it is behind the look-back, and catches up a slice at a time', () => {
    const first = collectionWindow(at('2026-12-07T10:20:00Z'), at('2026-12-01T00:00:00Z'), SETTINGS)
    expect(iso(first)).toEqual({ from: '2026-12-01T00:00:00.000Z', to: '2026-12-04T00:00:00.000Z', cursor: '2026-12-04T00:00:00.000Z' })
    const second = collectionWindow(at('2026-12-07T10:30:00Z'), first.cursor, SETTINGS)
    expect(second.from.toISOString()).toBe('2026-12-04T00:00:00.000Z')
  })

  it('reads the look-back again when the cursor is recent, for late data points', () => {
    const window = collectionWindow(at('2026-12-07T10:20:00Z'), at('2026-12-07T10:00:00Z'), SETTINGS)
    expect(window.from.toISOString()).toBe('2026-12-07T07:00:00.000Z')
  })

  it('never reaches past what Analytics Engine keeps', () => {
    const window = collectionWindow(at('2026-12-07T10:20:00Z'), at('2026-01-01T00:00:00Z'), SETTINGS)
    expect(window.from.getTime()).toBeGreaterThan(at('2026-09-08T00:00:00Z').getTime())
  })

  it('reads at least one hour, and nothing before the settle time has passed', () => {
    const window = collectionWindow(at('2026-12-07T10:02:00Z'), null, { lookbackHours: 0, settleMinutes: 5, maxHoursPerRun: 0 })
    expect(iso(window)).toEqual({ from: '2026-12-07T09:00:00.000Z', to: '2026-12-07T09:57:00.000Z', cursor: '2026-12-07T09:00:00.000Z' })
  })

  it('names hours as YYYY-MM-DDTHH, UTC', () => {
    expect(hourKey(floorHour(at('2026-12-07T10:59:59.999Z')))).toBe('2026-12-07T10')
  })
})

describe('the Analytics Engine query', () => {
  it('counts served responses per key, hour and kind, sampled', () => {
    const sql = tileUsageQuery('mapshq_tile_usage', at('2026-12-07T07:00:00Z'), at('2026-12-07T10:15:00Z'))
    expect(sql).toContain('FROM mapshq_tile_usage')
    expect(sql).toContain('SUM(_sample_interval) AS requests')
    expect(sql).toContain('SUM(_sample_interval * double2) AS bytes')
    expect(sql).toContain('timestamp >= toDateTime(\'2026-12-07 07:00:00\') AND timestamp < toDateTime(\'2026-12-07 10:15:00\')')
    expect(sql).toContain('blob3 IN (\'200\', \'204\', \'206\', \'304\')')
    expect(sql).toContain('GROUP BY key_hash, hour, kind')
  })

  it('refuses a dataset name that is not a plain identifier', () => {
    expect(() => tileUsageQuery('tiles; DROP', new Date(), new Date())).toThrow('plain identifier')
  })
})

describe('reading tile usage', () => {
  it('folds kinds into one row per key and hour, and reads a long span a day at a time', async () => {
    const queries: string[] = []
    const ae = {
      async query(sql: string) {
        queries.push(sql)
        if (queries.length > 1)
          return { meta: [], rows: [{ key_hash: HASH_A, hour: '2026-12-08 01:00:00', kind: 'tile', requests: 2, bytes: 10 }] }
        return {
          meta: [],
          rows: [
            { key_hash: HASH_A, hour: '2026-12-07 07:00:00', kind: 'tile', requests: 120, bytes: 4096.4 },
            { key_hash: HASH_A, hour: '2026-12-07 07:00:00', kind: 'tilejson', requests: 3, bytes: 900 },
            { key_hash: HASH_A, hour: '2026-12-07 07:00:00', kind: 'archive', requests: 1, bytes: 100 },
            { key_hash: HASH_B.toUpperCase(), hour: '2026-12-07 08:00:00', kind: 'tile', requests: 7, bytes: 70 },
            { key_hash: 'not-a-hash', hour: '2026-12-07 08:00:00', kind: 'tile', requests: 1, bytes: 1 },
          ],
        }
      },
    }

    const rows = await readTileUsage(ae as never, 'mapshq_tile_usage', at('2026-12-07T00:00:00Z'), at('2026-12-08T02:00:00Z'))

    expect(queries).toHaveLength(2)
    expect(rows).toEqual([
      { keyHash: HASH_A, hour: '2026-12-07T07', tiles: 120, tilejson: 3, bytes: 5096 },
      { keyHash: HASH_B, hour: '2026-12-07T08', tiles: 7, tilejson: 0, bytes: 70 },
      { keyHash: HASH_A, hour: '2026-12-08T01', tiles: 2, tilejson: 0, bytes: 10 },
    ])
  })
})
