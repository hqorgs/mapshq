import { beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../../app/Search/runtime'
import { parseSessionToken, retrieveCall, suggestCall } from '../../../app/Search/Session'
import { testKey } from '../../fixtures/keys'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

const token = () => crypto.randomUUID()
let auth: Record<string, string> = {}

describe('suggest sessions (#54)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    if (!(await index.stats()).activeRelease) {
      await index.createRelease('session-sample')
      await index.import('session-sample', sampleDocuments())
      await index.activate('session-sample')
    }
    setAddressStore(sampleStore())
    auth = (await testKey()).headers
  }, 60_000)

  it('bills N suggests and one retrieve as exactly one session', async () => {
    const t = token()
    const units: string[] = []
    for (let i = 0; i < 7; i++) units.push((await suggestCall(t)).unit)
    units.push((await retrieveCall(t)).unit)
    expect(units.filter(u => u === 'session').length).toBe(1)
    expect(units[0]).toBe('session')
  })

  it('bills calls without a token per request', async () => {
    expect((await suggestCall(null)).unit).toBe('request')
    expect((await retrieveCall(null)).unit).toBe('request')
  })

  it('starts a new session past the suggest limit, after a retrieve, and when the token is reused after closing', async () => {
    const max = config.mapshq.session.maxSuggests
    const t = token()
    const units: string[] = []
    for (let i = 0; i < max + 1; i++) units.push((await suggestCall(t)).unit)
    expect(units.filter(u => u === 'session').length).toBe(2)
    expect(units[max]).toBe('session')

    const closed = token()
    await suggestCall(closed)
    expect((await retrieveCall(closed)).unit).toBe('none')
    expect(await suggestCall(closed)).toEqual({ unit: 'session', restarted: true })
    expect((await retrieveCall(closed)).unit).toBe('none')
    expect((await retrieveCall(closed)).unit).toBe('session') // reused after closing, with no suggest in between
  })

  it('starts a new session when the token was idle past idleSeconds', async () => {
    const session = config.mapshq.session
    const idleSeconds = session.idleSeconds
    session.idleSeconds = 1
    try {
      const t = token()
      expect((await suggestCall(t)).unit).toBe('session')
      expect((await suggestCall(t)).unit).toBe('none')
      await Bun.sleep(1_500)
      expect((await suggestCall(t)).unit).toBe('session')
      // An idle retrieve is a session of its own too.
      const r = token()
      await suggestCall(r)
      await Bun.sleep(1_500)
      expect((await retrieveCall(r)).unit).toBe('session')
    }
    finally {
      session.idleSeconds = idleSeconds
    }
  })

  it('counts a session once when two processes share the token (atomic counter)', async () => {
    const t = token()
    const units = await Promise.all(Array.from({ length: 20 }, () => suggestCall(t)))
    expect(units.filter(u => u.unit === 'session').length).toBe(1)
  })

  it('two retrieves racing to close one session bill one session for the loser and leave the next suggest starting a session', async () => {
    const t = token()
    for (let i = 0; i < 3; i++) await suggestCall(t)
    const [a, b] = await Promise.all([retrieveCall(t), retrieveCall(t)])
    expect([a.unit, b.unit].sort()).toEqual(['none', 'session'])
    // However the two interleaved, the counter sits on a session boundary.
    expect((await suggestCall(t)).unit).toBe('session')
    expect((await suggestCall(t)).unit).toBe('none')
  })

  it('a suggest landing while a retrieve closes the session does not knock the next session off its boundary', async () => {
    const t = token()
    for (let i = 0; i < 3; i++) await suggestCall(t)
    const [, inFlight] = await Promise.all([retrieveCall(t), suggestCall(t)])
    // The in-flight suggest belongs to the session being closed or starts the next one; never both, never neither.
    const after = await suggestCall(t)
    expect([inFlight.unit, after.unit].filter(u => u === 'session').length).toBe(1)
  })

  it('accepts only a UUID v4 token', () => {
    expect(parseSessionToken(undefined)).toBeNull()
    expect(parseSessionToken('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe('0f8fad5b-d9cb-469f-a165-70867728950e')
    expect(() => parseSessionToken('abc')).toThrow(/UUID v4/)
  })

  it('suggest and retrieve report their billable unit, and retrieve returns the suggested feature', async () => {
    const t = token()
    const res = await http.get('/v1/suggest', { query: { q: '1600 pennsy', session_token: t }, headers: auth })
    expect(res.headers.get('x-mapshq-billable')).toBe('session')
    const top = (await res.json<{ results: Array<{ id: string, text: string }> }>()).results[0]!
    const again = await http.get('/v1/suggest', { query: { q: '1600 pennsyl', session_token: t }, headers: auth })
    expect(again.headers.get('x-mapshq-billable')).toBe('none')

    const got = await http.get(`/v1/retrieve/${encodeURIComponent(top.id)}`, { query: { session_token: t }, headers: auth })
    expect(got.status).toBe(200)
    expect(got.headers.get('x-mapshq-billable')).toBe('none')
    const result = (await got.json<{ results: Array<{ id: string, text: string, properties: Record<string, unknown> }> }>()).results[0]!
    expect(result.id).toBe(top.id)
    expect(result.text).toBe(top.text)
    expect(result.properties).toMatchObject({ house_number: '1600', confidence: 'rooftop' })
  })

  it('answers not_found for an unknown or malformed id', async () => {
    for (const id of ['mhq:street:999999', 'not-an-id', 'mhq:address:1001:99999']) {
      const res = await http.get(`/v1/retrieve/${encodeURIComponent(id)}`, { headers: auth })
      expect(res.status).toBe(404)
      expect(await res.json()).toMatchObject({ code: 'not_found' })
    }
  })
})
