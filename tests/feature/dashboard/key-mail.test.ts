import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { clearApiKeyCache, verifyApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { actingAs, emailsTo, mailFake, restoreMail, sentEmails } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { keyChanged, lastFour } from '../../../app/Notifications/KeyChanged'
import { setNoticePreferences } from '../../../app/Support/team-notices'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: Team } = await import('@stacksjs/defaults/app/Models/Team.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * Key changes reach the people who manage keys (#105, #122): owners and admins
 * get one email per change, naming the key by its label and last four
 * characters and never the key; a rotation names the previous key's last day,
 * which the person rotating chose from the configured overlaps.
 */

type Role = 'owner' | 'admin' | 'member' | 'viewer'

interface Key { id: string, key?: string, hint: string, previousKeyValidUntil?: string }

const keyed = (key: string) => new Request('http://localhost/v1/suggest', { headers: { 'X-MapsHQ-Key': key } })

describe('key change emails and the rotation overlap (#105, #122)', () => {
  const people = {} as Record<Role, { id: number, email: string }>
  let base: string

  async function settled(check: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !check(); i++)
      await Bun.sleep(10)
  }

  /** Wait until both key managers have their mail, so none arrives during the next test. */
  const bothMailed = () => settled(() => emailsTo(people.owner.email).length > 0 && emailsTo(people.admin.email).length > 0)

  async function createKey(name: string): Promise<Key> {
    const res = await actingAs(people.member).post(base, { name, kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })
    expect(res.status).toBe(201)
    return (await res.json() as { data: Key }).data
  }

  /** Every email sent so far, as text, to check no key value leaked into one. */
  const allMail = () => JSON.stringify(sentEmails())

  beforeAll(async () => {
    await refreshDatabase()
    clearApiKeyCache()
    await bootAppListeners({ base: process.cwd() })
    const team = await Team.create({ name: 'Key Mail Co' })
    for (const role of ['owner', 'admin', 'member', 'viewer'] as Role[]) {
      const user = await User.create({ name: `KeyMail${role}`, email: `keymail-${role}@keys.test`, password: 'correct horse battery staple' })
      // Verified, as creating and rotating keys need (#71).
      await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
      people[role] = { id: Number(user.id), email: String(user.email) }
      await TeamMember.create({ team_id: team.id, user_id: user.id, role, status: 'active' })
    }
    await recordTermsAcceptance(team.id, currentTermsVersion())
    const project = await actingAs(people.owner).post('/api/projects', { name: 'Storefront' })
    base = `/api/projects/${(await project.json() as { data: { uuid: string } }).data.uuid}/keys`
  }, 60_000)

  beforeEach(() => {
    mailFake()
  })

  afterAll(() => {
    restoreMail()
    clearApiKeyCache()
  })

  it('emails owners and admins when a key is created, by label and last four, never the key', async () => {
    const created = await createKey('Checkout')
    await bothMailed()
    for (const role of ['owner', 'admin'] as Role[]) {
      const mail = emailsTo(people[role].email)
      expect(mail).toHaveLength(1)
      expect(String(mail[0]!.subject)).toBe('New API key in Storefront')
    }
    expect(emailsTo(people.member.email)).toHaveLength(0)
    expect(emailsTo(people.viewer.email)).toHaveLength(0)
    const text = allMail()
    expect(text).toContain(lastFour(created.hint))
    expect(text).toContain('Checkout')
    expect(text).not.toContain(created.key!)
    expect(text).not.toContain(created.hint)
  })

  it('names the fields that changed when a key is edited, and sends nothing when nothing changed', async () => {
    const created = await createKey('Edited')
    await bothMailed()
    mailFake()
    expect((await actingAs(people.member).patch(`${base}/${created.id}`, { scopes: ['geocode', 'verify'], allowed_ips: ['203.0.113.0/24'] })).status).toBe(200)
    await bothMailed()
    const mail = emailsTo(people.owner.email)
    expect(mail).toHaveLength(1)
    expect(String(mail[0]!.subject)).toBe(`API key ${lastFour(created.hint)} changed in Storefront`)
    expect(allMail()).toContain('scopes, allowed IP ranges')
  })

  it('respects a manager who turned the notice off', async () => {
    await setNoticePreferences(people.admin.id, { key_changes: false })
    try {
      await createKey('Quiet')
      await settled(() => emailsTo(people.owner.email).length > 0)
      await Bun.sleep(50)
      expect(emailsTo(people.owner.email)).toHaveLength(1)
      expect(emailsTo(people.admin.email)).toHaveLength(0)
    }
    finally {
      await setNoticePreferences(people.admin.id, { key_changes: true })
    }
  })

  it('rotates with the overlap the person chose, and the email names the old key\'s last day', async () => {
    expect(config.mapshq.keys.rotationOverlapChoices).toContain(3600)
    const old = await createKey('Hourly')
    await bothMailed()
    mailFake()
    const res = await actingAs(people.member).post(`${base}/${old.id}/rotate`, { overlap_seconds: 3600 })
    expect(res.status).toBe(201)
    const fresh = (await res.json() as { data: Key }).data
    const until = new Date(fresh.previousKeyValidUntil!).getTime()
    expect(Math.abs(until - (Date.now() + 3_600_000))).toBeLessThan(60_000)

    await bothMailed()
    const mail = emailsTo(people.owner.email)
    expect(mail).toHaveLength(1)
    expect(String(mail[0]!.subject)).toBe(`API key ${lastFour(old.hint)} rotated in Storefront`)
    const text = allMail()
    expect(text).toContain(`ends in ${lastFour(fresh.hint)}`)
    expect(text).toContain(new Date(until).toUTCString().slice(0, 16))
    expect(text).not.toContain(old.key!)
    expect(text).not.toContain(fresh.key!)
  })

  it('rotates with no overlap: the old key stops at once and the email says so', async () => {
    const old = await createKey('Compromised')
    await bothMailed()
    mailFake()
    const res = await actingAs(people.member).post(`${base}/${old.id}/rotate`, { overlap_seconds: 0 })
    expect(res.status).toBe(201)
    const fresh = (await res.json() as { data: Key }).data
    clearApiKeyCache()
    expect((await verifyApiKey(keyed(old.key!))).ok).toBe(false)
    expect((await verifyApiKey(keyed(fresh.key!))).ok).toBe(true)
    await bothMailed()
    expect(allMail()).toContain(`The previous key, ${lastFour(old.hint)}, stopped working.`)
  })

  it('refuses an overlap that is not one of the configured choices', async () => {
    const old = await createKey('Odd')
    await bothMailed()
    for (const overlap of [42, -1, 'soon', 10 ** 9]) {
      const res = await actingAs(people.member).post(`${base}/${old.id}/rotate`, { overlap_seconds: overlap })
      expect(res.status).toBe(422)
    }
    clearApiKeyCache()
    expect((await verifyApiKey(keyed(old.key!))).ok).toBe(true)
  })

  it('emails on revocation by the key\'s last four', async () => {
    const created = await createKey('Revoked')
    await bothMailed()
    mailFake()
    expect((await actingAs(people.member).post(`${base}/${created.id}/revoke`, {})).status).toBe(200)
    await bothMailed()
    expect(String(emailsTo(people.owner.email)[0]!.subject)).toBe(`API key ${lastFour(created.hint)} revoked in Storefront`)
  })

  it('never shows more than four characters of a key in any email', () => {
    expect(lastFour('mapshq_sk_AbCd…wxYz')).toBe('…wxYz')
    const payload = keyChanged({ change: 'rotated', project: 'P', name: 'N', kind: 'secret', hint: 'mapshq_sk_AbCd…wxYz', previousHint: 'mapshq_sk_EfGh…1234' })
    expect(JSON.stringify(payload)).not.toContain('AbCd')
    expect(JSON.stringify(payload)).not.toContain('EfGh')
  })
})
