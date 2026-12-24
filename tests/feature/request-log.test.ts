import type { LogRecord } from '@stacksjs/types'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { Feature } from '@stacksjs/feature-flags'
import { registerTransport } from '@stacksjs/logging'
import { http } from '@stacksjs/testing'
import { suggestDeps } from '../../app/Search/runtime'
import { IndexTimeoutError } from '../../app/Search/StreetIndex'
import { teamScope } from '../../app/Support/features'
import { forbiddenFieldsIn } from '../../app/Support/privacy'
import { debugLogging, logDecision, logRequest, requestLogCounters, resetRequestLog } from '../../app/Support/requestLog'
import { freshBillingState } from '../fixtures/billing'
import { featureProject, testKey } from '../fixtures/keys'

/**
 * Request logs (#102): one structured line per logged `/v1` answer, every
 * error and slow answer, a sample of the rest, never the query text unless
 * staff turned on the team's debug flag, and no more than the budget a minute.
 */

type Line = Record<string, unknown>

const records: LogRecord[] = []
let detach: () => void
let headers: Record<string, string>
let teamId: number
const settings = config.mapshq.logging as { sampleRate: number, slowMs: number, maxPerMinute: number }
const before = { ...settings }
const hashKey = config.mapshq.privacy as { queryHashKey: string }
const hashKeyBefore = hashKey.queryHashKey

/** The request lines logged so far: message and structured fields. */
function lines(): Array<{ level: string, message: string, fields: Line, requestId?: string }> {
  return records
    .filter(r => /^(GET|POST) \/v1\//.test(String(r.args[0])))
    .map((r) => {
      const fields = r.args.find(a => a && typeof a === 'object' && 'request_id' in (a as object)) as Line
      return { level: r.level, message: String(r.args[0]), fields, requestId: r.context?.requestId }
    })
}

// The answer is sent before its line is written (the first one also reads the
// debug flag): wait until `count` lines are in, then a moment longer, so a line
// that should not exist has had the time to show up.
async function settle(count = 0): Promise<void> {
  const until = Date.now() + 3000
  while (lines().length < count && Date.now() < until)
    await new Promise(resolve => setTimeout(resolve, 10))
  await new Promise(resolve => setTimeout(resolve, 50))
}

describe('request logs (#102)', () => {
  beforeAll(async () => {
    await freshBillingState('request-log')
    headers = (await testKey()).headers
    teamId = (await featureProject()).teamId
    hashKey.queryHashKey = 'request-log-test-key'
    detach = registerTransport({ name: 'request-log-test', level: 'debug', log: record => records.push(record) })
  }, 60_000)

  beforeEach(() => {
    records.length = 0
    resetRequestLog()
    Object.assign(settings, { sampleRate: 0, slowMs: 60_000, maxPerMinute: 6000 })
  })

  afterAll(() => {
    detach()
    Object.assign(settings, before)
    hashKey.queryHashKey = hashKeyBefore
  })

  it('decides from the status, the time and the sample', () => {
    Object.assign(settings, { sampleRate: 0.01, slowMs: 60 })
    expect(logDecision(500, 5, 0.99)).toEqual({ reason: 'error', rate: 1 })
    expect(logDecision(404, 5, 0.99)).toEqual({ reason: 'error', rate: 1 })
    expect(logDecision(200, 61, 0.99)).toEqual({ reason: 'slow', rate: 1 })
    expect(logDecision(200, 5, 0.005)).toEqual({ reason: 'sampled', rate: 0.01 })
    expect(logDecision(200, 5, 0.5)).toBeNull()
    // The limiter's refusals are traffic, not faults: sampled like a success.
    expect(logDecision(429, 5, 0.5)).toBeNull()
    expect(logDecision(429, 5, 0.001)).toEqual({ reason: 'sampled', rate: 0.01 })
  })

  it('logs a sampled answer with every field, the query only as its hash, length and shape', async () => {
    settings.sampleRate = 1
    const response = await http.get('/v1/suggest', { query: { q: '1600 Pennsylvania Avenue' }, headers: { ...headers, 'X-Request-Id': 'req-log-sampled-1', 'CF-IPCountry': 'us' } })
    expect(response.status).toBe(200)
    await settle(1)

    const [line] = lines()
    expect(line!.level).toBe('info')
    expect(line!.message).toMatch(new RegExp(`^GET /v1/suggest 200 in [\\d.]+ ms \\(team ${teamId}, key \\d+\\)$`))
    expect(line!.requestId).toBe('req-log-sampled-1')
    expect(line!.fields).toMatchObject({
      request_id: 'req-log-sampled-1',
      method: 'GET',
      path: '/v1/suggest',
      endpoint: 'geocode_requests',
      status: 200,
      team_id: teamId,
      source: 'api',
      country: 'US',
      reason: 'sampled',
      sample_rate: 1,
      query_length: '1600 Pennsylvania Avenue'.length,
      query_shape: 'naa',
    })
    expect(line!.fields.results).toBeGreaterThan(0)
    expect(line!.fields.query_hash).toMatch(/^[0-9a-f]{16}$/)
    expect(typeof line!.fields.duration_ms).toBe('number')
    // Nothing that reads back as the address.
    expect(forbiddenFieldsIn(line!.fields)).toEqual([])
    expect(JSON.stringify(records).toLowerCase()).not.toContain('pennsylvania')
    expect(line!.fields).not.toHaveProperty('debug_query')
  })

  it('groups repeats of one query under one hash, whatever its case and spacing', async () => {
    settings.sampleRate = 1
    await http.get('/v1/search', { query: { q: 'Downing Street' }, headers })
    await http.get('/v1/search', { query: { q: '  downing   STREET ' }, headers })
    await settle(2)
    const [a, b] = lines()
    expect(a!.fields.path).toBe('/v1/search')
    expect(a!.fields.query_hash).toBe(b!.fields.query_hash as string)
  })

  it('logs every error regardless of the sample, at warning, and leaves ordinary answers out', async () => {
    expect((await http.get('/v1/suggest', { query: { q: 'pennsylvania' }, headers })).status).toBe(200)
    expect((await http.get('/v1/suggest', { query: { q: 'x'.repeat(500) }, headers })).status).toBe(400)
    await settle(1)
    const logged = lines()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatchObject({ level: 'warning', fields: { status: 400, reason: 'error', sample_rate: 1, error_code: 'invalid_parameter' } })
    // Its sentence may quote what the caller sent.
    expect(logged[0]!.fields).not.toHaveProperty('error_detail')
  })

  it('says why a search was refused, without the query', async () => {
    const { index } = await suggestDeps()
    const failing = async (error: Error) => {
      // An own property over the class's method, so deleting it leaves the engine as it was.
      index.search = async () => { throw error }
      try {
        return await http.get('/v1/suggest', { query: { q: '77 refused avenue' }, headers })
      }
      finally {
        delete (index as { search?: unknown }).search
      }
    }
    const response = await failing(new IndexTimeoutError('Typesense search had no slot free within 300 ms'))
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('slot')
    expect((await failing(new DOMException('asked for 77 refused avenue', 'TimeoutError'))).status).toBe(503)
    await settle(2)

    expect(lines().map(line => line.fields)).toMatchObject([
      { status: 503, error_code: 'unavailable', error_detail: 'Search did not answer in time', error_cause: 'Typesense search had no slot free within 300 ms' },
      { status: 503, error_code: 'unavailable', error_detail: 'Search did not answer in time', error_cause: 'TimeoutError' },
    ])
    expect(lines().every(line => line.level === 'error')).toBe(true)
    expect(JSON.stringify(records)).not.toContain('refused avenue')
  })

  it('logs every answer slower than the threshold', async () => {
    // The router times in whole milliseconds and a test answer takes 0: every answer is past -1.
    settings.slowMs = -1
    await http.get('/v1/suggest', { query: { q: 'pennsylvania' }, headers })
    await settle(1)
    expect(lines()[0]).toMatchObject({ level: 'warning', fields: { status: 200, reason: 'slow' } })
  })

  it('leaves out a retrieve\'s address id, which names an address', async () => {
    settings.sampleRate = 1
    const suggested = await (await http.get('/v1/suggest', { query: { q: '1600 pennsylvania avenue' }, headers })).json() as { results: Array<{ properties: { id: string } }> }
    const id = suggested.results[0]!.properties.id
    await settle(1)
    records.length = 0
    await http.get(`/v1/retrieve/${encodeURIComponent(id)}`, { headers })
    await settle(1)
    const [line] = lines()
    expect(line!.fields.path).toBe('/v1/retrieve')
    expect(line!.message).not.toContain(id)
  })

  it('logs a debug team\'s every answer with the query as typed, and only that team\'s', async () => {
    await Feature.activate('debug-query-logging', true, teamScope(teamId))
    try {
      resetRequestLog()
      await http.get('/v1/suggest', { query: { q: 'Hauptstraße 12' }, headers })
      await settle(1)
      const [line] = lines()
      expect(line!.fields).toMatchObject({ reason: 'debug', sample_rate: 1, debug_query: 'Hauptstraße 12' })
      expect(line!.fields.query_hash).toMatch(/^[0-9a-f]{16}$/)
    }
    finally {
      await Feature.forget('debug-query-logging', teamScope(teamId))
      resetRequestLog()
    }
    records.length = 0
    await http.get('/v1/suggest', { query: { q: 'Hauptstraße 12' }, headers })
    await settle()
    expect(lines()).toHaveLength(0)
  })

  it('stops logging a debug team\'s queries once the flag\'s end date has passed', async () => {
    // Staff turn the flag on with an end date (#102); here it is a second and a half away.
    await Feature.activate('debug-query-logging', true, teamScope(teamId), { expiresAt: Date.now() + 1500 })
    try {
      resetRequestLog()
      expect(await debugLogging(teamId)).toBe(true)
      await Bun.sleep(1700)
      // Past the 30-second cache too, so the flag itself is asked again.
      expect(await debugLogging(teamId, Date.now() + 31_000)).toBe(false)

      resetRequestLog()
      records.length = 0
      await http.get('/v1/suggest', { query: { q: 'Hauptstraße 12' }, headers })
      await settle()
      expect(lines()).toHaveLength(0)
    }
    finally {
      await Feature.forget('debug-query-logging', teamScope(teamId))
      resetRequestLog()
    }
  })

  it('decides in well under a millisecond, and writes a line only once the answer has been sent', async () => {
    const answer = { requestId: 'perf', method: 'GET', url: '/v1/suggest?q=1600%20pennsylvania%20avenue', status: 200, durationMs: 4, endpoint: 'geocode_requests' as const, teamId, projectId: 1, keyId: 1, source: 'api' as const, country: 'US', results: 5 }
    logRequest(answer) // reads the debug flag once
    await settle()
    const times: number[] = []
    for (let i = 0; i < 2000; i++) {
      const start = performance.now()
      logRequest(answer)
      times.push(performance.now() - start)
    }
    // An answer that is not logged (99 in 100 at the default rate) costs a flag lookup and a comparison.
    expect(times.sort((a, b) => a - b)[1900]!).toBeLessThan(0.1)

    // A logged one is written from the router's after-response callback: the client already has its answer.
    settings.sampleRate = 1
    let answered = 0
    const response = await http.get('/v1/suggest', { query: { q: 'pennsylvania' }, headers })
    answered = lines().length
    expect(response.status).toBe(200)
    await settle(1)
    expect(answered).toBe(0)
    expect(lines()).toHaveLength(1)
  })

  it('sends no more than the budget a minute and counts what it drops', async () => {
    Object.assign(settings, { sampleRate: 1, maxPerMinute: 2 })
    for (let i = 0; i < 4; i++)
      await http.get('/v1/suggest', { query: { q: `pennsylvania ${i}` }, headers })
    await settle(2)
    expect(lines()).toHaveLength(2)
    expect(requestLogCounters()).toEqual({ sent: 2, dropped: 2 })
  })
})
