import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../app/Billing/meter'
import { buildIpDatabase, IpLookup, setIpLookup } from '../../app/Search/Lookup/IpLookup'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

const dirs: string[] = []
let secretKey: string
let reader: IpLookup

beforeAll(async () => {
  await freshBillingState()
  const { projectId } = await testProject('IP Lookup Test')
  const created = await createApiKey({
    owner: { type: 'Project', id: projectId },
    name: 'IP test key',
    kind: 'secret',
    scopes: ['geocode'],
  })
  secretKey = created.plaintext

  const dir = mkdtempSync(join(tmpdir(), 'mapshq-ip-feat-'))
  dirs.push(dir)
  const file = join(dir, 'ip.sqlite')
  buildIpDatabase(file, [
    { start: '8.8.8.0', end: '8.8.8.255', country: 'US', region: 'California', city: 'Mountain View', lat: 37.386051, lng: -122.083851 },
    { start: '2001:4860:4860::', end: '2001:4860:4860:ffff:ffff:ffff:ffff:ffff', country: 'US', region: 'California', city: 'Mountain View', lat: 37.386051, lng: -122.083851 },
  ], { version: '2026-12' })
  reader = IpLookup.open(file)
})

beforeEach(() => {
  resetThrottle()
  setIpLookup(reader)
})

afterAll(async () => {
  setIpLookup(undefined)
  reader?.close()
  resetThrottle()
  await flushUsage()
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('GET /v1/ip (#157)', () => {
  it('resolves explicit IPv4 and IPv6 addresses and caller IP via X-Forwarded-For', async () => {
    const v4 = await http.get('/v1/ip/8.8.8.8', { headers: { 'X-MapsHQ-Key': secretKey } })
    expect(v4.status).toBe(200)
    expect(v4.headers.get('X-MapsHQ-Ip-Release')).toBe('2026-12')
    const body4 = await v4.json() as Record<string, unknown>
    expect(body4).toMatchObject({
      ip: '8.8.8.8',
      country: 'US',
      region: 'California',
      city: 'Mountain View',
      accuracy_radius_km: null,
      source: 'db-ip-lite',
    })

    const v6 = await http.get('/v1/ip/2001%3A4860%3A4860%3A%3A8888', { headers: { 'X-MapsHQ-Key': secretKey } })
    expect(v6.status).toBe(200)
    const body6 = await v6.json() as Record<string, unknown>
    expect(body6.country).toBe('US')

    const self = await http.get('/v1/ip', {
      headers: {
        'X-MapsHQ-Key': secretKey,
        'X-Forwarded-For': '8.8.8.8, 10.0.0.1',
      },
    })
    expect(self.status).toBe(200)
    const bodySelf = await self.json() as Record<string, unknown>
    expect(bodySelf.ip).toBe('8.8.8.8')
    expect(bodySelf.country).toBe('US')
  })

  it('rejects private/reserved ranges and malformed addresses with 400 invalid_parameter, and returns 503 when DB is unavailable', async () => {
    const priv = await http.get('/v1/ip/10.0.0.5', { headers: { 'X-MapsHQ-Key': secretKey } })
    expect(priv.status).toBe(400)
    const privBody = await priv.json() as { code: string }
    expect(privBody.code).toBe('invalid_parameter')

    const bad = await http.get('/v1/ip/not-an-ip', { headers: { 'X-MapsHQ-Key': secretKey } })
    expect(bad.status).toBe(400)
    const badBody = await bad.json() as { code: string }
    expect(badBody.code).toBe('invalid_parameter')

    setIpLookup(null)
    const down = await http.get('/v1/ip/8.8.8.8', { headers: { 'X-MapsHQ-Key': secretKey } })
    expect(down.status).toBe(503)
    const downBody = await down.json() as { code: string }
    expect(downBody.code).toBe('unavailable')
  })
})
