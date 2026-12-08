import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { actingAs, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { CORRECTIONS_SOURCE_SLUG, exportAcceptedCorrections, setCorrectionNotifier } from '../../app/Data/Corrections'
import { PROVIDER_RANK } from '../../app/Data/SourcePriority'
import User from '../../app/Models/User'
import { testProject } from '../fixtures/keys'

const tmp = mkdtempSync(join(tmpdir(), 'mapshq-corrections-'))
let staffUser: any
let staffEmailBefore: string[] = []

describe('address corrections (#152)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    staffUser = await User.create({
      name: 'Maps Staff',
      email: 'staff-corrections@mapshq.org',
      password: 'correct horse battery staple',
    })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(staffUser.id)).execute()
    staffUser = await User.find(Number(staffUser.id))
    const authCfg = config.auth as unknown as { adminEmails?: string[] }
    staffEmailBefore = [...(authCfg.adminEmails ?? [])]
    authCfg.adminEmails = [...staffEmailBefore, 'staff-corrections@mapshq.org']
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
    setCorrectionNotifier(null)
  })

  afterAll(() => {
    const authCfg = config.auth as unknown as { adminEmails?: string[] }
    authCfg.adminEmails = staffEmailBefore
    setCorrectionNotifier(null)
    rmSync(tmp, { recursive: true, force: true })
  })

  it('submits a correction, moderates it in admin with audit log + notification, and exports only accepted rows as highest-priority overlay', async () => {
    const { projectId } = await testProject('Corrections Co')
    const key = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'feedback', kind: 'secret', scopes: ['geocode'] })
    const headers = { 'X-MapsHQ-Key': key.plaintext }

    // 1. Submit two corrections via POST /v1/feedback.
    const sub1 = await http.post('/v1/feedback', {
      body: {
        kind: 'wrong_position',
        feature_id: 'mhq:address:1001:1600',
        country: 'US',
        current: { lat: 38.8977, lng: -77.0365 },
        proposed: {
          lat: 38.8979,
          lng: -77.0361,
          house_number: '1600',
          street: 'Pennsylvania Avenue NW',
          city: 'Washington',
          region: 'DC',
          postcode: '20500',
        },
        note: 'Entrance moved east',
        contact_email: 'reporter@example.test',
      },
      headers,
    })
    expect(sub1.status).toBe(201)
    const body1 = await sub1.json() as { correction: { id: string, status: string, distance_delta_meters: number }, contribution_licence: string }
    expect(body1.correction.id).toStartWith('cor_')
    expect(body1.correction.status).toBe('pending')
    expect(body1.correction.distance_delta_meters).toBeGreaterThan(20)
    expect(body1.contribution_licence).toContain('Terms of Service')

    const sub2 = await http.post('/v1/feedback', {
      body: {
        kind: 'missing',
        country: 'US',
        proposed: { lat: 40.7128, lng: -74.006, house_number: '99', street: 'Fake Plaza', city: 'New York', postcode: '10001' },
        note: 'Unverified new lot',
      },
      headers,
    })
    expect(sub2.status).toBe(201)
    const body2 = await sub2.json() as { correction: { id: string } }

    // 2. Staff sees both pending corrections in GET /api/admin/corrections.
    const queue = await actingAs(staffUser).get('/api/admin/corrections?status=pending')
    expect(queue.status).toBe(200)
    const pending = (await queue.json() as { corrections: Array<{ id: string }> }).corrections
    expect(pending.map(c => c.id)).toContain(body1.correction.id)
    expect(pending.map(c => c.id)).toContain(body2.correction.id)

    // 3. Accept #1 (verify notifier + audit log) and reject #2.
    const notified: Array<{ to: string, correctionId: string, decision: string }> = []
    setCorrectionNotifier((msg) => { notified.push(msg) })

    const acceptRes = await actingAs(staffUser).post(`/api/admin/corrections/${body1.correction.id}/review`, {
      decision: 'accepted',
      note: 'Verified against satellite and entrance photo',
    })
    expect(acceptRes.status).toBe(200)
    expect((await acceptRes.json() as { correction: { status: string, reviewer_id: number } }).correction).toMatchObject({
      status: 'accepted',
      reviewer_id: Number(staffUser.id),
    })
    expect(notified).toEqual([{
      to: 'reporter@example.test',
      correctionId: body1.correction.id,
      decision: 'accepted',
      note: 'Verified against satellite and entrance photo',
    }])

    const rejectRes = await actingAs(staffUser).post(`/api/admin/corrections/${body2.correction.id}/review`, {
      decision: 'rejected',
      note: 'No building exists at that coordinate',
    })
    expect(rejectRes.status).toBe(200)
    expect((await rejectRes.json() as { correction: { status: string, decision_note: string } }).correction).toMatchObject({
      status: 'rejected',
      decision_note: 'No building exists at that coordinate',
    })

    // 4. Both decisions are in the audit log with the reviewer.
    const audits = await db.selectFrom('activities')
      .select(['type', 'user_id', 'properties'])
      .where('type', 'in', ['correction.accepted', 'correction.rejected'])
      .execute() as Array<{ type: string, user_id: number }>
    expect(audits.length).toBe(2)
    expect(audits.every(a => Number(a.user_id) === Number(staffUser.id))).toBe(true)

    // 5. Export accepted corrections: only #1 appears, with source 'mapshq-corrections' and priority 0.
    const outPath = join(tmp, 'corrections.ndjson')
    const exported = await exportAcceptedCorrections({ outPath, country: 'US', release: '2026-12-08' })
    expect(exported.source).toBe(CORRECTIONS_SOURCE_SLUG)
    expect(exported.rows).toBe(1)
    expect(PROVIDER_RANK.corrections).toBe(0)
    expect(PROVIDER_RANK.corrections!).toBeLessThan(PROVIDER_RANK.national!)
    const line = JSON.parse(readFileSync(outPath, 'utf8').trim()) as Record<string, unknown>
    expect(line).toMatchObject({
      correction_id: body1.correction.id,
      source_slug: 'mapshq-corrections',
      provider: 'corrections',
      action: 'upsert',
      country: 'US',
      house_number: '1600',
      street: 'Pennsylvania Avenue NW',
    })
  })

  it('throttles and flags bulk identical submissions from one key', async () => {
    const { projectId } = await testProject('Corrections Spam')
    const key = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'spam', kind: 'secret', scopes: ['geocode'] })
    const headers = { 'X-MapsHQ-Key': key.plaintext }
    const payload = {
      kind: 'wrong_position',
      feature_id: 'mhq:address:999:1',
      country: 'US',
      proposed: { lat: 37.7749, lng: -122.4194 },
      note: 'Repeated report',
    }

    // Threshold is 3: first 3 succeed (the 3rd flags abuse), 4th is throttled with 429.
    expect((await http.post('/v1/feedback', { body: payload, headers })).status).toBe(201)
    expect((await http.post('/v1/feedback', { body: payload, headers })).status).toBe(201)
    expect((await http.post('/v1/feedback', { body: payload, headers })).status).toBe(201)
    const throttled = await http.post('/v1/feedback', { body: payload, headers })
    expect(throttled.status).toBe(429)
    expect(await throttled.json()).toMatchObject({ code: 'rate_limited' })

    // Flagged rows are visible in the admin flagged filter.
    const flagged = await actingAs(staffUser).get('/api/admin/corrections?flagged=true')
    expect(flagged.status).toBe(200)
    const list = (await flagged.json() as { corrections: Array<{ flagged_abuse: boolean }> }).corrections
    expect(list.length).toBeGreaterThanOrEqual(3)
    expect(list.every(c => c.flagged_abuse)).toBe(true)
  })
})
