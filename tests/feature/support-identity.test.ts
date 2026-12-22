import { beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { actingAs } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import Team from '../../app/Models/Team'
import { recordTermsAcceptance } from '../../app/Legal/terms'
import { sanitizeRequestId, signSupportIdentity, verifySupportIdentity } from '../../app/Support/supportIdentity'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

let user: { id: number }

describe('HQ.support signed identity (#108)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    user = await User.create({ name: 'Ada', email: 'ada@support.test', password: 'correct horse battery staple' })
    const team = await Team.create({ name: 'Ada Maps' })
    await TeamMember.create({ team_id: team.id, user_id: user.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(team.id, config.mapshq.legal.termsVersion)
  }, 60_000)

  it('signs and verifies identity claims and rejects tampered signatures or claims', () => {
    const claims = {
      userId: '42',
      email: 'ada@example.test',
      name: 'Ada',
      teamId: '7',
      plan: 'starter',
      usageMonth: 1250,
      lastErrorRequestId: 'req-abc12345',
      issuedAt: 1_765_000_000,
    }
    const secret = 'supporthq-signing-secret'
    const sig = signSupportIdentity(claims, secret)

    expect(verifySupportIdentity(claims, sig, secret)).toBe(true)
    expect(verifySupportIdentity({ ...claims, plan: 'enterprise' }, sig, secret)).toBe(false)
    expect(verifySupportIdentity(claims, '0'.repeat(64), secret)).toBe(false)
    expect(verifySupportIdentity(claims, 'not-hex', secret)).toBe(false)
    expect(sanitizeRequestId('req_1234-ab')).toBe('req_1234-ab')
    expect(sanitizeRequestId('<script>alert(1)</script>')).toBeUndefined()
  })

  it('returns signed identity context without API keys on GET /api/support/identity', async () => {
    const prevEnabled = config.services.supporthq.enabled
    const prevKey = config.services.supporthq.key
    config.services.supporthq.enabled = true
    config.services.supporthq.key = 'test-support-secret'
    try {
      const res = await actingAs(user).get('/api/support/identity?request_id=req-998877')
      expect(res.status).toBe(200)
      const body = await res.json() as { data: { enabled: boolean, signature: string, identity: Record<string, unknown> } }
      expect(body.data.enabled).toBe(true)
      expect(body.data.identity.email).toBe('ada@support.test')
      expect(body.data.identity.lastErrorRequestId).toBe('req-998877')
      expect(JSON.stringify(body)).not.toContain('mapshq_sk_')
      expect(verifySupportIdentity(body.data.identity as never, body.data.signature, 'test-support-secret')).toBe(true)
    }
    finally {
      config.services.supporthq.enabled = prevEnabled
      config.services.supporthq.key = prevKey
    }
  })
})
