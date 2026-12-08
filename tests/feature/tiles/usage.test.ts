import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { createApiKey, revokeApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { http } from '@stacksjs/testing'
import { clearUsageCache, hqMeterReadings, usageReport } from '../../../app/Billing/usage'
import { collectTileUsage } from '../../../app/Tiles/usage'
import { testProject } from '../../fixtures/keys'

/**
 * Tile usage collection (#160): Analytics Engine's per-key counts, read back
 * into `tile_usage_hours` so that collecting the same hours again never
 * changes the totals, and shown wherever usage is.
 */

const sha = (key: string) => createHash('sha256').update(key).digest('hex')
const NOW = new Date('2026-12-07T10:20:00Z')

interface Point { key_hash: string, hour: string, kind: string, requests: number, bytes: number }

/** Analytics Engine, answering every query with the points inside its time range. */
function fakeAe(points: Point[]) {
  const queries: string[] = []
  const range = (sql: string): [number, number] => {
    const times = [...sql.matchAll(/toDateTime\('([^']+)'\)/g)].map(m => Date.parse(`${m[1]!.replace(' ', 'T')}Z`))
    return [times[0]!, times[1]!]
  }
  return {
    queries,
    points,
    ae: {
      async query(sql: string) {
        queries.push(sql)
        const [from, to] = range(sql)
        return { meta: [], rows: points.filter((p) => {
          const t = Date.parse(`${p.hour.replace(' ', 'T')}Z`)
          return t >= from && t < to
        }) }
      },
    },
  }
}

async function hours(keyId: number): Promise<Array<{ hour: string, tiles: number, tilejson: number, bytes: number }>> {
  const rows = await db.selectFrom('tile_usage_hours').select(['hour', 'tiles', 'tilejson', 'bytes']).where('api_key_id', '=', keyId).execute() as Array<Record<string, unknown>>
  return rows.map(r => ({ hour: String(r.hour), tiles: Number(r.tiles), tilejson: Number(r.tilejson), bytes: Number(r.bytes) })).sort((a, b) => a.hour.localeCompare(b.hour))
}

describe('collecting tile usage (#160)', () => {
  const project = { teamId: 0, projectId: 0 }
  const keys: Record<string, { plaintext: string, id: number, hash: string }> = {}
  const settings = config.mapshq.tiles.usage
  const before = { ...settings }

  beforeAll(async () => {
    await refreshDatabase()
    Object.assign(project, await testProject('Tile Usage'))
    for (const name of ['map', 'old']) {
      const created = await createApiKey({ owner: { type: 'Project', id: project.projectId }, name, kind: 'publishable', scopes: ['tiles'], allowedOrigins: ['https://shop.example'] })
      keys[name] = { plaintext: created.plaintext, id: created.key.id, hash: sha(created.plaintext) }
    }
    await revokeApiKey(keys.old!.id)
  })

  beforeEach(async () => {
    await db.deleteFrom('tile_usage_hours').execute()
    await db.deleteFrom('tile_usage_cursors').execute()
    clearUsageCache()
  })

  afterAll(() => {
    Object.assign(settings, before)
  })

  it('writes each key\'s hours, and collecting them again changes nothing', async () => {
    const { ae } = fakeAe([
      { key_hash: keys.map!.hash, hour: '2026-12-07 08:00:00', kind: 'tile', requests: 100, bytes: 5000 },
      { key_hash: keys.map!.hash, hour: '2026-12-07 08:00:00', kind: 'tilejson', requests: 2, bytes: 800 },
      { key_hash: keys.map!.hash, hour: '2026-12-07 09:00:00', kind: 'tile', requests: 40, bytes: 2000 },
      // A revoked key's traffic from before it was revoked still counts.
      { key_hash: keys.old!.hash, hour: '2026-12-07 08:00:00', kind: 'tile', requests: 5, bytes: 50 },
      // Another app's key, or one since deleted.
      { key_hash: 'f'.repeat(64), hour: '2026-12-07 08:00:00', kind: 'tile', requests: 9, bytes: 90 },
    ])

    const first = await collectTileUsage({ ae, now: NOW })
    expect(first).toMatchObject({ written: 3, unknownKeys: 1, from: '2026-12-07T07:00:00.000Z', to: '2026-12-07T10:15:00.000Z', cursor: '2026-12-07T10:00:00.000Z' })
    const written = await hours(keys.map!.id)
    expect(written).toEqual([
      { hour: '2026-12-07T08', tiles: 100, tilejson: 2, bytes: 5800 },
      { hour: '2026-12-07T09', tiles: 40, tilejson: 0, bytes: 2000 },
    ])
    expect(await hours(keys.old!.id)).toEqual([{ hour: '2026-12-07T08', tiles: 5, tilejson: 0, bytes: 50 }])

    // A retry, or the next run reading the same hours: the same totals.
    await collectTileUsage({ ae, now: NOW })
    await collectTileUsage({ ae, now: new Date(NOW.getTime() + 60_000) })
    expect(await hours(keys.map!.id)).toEqual(written)
  })

  it('picks up a late data point the next time its hour is read', async () => {
    const fake = fakeAe([{ key_hash: keys.map!.hash, hour: '2026-12-07 10:00:00', kind: 'tile', requests: 10, bytes: 100 }])
    await collectTileUsage({ ae: fake.ae, now: NOW })
    expect(await hours(keys.map!.id)).toEqual([{ hour: '2026-12-07T10', tiles: 10, tilejson: 0, bytes: 100 }])

    // The hour went on, and an earlier hour's point arrived late.
    fake.points.splice(0, 1, { key_hash: keys.map!.hash, hour: '2026-12-07 10:00:00', kind: 'tile', requests: 25, bytes: 250 })
    fake.points.push({ key_hash: keys.map!.hash, hour: '2026-12-07 09:00:00', kind: 'tile', requests: 3, bytes: 30 })
    await collectTileUsage({ ae: fake.ae, now: new Date('2026-12-07T10:40:00Z') })
    expect(await hours(keys.map!.id)).toEqual([
      { hour: '2026-12-07T09', tiles: 3, tilejson: 0, bytes: 30 },
      { hour: '2026-12-07T10', tiles: 25, tilejson: 0, bytes: 250 },
    ])
  })

  it('catches up from the cursor after a gap, a slice per run', async () => {
    Object.assign(settings, { maxHoursPerRun: 24 })
    const fake = fakeAe([
      { key_hash: keys.map!.hash, hour: '2026-12-05 12:00:00', kind: 'tile', requests: 1, bytes: 1 },
      { key_hash: keys.map!.hash, hour: '2026-12-06 12:00:00', kind: 'tile', requests: 2, bytes: 2 },
    ])
    await db.insertInto('tile_usage_cursors').values({ source: 'analytics_engine', collected_until: '2026-12-05T00:00:00.000Z' }).execute()

    const first = await collectTileUsage({ ae: fake.ae, now: NOW })
    expect(first.cursor).toBe('2026-12-06T00:00:00.000Z')
    const second = await collectTileUsage({ ae: fake.ae, now: NOW })
    expect(second.from).toBe('2026-12-06T00:00:00.000Z')
    expect((await hours(keys.map!.id)).map(h => h.hour)).toEqual(['2026-12-05T12', '2026-12-06T12'])
    Object.assign(settings, { maxHoursPerRun: before.maxHoursPerRun })
  })

  it('does nothing without an account and token', async () => {
    Object.assign(settings, { accountId: '', apiToken: '' })
    const result = await collectTileUsage({ now: NOW })
    expect(result.skipped).toBe('not_configured')
    expect(await db.selectFrom('tile_usage_cursors').selectAll().execute()).toEqual([])
    Object.assign(settings, { accountId: before.accountId, apiToken: before.apiToken })
  })

  it('shows tiles in the usage report, the HQ readings and GET /v1/usage, unlimited', async () => {
    const day = new Date()
    const hour = `${day.toISOString().slice(0, 10)} 00:00:00`
    const { ae } = fakeAe([{ key_hash: keys.map!.hash, hour, kind: 'tile', requests: 321, bytes: 9999 }])
    await collectTileUsage({ ae, now: new Date(Date.parse(`${hour.replace(' ', 'T')}Z`) + 3_600_000) })

    const report = await usageReport(project.teamId, { daily: true })
    expect(report.tiles).toMatchObject({ requests: 321, tilejson: 0, bytes: 9999 })
    expect(report.tiles.collectedUntil).toBeString()
    expect(report.tiles.daily).toEqual([{ day: day.toISOString().slice(0, 10), requests: 321, tilejson: 0, bytes: 9999 }])

    const readings = await hqMeterReadings(project.teamId)
    expect(readings.find(r => r.meter === 'tiles')).toMatchObject({ used: 321, limit: null })

    clearUsageCache()
    const read = await createApiKey({ owner: { type: 'Project', id: project.projectId }, name: 'usage read', kind: 'secret', scopes: ['usage:read'] })
    const res = await http.get('/v1/usage', { headers: { 'X-MapsHQ-Key': read.plaintext } })
    expect(res.status).toBe(200)
    expect((await res.json() as { tiles: { requests: number } }).tiles.requests).toBe(321)
  })
})
