import { beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { runShutdownHooks } from '@stacksjs/router'
import { http } from '@stacksjs/testing'
import type { EndpointMeter } from '../../../app/Billing/meter'
import { BILLING_METER_OF, flushUsage, INTERNAL_SCOPE } from '../../../app/Billing/meter'
import { forgetResults, resultCacheStats } from '../../../app/Search/ResultCache'
import Project from '../../../app/Models/Project'
import { freshBillingState } from '../../fixtures/billing'
import { testProject } from '../../fixtures/keys'

/**
 * Metering is exact (#75): a recorded request log, replayed through the API,
 * leaves exactly the counts the log implies in `usage_counters` (per team and
 * month) and `usage_daily` (per key, endpoint meter and day), and nothing is
 * written until the counters flush. The log repeats the same queries, so
 * almost every answer comes from the result cache (#60): a cached answer is
 * billed exactly like one the engine computed.
 */

interface Entry {
  path: string
  query?: Record<string, string>
  key: 'main' | 'second' | 'internal' | 'bogus'
  status: number
  /** What the request should count, or null for nothing. */
  meter: EndpointMeter | null
}

/** A deterministic shuffle, so the log interleaves sessions with everything else but replays the same way. */
function shuffle<T>(items: T[], seed = 7): T[] {
  const out = [...items]
  let state = seed
  for (let i = out.length - 1; i > 0; i--) {
    state = (state * 1103515245 + 12345) % 2 ** 31
    const j = state % (i + 1)
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** The log: sessions of 1-6 suggests (and sometimes a retrieve), plain requests, and requests that must not count. */
function recordedLog(): Entry[][] {
  const groups: Entry[][] = []
  for (let s = 0; s < 40; s++) {
    const token = crypto.randomUUID()
    const key = s % 4 === 0 ? 'second' : 'main'
    const session: Entry[] = []
    for (let i = 0; i <= s % 6; i++)
      session.push({ path: '/v1/suggest', query: { q: 'pennsy', session_token: token }, key, status: 200, meter: i === 0 ? 'suggest_sessions' : null })
    groups.push(session)
  }
  const single = (entry: Entry, times: number) => { for (let i = 0; i < times; i++) groups.push([entry]) }
  single({ path: '/v1/suggest', query: { q: 'pennsy' }, key: 'main', status: 200, meter: 'geocode_requests' }, 25)
  single({ path: '/v1/search', query: { q: 'pennsylvania' }, key: 'second', status: 200, meter: 'geocode_requests' }, 15)
  single({ path: '/v1/reverse', query: { lat: '38.9', lng: '-77.04' }, key: 'main', status: 200, meter: 'reverse_requests' }, 10)
  single({ path: '/v1/attribution', key: 'main', status: 200, meter: null }, 10)
  // Refused or failed: never billed.
  single({ path: '/v1/suggest', query: { q: 'x'.repeat(config.mapshq.suggest.maxLength + 1) }, key: 'main', status: 400, meter: null }, 6)
  single({ path: '/v1/search', query: { q: 'pennsylvania' }, key: 'bogus', status: 401, meter: null }, 4)
  // MapsHQ's own traffic: never billed.
  single({ path: '/v1/search', query: { q: 'pennsylvania' }, key: 'internal', status: 200, meter: null }, 8)
  return shuffle(groups)
}

describe('usage metering (#75)', () => {
  const keys: Record<Entry['key'], { plaintext: string, id: number }> = {} as never
  let teamId = 0

  beforeAll(async () => {
    await freshBillingState('meter-sample')
    const main = await testProject('Metered', { plan: 'mapshq_business_monthly' })
    teamId = main.teamId
    // A second project of the same team: its units roll up to the same counters.
    const second = { projectId: Number((await Project.create({ team_id: teamId, name: 'Metered Second', slug: 'metered-second' })).id) }
    const make = async (projectId: number, scopes: string[]) => {
      const { plaintext, key } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'meter', kind: 'secret', scopes })
      return { plaintext, id: key.id }
    }
    keys.main = await make(main.projectId, ['geocode'])
    keys.second = await make(second.projectId, ['geocode'])
    keys.internal = await make(main.projectId, ['geocode', INTERNAL_SCOPE])
    keys.bogus = { plaintext: 'mapshq_sk_not_a_key', id: 0 }
  }, 60_000)

  it('counts a replayed request log exactly, writing nothing until the flush', async () => {
    const log = recordedLog()
    const expected = { monthly: new Map<string, number>(), daily: new Map<string, number>() }
    forgetResults()
    let answered = 0
    for (const group of log) {
      for (const entry of group) {
        const res = await http.get(entry.path, { query: entry.query, headers: { 'X-MapsHQ-Key': keys[entry.key].plaintext } })
        expect({ path: entry.path, key: entry.key, status: res.status }).toEqual({ path: entry.path, key: entry.key, status: entry.status })
        if (res.status === 200 && (entry.path === '/v1/suggest' || entry.path === '/v1/search'))
          answered++
        if (!entry.meter)
          continue
        const billing = BILLING_METER_OF[entry.meter]
        expected.monthly.set(billing, (expected.monthly.get(billing) ?? 0) + 1)
        const dailyKey = `${keys[entry.key].id}:${entry.meter}`
        expected.daily.set(dailyKey, (expected.daily.get(dailyKey) ?? 0) + 1)
      }
    }
    expect(expected.monthly.get('sessions')).toBe(40)
    expect(expected.monthly.get('requests')).toBe(50)
    // One suggest and one search reached the engine; every other answer was a cache hit, and was still counted.
    expect(await resultCacheStats()).toMatchObject({ misses: 2, hits: answered - 2 })

    // Nothing on the request path.
    expect(await db.selectFrom('usage_counters').selectAll().execute()).toHaveLength(0)
    expect(await db.selectFrom('usage_daily').selectAll().execute()).toHaveLength(0)

    await flushUsage()

    const monthly = await db.selectFrom('usage_counters').selectAll().execute() as Array<{ owner: string, meter: string, period: string, used: number }>
    expect(new Map(monthly.map(row => [row.meter, Number(row.used)]))).toEqual(expected.monthly)
    expect(new Set(monthly.map(row => row.owner))).toEqual(new Set([String(teamId)]))

    const daily = await db.selectFrom('usage_daily').selectAll().execute() as Array<{ team_id: number, api_key_id: number, meter: EndpointMeter, count: number }>
    expect(new Map(daily.map(row => [`${row.api_key_id}:${row.meter}`, Number(row.count)]))).toEqual(expected.daily)
    // Every daily row is the team's, none is the internal key's, and they sum to the monthly counters.
    expect(daily.every(row => Number(row.team_id) === teamId)).toBe(true)
    expect(daily.some(row => Number(row.api_key_id) === keys.internal.id)).toBe(false)
    for (const billing of ['sessions', 'requests'] as const) {
      const sum = daily.filter(row => BILLING_METER_OF[row.meter] === billing).reduce((total, row) => total + Number(row.count), 0)
      expect(sum).toBe(expected.monthly.get(billing)!)
    }

    // A second flush with nothing new changes nothing.
    await flushUsage()
    expect((await db.selectFrom('usage_counters').selectAll().execute()).map(row => Number((row as { used: number }).used)).sort()).toEqual([...expected.monthly.values()].sort())
  })

  it('writes what is buffered when the server stops', async () => {
    const before = Number(((await db.selectFrom('usage_counters').selectAll().where('meter', '=', 'requests').executeTakeFirst()) as { used?: number } | undefined)?.used ?? 0)
    for (let i = 0; i < 5; i++)
      expect((await http.get('/v1/search', { query: { q: 'pennsylvania' }, headers: { 'X-MapsHQ-Key': keys.main.plaintext } })).status).toBe(200)
    await runShutdownHooks()
    const after = Number(((await db.selectFrom('usage_counters').selectAll().where('meter', '=', 'requests').executeTakeFirst()) as { used?: number } | undefined)?.used ?? 0)
    expect(after - before).toBe(5)
  })
})
