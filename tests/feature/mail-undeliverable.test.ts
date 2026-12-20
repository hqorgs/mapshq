import { beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { bootAppListeners, dispatchAsync } from '@stacksjs/events'
import { refreshDatabase } from '@stacksjs/testing/database'

/**
 * An address CommsHQ refuses is marked on the accounts using it (#104), so
 * support can see why an account gets no mail; a new address clears it.
 */

const { default: User } = await import('../../app/Models/User.ts' as string) as { default: any }

interface Row { email: string, email_undeliverable_at: string | null, email_undeliverable_reason: string | null }
const row = async (id: number): Promise<Row> =>
  await db.selectFrom('users').select(['email', 'email_undeliverable_at', 'email_undeliverable_reason']).where('id', '=', id).executeTakeFirst() as Row

let n = 0
const user = async (email = `user${++n}@example.com`): Promise<number> =>
  Number((await User.create({ name: `User ${n}`, email, password: 'correct horse battery staple' })).id)

describe('undeliverable addresses on the user record (#104)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    await bootAppListeners({ base: process.cwd() })
  }, 60_000)

  it('marks the account when its address bounces or complains, with the reason', async () => {
    const bounced = await user('bounced@example.com')
    const complained = await user('complained@example.com')
    const refused = await user('refused@example.com')
    const untouched = await user('fine@example.com')
    await dispatchAsync('mail:suppressed', { address: 'Bounced@Example.com', type: 'bounce', provider: 'commshq' })
    await dispatchAsync('mail:suppressed', { address: 'complained@example.com', type: 'complaint', provider: 'commshq' })
    // CommsHQ gives no reason per address yet (hqorgs/commshq#40).
    await dispatchAsync('mail:suppressed', { address: 'refused@example.com', type: 'manual', provider: 'commshq' })

    expect((await row(bounced)).email_undeliverable_reason).toBe('bounce')
    expect((await row(bounced)).email_undeliverable_at).not.toBeNull()
    expect((await row(complained)).email_undeliverable_reason).toBe('complaint')
    expect((await row(refused)).email_undeliverable_reason).toBe('manual')
    expect(await row(untouched)).toMatchObject({ email_undeliverable_at: null, email_undeliverable_reason: null })
  })

  it('leaves an unsubscribed address deliverable: transactional mail still goes', async () => {
    const id = await user('unsubscribed@example.com')
    await dispatchAsync('mail:suppressed', { address: 'unsubscribed@example.com', type: 'unsubscribe', provider: 'commshq' })
    expect(await row(id)).toMatchObject({ email_undeliverable_at: null, email_undeliverable_reason: null })
  })

  it('clears the mark when the account changes its address', async () => {
    const id = await user('moved@example.com')
    await dispatchAsync('mail:suppressed', { address: 'moved@example.com', type: 'bounce', provider: 'commshq' })
    expect((await row(id)).email_undeliverable_reason).toBe('bounce')
    await db.updateTable('users').set({ email: 'moved-new@example.com' } as never).where('id', '=', id).execute()
    await dispatchAsync('user:email-changed', { id, email: 'moved-new@example.com', previousEmail: 'moved@example.com' })
    expect(await row(id)).toMatchObject({ email: 'moved-new@example.com', email_undeliverable_at: null, email_undeliverable_reason: null })
  })

  it('keeps the marks out of what a caller may write', async () => {
    for (const field of ['emailUndeliverableAt', 'emailUndeliverableReason']) {
      expect(() => User.create({ name: 'Caller', email: `caller-${field}@example.com`, password: 'correct horse battery staple', [field]: field.endsWith('At') ? '2026-12-01T00:00:00.000Z' : 'bounce' }))
        .toThrow(/not in the fillable allowlist/)
    }
  })
})
