import { afterAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { Mail, resolveDefaultMailDriver } from '@stacksjs/email'
import emailConfig from '../../config/email'
import mapshq from '../../config/mapshq'

/**
 * Mail through CommsHQ (#104): production and staging send with the key
 * `buddy hq:connect commshq` wrote, and fail loudly without one; local
 * development keeps the mailer its `.env` names; test runs capture. Replies
 * go to support unless a message names its own reply-to.
 */

describe('mail configuration (#104)', () => {
  const configured = emailConfig.default

  it('sends through CommsHQ in production and staging', () => {
    for (const environment of ['production', 'staging'])
      expect(resolveDefaultMailDriver({ configured, explicit: false, commshqKey: 'ck_test', environment })).toBe('commshq')
  })

  it('still names CommsHQ without a key, so a missing key fails the send instead of hiding it', () => {
    expect(resolveDefaultMailDriver({ configured, explicit: false, commshqKey: undefined, environment: 'production' })).toBe('commshq')
  })

  it('keeps the local mailer from .env and captures in tests', () => {
    expect(resolveDefaultMailDriver({ configured: 'smtp', explicit: true, commshqKey: undefined, environment: 'local' })).toBe('smtp')
    expect(resolveDefaultMailDriver({ configured, explicit: false, commshqKey: 'ck_test', environment: 'test' })).toBe('capture')
  })

  it('sends from a no-reply address on mapshq.org and points people at support there', () => {
    expect(emailConfig.from.name).toBe('MapsHQ')
    expect(emailConfig.from.address).toMatch(/@mapshq\.(org|localhost)$/)
    expect(mapshq.support.email).toBe('support@mapshq.org')
  })
})

describe('reply-to (#104)', () => {
  const realFetch = globalThis.fetch
  const savedCommsHq = (config.services as Record<string, unknown>).commshq
  const sent: Array<{ replyTo?: unknown }> = []

  afterAll(() => {
    globalThis.fetch = realFetch
    ;(config.services as Record<string, unknown>).commshq = savedCommsHq
  })

  it('sends replies to support on mapshq.org unless a message names its own', async () => {
    expect(emailConfig.replyTo).toEqual({ name: 'MapsHQ Support', address: mapshq.support.email })

    // CommsHQ's send API, faked; the driver and the default reply-to are the framework's.
    ;(config.services as Record<string, unknown>).commshq = { url: 'https://comms.test', key: 'ck_test' }
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      if (String(input instanceof Request ? input.url : input) !== 'https://comms.test/api/v1/send')
        return realFetch(input as Request, init)
      sent.push(JSON.parse(String(init?.body)))
      return Response.json({ id: `msg_${sent.length}`, suppressed: [] })
    }) as typeof fetch
    const commshq = new Mail({ defaultDriver: 'commshq' })

    await commshq.send({ to: ['reader@mail.test'], subject: 'Your key', text: 'Hello' })
    expect(JSON.stringify(sent[0]!.replyTo)).toContain('support@mapshq.org')

    await commshq.send({ to: ['reader@mail.test'], subject: 'Invite', text: 'Hi', replyTo: 'owner@team.test' } as never)
    expect(JSON.stringify(sent[1]!.replyTo)).toContain('owner@team.test')
    expect(JSON.stringify(sent[1]!.replyTo)).not.toContain('support@mapshq.org')
  })
})

